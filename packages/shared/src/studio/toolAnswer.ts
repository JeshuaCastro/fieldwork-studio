import type { StudioToolItem } from "@t3tools/contracts";
import { asObject, toolTitle, type ToolObject } from "./toolCatalog.ts";

export type JobPhase = "running" | "succeeded" | "failed" | "cancelled";

/** What a tool's answer holds, whatever shape the provider gave it. */
export interface ToolAnswer {
  readonly jobs: ReadonlyArray<string>;
  readonly phase: JobPhase | null;
  /** Finished files. */
  readonly media: ReadonlyArray<string>;
  /** Pages to open at the provider. */
  readonly links: ReadonlyArray<string>;
  readonly facts: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly text: string;
  readonly detail: string | null;
  readonly credits: number | null;
}

const MEDIA_URL = /\.(png|jpe?g|webp|gif|mp4|mov|webm|m4v|mp3|wav|m4a|ogg|flac|aac)(?:$|[?#])/iu;
const PAGE_HOST = /^(?:www\.|app\.)?(?:elevenlabs\.io|higgsfield\.ai|artlist\.io|fuser\.studio)$/iu;
const PHASES: ReadonlyArray<readonly [RegExp, JobPhase]> = [
  [/^(?:succeeded|success|completed?|done|finished|ready)$/iu, "succeeded"],
  [/^(?:failed|failure|error|errored|rejected|nsfw|blocked|ip_detected)$/iu, "failed"],
  [/^(?:cancell?ed|aborted|stopped)$/iu, "cancelled"],
  [
    /^(?:queued|pending|running|processing|in[_ -]?progress|submitted|started|created|waiting|training)$/iu,
    "running",
  ],
];
const JOB_KEYS = /^(?:job|request|generation|task|run|job_set)_?id$/iu;
/** Echoed inputs and small previews also have media addresses, and neither is a result. */
const ECHO =
  /^(?:input|params|parameters|request|medias|start|end|reference|min|thumb|preview|poster|avatar|icon|logo)/iu;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const safeUrl = (value: string) => {
  const url = value.length <= 8192 && !/[\s<>]/u.test(value) ? URL.parse(value) : null;
  return url !== null && /^https?:$/u.test(url.protocol) && !url.username && !url.password
    ? url
    : null;
};
const mediaKindOf = (address: string): "image" | "video" | "audio" | null => {
  const extension = MEDIA_URL.exec(address)?.[1]?.toLowerCase();
  if (extension === undefined) return null;
  if (/^(?:png|jpe?g|webp|gif)$/u.test(extension)) return "image";
  return /^(?:mp4|mov|webm|m4v)$/u.test(extension) ? "video" : "audio";
};

export const readToolAnswer = (answer: unknown): ToolAnswer => {
  const jobs = new Set<string>();
  const media = new Set<string>();
  const links = new Set<string>();
  const phases = new Set<JobPhase>();
  let detail: string | null = null;
  let credits: number | null = null;

  const address = (value: string, key: string) => {
    const url = safeUrl(value);
    if (url === null) return;
    if (MEDIA_URL.test(url.pathname)) media.add(value);
    else if (PAGE_HOST.test(url.hostname)) links.add(value);
    else if (/(?:^|_)(?:url|output|result|download)|Url$/iu.test(key)) media.add(value);
  };
  const visit = (node: unknown, key: string, depth: number) => {
    if (depth > 8) return;
    if (typeof node === "string") {
      if (/^https?:\/\//iu.test(node) && !/\s/u.test(node)) address(node, key);
      else
        for (const [link] of node.matchAll(/https:\/\/[^\s"<>`)\]]+/giu))
          address(link.replace(/[.,;]+$/u, ""), "");
      return;
    }
    if (Array.isArray(node)) {
      for (const entry of node) visit(entry, key, depth + 1);
      return;
    }
    const fields = asObject(node);
    const phase = PHASES.find(([pattern]) =>
      pattern.test(text(fields.status) || text(fields.state)),
    )?.[1];
    if (phase !== undefined) phases.add(phase);
    const named = Object.entries(fields).filter(
      ([name, value]) =>
        JOB_KEYS.test(name.replace(/([a-z])([A-Z])/gu, "$1_$2")) &&
        (typeof value === "string" || typeof value === "number") &&
        value !== "",
    );
    for (const [, value] of named) jobs.add(String(value));
    // A bare id means a job only beside a status.
    if (named.length === 0 && phase !== undefined && text(fields.id) !== "")
      jobs.add(text(fields.id));
    for (const name of ["credits_used", "creditsUsed", "charged_credits", "chargedCredits"])
      if (typeof fields[name] === "number") credits = (credits ?? 0) + Number(fields[name]);
    for (const name of ["error", "message", "detail"])
      if (detail === null && text(fields[name]) !== "") detail = text(fields[name]).slice(0, 300);
    for (const [name, child] of Object.entries(fields))
      if (!ECHO.test(name)) visit(child, name, depth + 1);
  };
  visit(answer, "", 0);

  const fields = asObject(answer);
  const inner = Object.keys(fields).length === 1 ? asObject(Object.values(fields)[0]) : {};
  const facts = Object.entries(Object.keys(inner).length > 0 ? inner : fields)
    .flatMap(([name, value]) =>
      (typeof value === "number" || typeof value === "boolean" || typeof value === "string") &&
      value !== "" &&
      String(value).length <= 160 &&
      !/(?:^|_)(?:id|ids|url|uri|token|cursor|status|state|message|ok|success)$|Id$|Url$|^(?:credits_used|creditsUsed|charged_credits|chargedCredits)$/u.test(
        name,
      )
        ? [{ label: toolTitle(name), value: String(value) }]
        : [],
    )
    .slice(0, 12);
  const said =
    typeof answer === "string"
      ? answer
      : ["text", "transcript", "summary", "instructions_markdown", "markdown", "message"]
          .map((name) => text(fields[name]) || text(inner[name]))
          .find((value) => value !== "");
  return {
    jobs: [...jobs].slice(0, 24),
    phase: phases.has("running")
      ? "running"
      : phases.has("succeeded")
        ? "succeeded"
        : ([...phases][0] ?? null),
    media: [...media].slice(0, 24),
    links: [...links].slice(0, 6),
    facts,
    text: (said ?? "").slice(0, 8000),
    detail,
    credits,
  };
};

const NAMES = ["name", "title", "display_name", "displayName", "label", "caption", "prompt"];
const DETAILS = [
  "artist",
  "artist_name",
  "category",
  "gender",
  "accent",
  "language",
  "model",
  "type",
  "description",
];
const own = (fields: ToolObject, names: ReadonlyArray<string>) =>
  names.map((name) => text(fields[name])).find((value) => value !== "") ?? "";

const urlsIn = (value: unknown, depth = 0): ReadonlyArray<string> => {
  if (depth > 4) return [];
  if (typeof value === "string") return safeUrl(value) === null ? [] : [value];
  if (Array.isArray(value)) return value.flatMap((entry) => urlsIn(entry, depth + 1));
  return Object.entries(asObject(value)).flatMap(([name, child]) =>
    /^(?:params|input|request)/iu.test(name) ? [] : urlsIn(child, depth + 1),
  );
};

const itemOf = (entry: unknown): StudioToolItem | null => {
  const fields = asObject(entry);
  const keys = Object.keys(fields);
  const idKey =
    keys.find((key) => key === "id") ??
    keys.find((key) => /(?:^|_)id$|Id$/u.test(key) && !/^(?:workspace|owner|user)/iu.test(key)) ??
    keys.find((key) => /^(?:slug|key|model)$/u.test(key));
  const id = idKey === undefined ? undefined : fields[idKey];
  if (typeof id !== "string" && typeof id !== "number") return null;
  const urls = urlsIn(fields);
  const still = keys.find((key) => /thumb|cover|poster|image|avatar|artwork|min/iu.test(key));
  const image =
    urls.find((url) => mediaKindOf(url) === "image") ??
    (still === undefined ? undefined : urlsIn(fields[still])[0]) ??
    null;
  const file =
    urls.find((url) => mediaKindOf(url) === "video") ??
    urls.find((url) => mediaKindOf(url) === "audio") ??
    (typeof fields.preview_url === "string" ? urlsIn(fields.preview_url)[0] : undefined) ??
    image;
  const detail = own(fields, DETAILS);
  const title = own(fields, NAMES) || String(id);
  return {
    id: String(id),
    title: title.slice(0, 160),
    detail: detail === title ? "" : detail.slice(0, 120),
    image,
    media: file,
    kind:
      file === null
        ? null
        : (mediaKindOf(file) ?? (/audio|sound|voice/iu.test(keys.join(" ")) ? "audio" : null)),
    // What a form may need beside the id, such as which kind of voice this is.
    fields: Object.fromEntries(
      Object.entries(fields)
        .filter(
          (field): field is [string, string | number | boolean] =>
            ["string", "number", "boolean"].includes(typeof field[1]) &&
            String(field[1]).length <= 200 &&
            !/url|token|secret/iu.test(field[0]),
        )
        .slice(0, 16),
    ),
  };
};

/** The list in an answer: the first array whose entries can each be told apart. */
export const readToolItems = (answer: unknown): ReadonlyArray<StudioToolItem> => {
  const queue: Array<unknown> = [answer];
  for (let steps = 0; queue.length > 0 && steps < 500; steps += 1) {
    const node = queue.shift();
    if (Array.isArray(node)) {
      const items = node.map(itemOf).filter((item) => item !== null);
      if (items.length > 0 && items.length === node.length) return items.slice(0, 100);
      queue.push(...node);
    } else queue.push(...Object.values(asObject(node)));
  }
  return [];
};

/** The arguments that ask for the next page, when the answer says there is one. */
export const readNextPage = (answer: unknown): ToolObject | null => {
  const queue: Array<unknown> = [answer];
  for (let steps = 0; queue.length > 0 && steps < 50; steps += 1) {
    const fields = asObject(queue.shift());
    for (const [name, value] of Object.entries(fields)) {
      const next = /^next_?(cursor|offset|page_token|page)$/iu.exec(name);
      if (next?.[1] && (typeof value === "string" || typeof value === "number") && value !== "")
        return { [/page_token/iu.test(next[1]) ? "after" : next[1].toLowerCase()]: value };
      if (typeof value === "object" && value !== null && !Array.isArray(value)) queue.push(value);
    }
  }
  return null;
};

/** The account's own way to ask how a job is going, if it has one that takes only the job. */
export const statusToolOf = (
  tools: ReadonlyArray<{
    readonly name: string;
    readonly readOnly: boolean;
    readonly inputSchema: unknown;
  }>,
): { readonly name: string; readonly field: string } | null => {
  const found = tools.flatMap((tool) => {
    const name = toolTitle(tool.name).toLowerCase();
    if (
      !tool.readOnly ||
      !/\b(?:job|generation|task|request|run)\b/u.test(name) ||
      !/\b(?:status|result|get|check|poll)\b/u.test(name)
    )
      return [];
    const schema = asObject(tool.inputSchema);
    const required = Array.isArray(schema.required) ? schema.required : [];
    const fields = required.length > 0 ? required : Object.keys(asObject(schema.properties));
    const field = fields.find((key) => typeof key === "string" && /id$/iu.test(key));
    return typeof field === "string" && required.length <= 1
      ? [{ name: tool.name, field, plain: /\bjob status\b/u.test(name) }]
      : [];
  });
  return found.find((tool) => tool.plain) ?? found[0] ?? null;
};
