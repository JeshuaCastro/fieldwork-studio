import * as Schema from "effect/Schema";

/** Names the operating system would use to confuse this app with an installed T3 Code. */
const UPSTREAM_IDENTIFIER = /com\.t3tools[\w.]*|t3code[\w-]*|t3\.codes|T3-Code[\w-]*|T3 Tools/giu;

export class UpstreamIdentityError extends Schema.TaggedError<UpstreamIdentityError>()(
  "UpstreamIdentityError",
  { source: Schema.String, identifiers: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `${this.source} claims T3 Code identifiers: ${this.identifiers.join(", ")}.`;
  }
}

/** Every upstream identifier in packaged metadata, once each. */
export const upstreamIdentifiersIn = (metadata: string): ReadonlyArray<string> => [
  ...new Set(metadata.match(UPSTREAM_IDENTIFIER)),
];

/** What this build registers with the system, and the upstream names it keeps inside its own files. */
export const desktopIdentityInventory = (input: {
  readonly appId: string;
  readonly productName: string;
  readonly version: string;
  readonly platform: string;
  readonly updates: unknown;
}) => ({
  ...input,
  linkSchemes: ["fieldwork"],
  command: "fieldwork",
  profileFolder: "fieldwork-studio",
  homeFolder: "~/.fieldwork",
  environmentPrefix: "FIELDWORK_",
  gitRefs: "refs/fieldwork",
  serverPort: "assigned by the system",
  internalNamesKept: [
    "@t3tools/* and t3 workspace package names",
    "t3-code MCP server name",
    "t3code: browser storage keys, inside this app's own profile",
    "t3.json project file",
  ],
});
