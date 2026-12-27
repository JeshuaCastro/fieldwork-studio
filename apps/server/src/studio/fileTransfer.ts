// oxlint-disable-next-line effecttsgo/node-builtin-import -- Hash each block as it passes, without buffering a movie.
import * as NodeCrypto from "node:crypto";
import { StudioError, type StudioFileService } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, type HttpClientRequest } from "effect/http";
import { cloudProblem } from "./accounts/cloudFiles.ts";
import { blockFiles } from "./fileAccounts.ts";
import { ProviderError } from "./providers/mcp.ts";

const isStudioError = Schema.is(StudioError);
const blockSize = 4 * 1024 * 1024;
export const maxTransfer = 2 * 1024 ** 3;
export const transferLimit = () => blockFiles("Choose up to 2 GiB of media per transfer.");
const unavailable = () =>
  new StudioError({
    code: "unavailable",
    message: "Transfer interrupted. Check the connection and free space on the host.",
  });
export const changed = () =>
  new StudioError({
    code: "stale",
    message: "The file changed or did not arrive intact. Choose it again.",
  });

// Dropbox hashes the ordered SHA-256 digests of 4 MiB blocks.
export function transferHashes() {
  const whole = NodeCrypto.createHash("sha256");
  const blocks = NodeCrypto.createHash("sha256");
  let part = NodeCrypto.createHash("sha256");
  let bytes = 0;
  return {
    update(chunk: Uint8Array) {
      whole.update(chunk);
      for (let from = 0; from < chunk.byteLength;) {
        const count = Math.min(blockSize - (bytes % blockSize), chunk.byteLength - from);
        part.update(chunk.subarray(from, from + count));
        from += count;
        bytes += count;
        if (bytes % blockSize === 0) {
          blocks.update(part.digest());
          part = NodeCrypto.createHash("sha256");
        }
      }
      return bytes;
    },
    finish() {
      if (bytes % blockSize) blocks.update(part.digest());
      return { bytes, sha256: whole.digest("hex"), dropboxHash: blocks.digest("hex") };
    },
  };
}
export const downloadFile = Effect.fn("Studio.receiveFile")(function* (
  fs: FileSystem.FileSystem,
  service: StudioFileService,
  req: HttpClientRequest.HttpClientRequest,
  output: string,
  remaining: number,
  expected: { bytes?: number; digest?: string },
) {
  const http = yield* HttpClient.HttpClient;
  if ((expected.bytes ?? 0) > remaining) return yield* transferLimit();
  const reply = yield* http.execute(req).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.timeout("45 seconds"),
    Effect.mapError(unavailable),
  );
  if (reply.status !== 200) {
    if (service === "drive" || service === "dropbox")
      return yield* cloudProblem(service, reply.status);
    return yield* new ProviderError({
      reason: "refused",
      message: "This file is unavailable. Search again for another shot.",
    });
  }
  const announced = Number(reply.headers["content-length"]);
  if (announced > remaining) return yield* transferLimit();
  if (Number.isFinite(announced) && expected.bytes && expected.bytes !== announced)
    return yield* changed();
  const hash = transferHashes();
  yield* reply.stream.pipe(
    Stream.tap((chunk) =>
      Effect.suspend(() =>
        hash.update(chunk) > remaining ? Effect.fail(transferLimit()) : Effect.void,
      ),
    ),
    Stream.run(fs.sink(output, { flag: "wx", mode: 0o600 })),
    Effect.timeout("15 minutes"),
    Effect.mapError((e) => (isStudioError(e) ? e : unavailable())),
  );
  const result = hash.finish();
  if (
    !result.bytes ||
    (expected.bytes !== undefined && expected.bytes !== result.bytes) ||
    (Number.isFinite(announced) && announced !== result.bytes) ||
    (expected.digest &&
      expected.digest !== (service === "dropbox" ? result.dropboxHash : result.sha256))
  )
    return yield* changed();
  return result.bytes;
}, Effect.scoped);
