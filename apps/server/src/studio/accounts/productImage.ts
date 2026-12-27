import { StudioError } from "@t3tools/contracts";
import { slugOf } from "@t3tools/shared/studio/storefront";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const IMAGE_TYPES: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** The calling adapter verifies the CDN and path. Never forward store credentials to a picture host. */
export const readProductImage = Effect.fn("Studio.readProductImage")(function* (url: URL) {
  const http = yield* HttpClient.HttpClient;
  const unreadable = () =>
    new StudioError({
      code: "unavailable",
      message: "This picture could not be read from the store.",
    });
  const { type, bytes } = yield* http
    .execute(
      HttpClientRequest.get(url.toString(), {
        headers: { accept: "image/jpeg,image/png,image/webp;q=0.8" },
      }),
    )
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.flatMap((answer) => {
        const chunks: Array<Uint8Array> = [];
        let size = 0;
        return answer.stream.pipe(
          Stream.takeWhile((chunk) => (size += chunk.byteLength) <= MAX_IMAGE_BYTES),
          Stream.runForEach((chunk) => Effect.sync(() => void chunks.push(chunk))),
          Effect.map(() => ({
            type:
              answer.status === 200 && size <= MAX_IMAGE_BYTES
                ? (answer.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase()
                : "",
            bytes: Buffer.concat(chunks),
          })),
        );
      }),
      Effect.timeout("30 seconds"),
      Effect.mapError(unreadable),
    );
  const extension = IMAGE_TYPES[type];
  if (!extension || !bytes.byteLength) return yield* unreadable();
  const stem = slugOf((url.pathname.split("/").at(-1) ?? "").replace(/\.[a-z0-9]+$/iu, ""));
  return { name: `${stem}.${extension}`, mimeType: type, base64: bytes.toString("base64") };
});
