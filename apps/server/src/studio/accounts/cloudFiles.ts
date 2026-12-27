import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { decodeAnswer, jsonBody, readPart, refused, tradeToken } from "./channelApi.ts";
import { challengeOf } from "./channelSignIn.ts";
import { askApi, sendApi } from "./remoteApi.ts";
import type { RemoteFile, StockPage } from "./stock.ts";
import { YOUTUBE_SIGN_IN } from "./youtube.ts";

export type CloudService = "drive" | "dropbox";
export const CLOUD_ENDPOINTS = {
  drive: "https://www.googleapis.com",
  dropbox: "https://api.dropboxapi.com",
  content: "https://content.dropboxapi.com",
};
export const cloudNames = { drive: "Google Drive", dropbox: "Dropbox" };
export interface CloudEndpoints {
  readonly drive: string;
  readonly google: string;
  readonly dropbox: string;
  readonly content: string;
}
export interface CloudApp {
  readonly id: string;
  readonly secret?: string;
}
export function cloudSignIn(
  service: CloudService,
  app: CloudApp,
  personalDrive: boolean,
  { state, verifier, redirect }: { state: string; verifier: string; redirect: string },
) {
  const url = new URL(
    service === "drive" ? YOUTUBE_SIGN_IN : "https://www.dropbox.com/oauth2/authorize",
  );
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: app.id,
    code_challenge: challengeOf(verifier, "base64url"),
    code_challenge_method: "S256",
    ...(service === "drive"
      ? {
          scope:
            "https://www.googleapis.com/auth/drive.file" +
            (personalDrive ? " https://www.googleapis.com/auth/drive.readonly" : ""),
          redirect_uri: redirect,
          state,
          access_type: "offline",
          prompt: "consent select_account",
        }
      : {
          token_access_type: "offline",
          scope: "account_info.read files.metadata.read files.content.read files.content.write",
        }),
  }).toString();
  return url.href;
}
export const cloudToken = (
  api: CloudEndpoints,
  service: CloudService,
  app: CloudApp,
  grant: Readonly<Record<string, string>>,
) =>
  tradeToken(
    cloudNames[service],
    service === "drive" ? api.google + "/token" : api.dropbox + "/oauth2/token",
    {
      client_id: app.id,
      ...(service === "drive" && app.secret ? { client_secret: app.secret } : {}),
      ...grant,
    },
  );
export function cloudProblem(service: CloudService, status: number) {
  const label = cloudNames[service];
  if (status === 401)
    return new ProviderError({ reason: "signed_out", message: "Connect " + label + " again." });
  if (status === 403)
    return refused("Check file permissions and access for your " + label + " app.");
  if (status === 429) return refused(label + " is busy. Please try again later.");
  if (status === 404 || status === 409)
    return refused("Open the folder again. That file changed or is unavailable.");
  if (status === 507) return refused("Make room in " + label + " and try again.");
  return refused(label + " could not complete the transfer (" + status + ").");
}
const request = Effect.fn("Studio.cloudFiles")(function* <A>(
  service: CloudService,
  token: string,
  req: HttpClientRequest.HttpClientRequest,
  schema: Schema.Codec<A, unknown>,
) {
  const label = cloudNames[service];
  const { status, body } = yield* askApi(label, req.pipe(HttpClientRequest.bearerToken(token)));
  if (status !== 200) return yield* cloudProblem(service, status);
  return yield* decodeAnswer(label, schema)(body);
});
export const cloudProfile = Effect.fn("Studio.cloudProfile")(function* (
  api: CloudEndpoints,
  service: CloudService,
  token: string,
) {
  if (service === "drive") {
    const { user } = yield* request(
      service,
      token,
      HttpClientRequest.get(api.drive + "/drive/v3/about", {
        urlParams: { fields: "user(displayName,emailAddress)" },
      }),
      Schema.Struct({
        user: Schema.Struct({
          displayName: Schema.optional(Schema.String),
          emailAddress: Schema.optional(Schema.String),
        }),
      }),
    );
    return user.emailAddress || user.displayName || cloudNames.drive;
  }
  const user = yield* request(
    service,
    token,
    HttpClientRequest.post(api.dropbox + "/2/users/get_current_account", {
      body: yield* jsonBody(null),
    }),
    Schema.Struct({ email: Schema.String }),
  );
  return user.email;
});
const kindOf = (name: string) => {
  const ext = name.toLowerCase().split(".").at(-1) ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return "image";
  if (["mp4", "mov", "m4v", "webm"].includes(ext)) return "video";
  if (["mp3", "wav", "m4a", "aac", "ogg", "flac"].includes(ext)) return "audio";
  if (ext === "zip" && /\beditor\b/iu.test(name)) return "edit";
  return null;
};
const driveFolder = "application/vnd.google-apps.folder";
const DriveFiles = Schema.Struct({
  nextPageToken: Schema.optional(Schema.String),
  files: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      mimeType: Schema.String,
      size: Schema.optional(Schema.String),
      sha256Checksum: Schema.optional(Schema.String),
      capabilities: Schema.optional(
        Schema.Struct({ canDownload: Schema.optional(Schema.Boolean) }),
      ),
    }),
  ),
});
const DropboxFiles = Schema.Struct({
  cursor: Schema.String,
  has_more: Schema.Boolean,
  entries: Schema.Array(
    Schema.Struct({
      ".tag": Schema.String,
      id: Schema.optional(Schema.String),
      name: Schema.String,
      size: Schema.optional(Schema.Number),
      rev: Schema.optional(Schema.String),
      content_hash: Schema.optional(Schema.String),
      is_downloadable: Schema.optional(Schema.Boolean),
    }),
  ),
});
export const listCloud = Effect.fn("Studio.cloudFolder")(function* (
  api: CloudEndpoints,
  service: CloudService,
  token: string,
  folder?: string,
  cursor?: string,
) {
  if (service === "drive") {
    if (folder && !/^[a-zA-Z0-9_-]+$/u.test(folder))
      return yield* refused("Choose a Drive folder.");
    const data = yield* request(
      service,
      token,
      HttpClientRequest.get(api.drive + "/drive/v3/files", {
        urlParams: {
          q: "trashed = false and '" + (folder ?? "root") + "' in parents",
          orderBy: "folder,modifiedTime desc,name",
          spaces: "drive",
          pageSize: "64",
          fields:
            "nextPageToken,files(id,name,mimeType,size,sha256Checksum,capabilities(canDownload))",
          ...(cursor ? { pageToken: cursor } : {}),
        },
      }),
      DriveFiles,
    );
    const files = data.files.flatMap((f): RemoteFile[] => {
      const kind = f.mimeType === driveFolder ? "folder" : kindOf(f.name);
      if (
        !kind ||
        !/^[a-zA-Z0-9_-]+$/u.test(f.id) ||
        (kind !== "folder" &&
          (f.mimeType.startsWith("application/vnd.google-apps.") ||
            f.capabilities?.canDownload === false))
      )
        return [];
      return [
        {
          title: f.name,
          name: f.name,
          ref: f.id,
          kind,
          ...(f.sha256Checksum ? { digest: f.sha256Checksum } : {}),
          ...(f.size && Number.isSafeInteger(Number(f.size)) ? { bytes: Number(f.size) } : {}),
        },
      ];
    });
    return {
      files,
      ...(data.nextPageToken ? { next: data.nextPageToken } : {}),
    } satisfies StockPage;
  }
  const data = yield* request(
    service,
    token,
    HttpClientRequest.post(api.dropbox + "/2/files/list_folder" + (cursor ? "/continue" : ""), {
      body: yield* jsonBody(
        cursor ? { cursor } : { path: folder ?? "", recursive: false, limit: 64 },
      ),
    }),
    DropboxFiles,
  );
  const files = data.entries.flatMap((entry): RemoteFile[] => {
    const tag = entry[".tag"];
    const kind = tag === "folder" ? "folder" : tag === "file" ? kindOf(entry.name) : null;
    if (!kind || !entry.id || entry.is_downloadable === false) return [];
    return [
      {
        title: entry.name,
        name: entry.name,
        ref: entry.id,
        kind,
        ...(entry.rev ? { revision: entry.rev } : {}),
        ...(entry.size !== undefined ? { bytes: entry.size } : {}),
        ...(entry.content_hash ? { digest: entry.content_hash } : {}),
      },
    ];
  });
  return { files, ...(data.has_more ? { next: data.cursor } : {}) } satisfies StockPage;
});

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
// Dropbox metadata travels in an ASCII HTTP header, including UTF-16 surrogate pairs.
const header = (data: unknown) =>
  encodeJson(data).pipe(
    Effect.orDie,
    Effect.map((s) =>
      s.replace(/[\x7f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")),
    ),
  );
export const cloudDownload = Effect.fn("Studio.cloudDownload")(function* (
  api: CloudEndpoints,
  service: CloudService,
  token: string,
  file: RemoteFile,
) {
  const request =
    service === "drive"
      ? HttpClientRequest.get(api.drive + "/drive/v3/files/" + encodeURIComponent(file.ref), {
          urlParams: { alt: "media" },
        })
      : HttpClientRequest.post(api.content + "/2/files/download", {
          headers: {
            "Dropbox-API-Arg": yield* header({
              path: file.revision ? "rev:" + file.revision : file.ref,
            }),
          },
        });
  return request.pipe(HttpClientRequest.bearerToken(token));
});

export interface CloudUpload {
  readonly name: string;
  readonly file: string;
  readonly mime: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly dropboxHash: string;
}
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const metadata = (label: string, text: string) =>
  decodeJson(text).pipe(
    Effect.mapError(() =>
      refused(
        label + " returned an incomplete receipt. Check the destination before trying again.",
      ),
    ),
  );
const driveReceipt = Schema.Struct({
  name: Schema.String,
  size: Schema.String,
  sha256Checksum: Schema.optional(Schema.String),
});
const dropboxReceipt = Schema.Struct({
  name: Schema.String,
  size: Schema.Number,
  content_hash: Schema.optional(Schema.String),
});
const mismatch = () =>
  refused("The transferred bytes did not match. Check the destination before trying again.");
const chunkSize = 8 * 1024 * 1024;
const chunk = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  upload: CloudUpload,
  offset: number,
) {
  const count = Math.min(chunkSize, upload.bytes - offset);
  const data = yield* readPart(fs, upload.file, offset, count);
  if (data.byteLength !== count) return yield* refused("The file changed during transfer.");
  return data;
});
export const uploadDrive = Effect.fn("Studio.driveUpload")(function* (
  api: CloudEndpoints,
  token: string,
  fs: FileSystem.FileSystem,
  upload: CloudUpload,
) {
  const auth = HttpClientRequest.bearerToken(token);
  const start = yield* sendApi(
    cloudNames.drive,
    HttpClientRequest.post(api.drive + "/upload/drive/v3/files", {
      urlParams: { uploadType: "resumable", fields: "name,size,sha256Checksum" },
      headers: {
        "X-Upload-Content-Type": upload.mime,
        "X-Upload-Content-Length": String(upload.bytes),
      },
      body: yield* jsonBody({ name: upload.name, mimeType: upload.mime }),
    }).pipe(auth),
  );
  if (start.status !== 200) return yield* cloudProblem("drive", start.status);
  const address = URL.parse(start.headers.location ?? "");
  if (
    !address ||
    address.origin !== URL.parse(api.drive)?.origin ||
    address.username ||
    address.password ||
    !address.pathname.startsWith("/upload/drive/")
  )
    return yield* refused("Google Drive did not return a valid upload address.");
  for (let offset = 0; offset < upload.bytes; offset += chunkSize) {
    const data = yield* chunk(fs, upload, offset);
    const end = offset + data.byteLength;
    const answer = yield* sendApi(
      cloudNames.drive,
      HttpClientRequest.put(address.href, {
        headers: { "Content-Range": `bytes ${offset}-${end - 1}/${upload.bytes}` },
        body: HttpBody.uint8Array(data, upload.mime),
      }).pipe(auth),
      180,
    );
    if (
      answer.status === 308 &&
      end < upload.bytes &&
      answer.headers.range === `bytes=0-${end - 1}`
    )
      continue;
    if (answer.status !== 200 && answer.status !== 201)
      return yield* cloudProblem("drive", answer.status);
    const receipt = yield* decodeAnswer(
      cloudNames.drive,
      driveReceipt,
    )(yield* metadata(cloudNames.drive, answer.text));
    if (
      end !== upload.bytes ||
      Number(receipt.size) !== upload.bytes ||
      (receipt.sha256Checksum && receipt.sha256Checksum !== upload.sha256)
    )
      return yield* mismatch();
    return receipt.name;
  }
  return yield* mismatch();
});

export const uploadDropbox = Effect.fn("Studio.dropboxUpload")(function* (
  api: CloudEndpoints,
  token: string,
  fs: FileSystem.FileSystem,
  upload: CloudUpload,
) {
  const send = Effect.fnUntraced(function* (route: string, args: unknown, body: Uint8Array) {
    const reply = yield* sendApi(
      cloudNames.dropbox,
      HttpClientRequest.post(api.content + "/2/files/" + route, {
        headers: { "Dropbox-API-Arg": yield* header(args) },
        body: HttpBody.uint8Array(body, "application/octet-stream"),
      }).pipe(HttpClientRequest.bearerToken(token)),
      180,
    );
    if (reply.status !== 200) return yield* cloudProblem("dropbox", reply.status);
    return reply.text;
  });
  const commit = {
    path: "/" + upload.name,
    mode: "add",
    autorename: true,
    mute: true,
    strict_conflict: true,
  };
  let session = "";
  for (let offset = 0; offset < upload.bytes; offset += chunkSize) {
    const data = yield* chunk(fs, upload, offset);
    const cursor = { session_id: session, offset };
    if (offset + data.byteLength === upload.bytes) {
      const response = session
        ? yield* send("upload_session/finish", { cursor, commit }, data)
        : yield* send("upload", commit, data);
      const receipt = yield* decodeAnswer(
        cloudNames.dropbox,
        dropboxReceipt,
      )(yield* metadata(cloudNames.dropbox, response));
      if (
        receipt.size !== upload.bytes ||
        (receipt.content_hash && receipt.content_hash !== upload.dropboxHash)
      )
        return yield* mismatch();
      return receipt.name;
    }
    if (!session) {
      const started = yield* send("upload_session/start", { close: false }, data);
      const who = yield* decodeAnswer(
        cloudNames.dropbox,
        Schema.Struct({ session_id: Schema.String }),
      )(yield* metadata(cloudNames.dropbox, started));
      session = who.session_id;
    } else yield* send("upload_session/append_v2", { cursor, close: false }, data);
  }
  return yield* mismatch();
});
