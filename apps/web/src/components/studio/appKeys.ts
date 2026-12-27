import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Client = Schema.Struct({ client_id: Schema.String, client_secret: Schema.String });
/** The file Google offers after creating a client. */
const GoogleFile = Schema.fromJsonString(
  Schema.Struct({ installed: Schema.optional(Client), web: Schema.optional(Client) }),
);
const decode = Schema.decodeUnknownOption(GoogleFile);

/** Both halves of an app's sign-in, when one paste or file holds them together. */
export function readAppKeys(text: string): { id: string; secret: string } | null {
  const file = Option.getOrUndefined(decode(text));
  const client = file?.installed ?? file?.web;
  if (client) return { id: client.client_id, secret: client.client_secret };
  const labelled = /client[ _]?(?:key|id)\W+([\w.-]+)[\s\S]*?client[ _]?secret\W+([\w.-]+)/iu.exec(
    text,
  );
  const [id, secret, ...more] = labelled ? labelled.slice(1) : text.trim().split(/\s+/u);
  return id && secret && more.length === 0 ? { id, secret } : null;
}
