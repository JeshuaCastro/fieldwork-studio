import type { StudioAsset, StudioToolItem } from "@t3tools/contracts";
import {
  asObject,
  isSensitiveField,
  libraryRef,
  refId,
  toolSchema,
  toolTitle,
  type ToolObject,
} from "./toolCatalog.ts";

export type MediaKind = "image" | "video" | "audio";
type Scalar = string | number | boolean;

interface Base {
  readonly path: ReadonlyArray<string>;
  readonly label: string;
  /** The provider's own words, for a hover. */
  readonly about: string;
  readonly required: boolean;
  /** Shown with the prompt. Everything else waits behind the settings control. */
  readonly primary: boolean;
}
export type ToolField = Base &
  (
    | { readonly kind: "text"; readonly long: boolean; readonly initial: string }
    | {
        readonly kind: "number";
        readonly min?: number | undefined;
        readonly max?: number | undefined;
        readonly whole: boolean;
        readonly initial: number | null;
      }
    | { readonly kind: "toggle"; readonly initial: boolean }
    | {
        readonly kind: "choice";
        readonly options: ReadonlyArray<Scalar>;
        readonly many: boolean;
        readonly initial: Scalar | null;
      }
    | {
        readonly kind: "media";
        readonly accepts: ReadonlyArray<MediaKind>;
        readonly many: boolean;
        readonly most: number;
        /** The roles a file can play when the tool takes `{role, value}` entries. */
        readonly roles: ReadonlyArray<string> | null;
      }
    /** Something the account already has, such as a voice, chosen from what `from` lists. */
    | { readonly kind: "pick"; readonly from: string; readonly many: boolean }
    | { readonly kind: "list" }
    /** Several of the same small form, such as the lines of a dialogue. */
    | {
        readonly kind: "rows";
        readonly most: number;
        readonly fieldsOf: (row: ToolObject) => ReadonlyArray<ToolField>;
      }
    | { readonly kind: "json" }
  );

/** Filled in by Fieldwork, or of no use to anyone reading the form. */
const HIDDEN =
  /^(?:context|get_cost|dry_run|quote_ref|idempotency_key|client_token|publish_token|sha256|timezone|cursor|after|page|page_token)$/iu;
const words = (id: string) => ` ${toolTitle(id).toLowerCase()} `;
const PROMPT =
  / (?:prompt|script|lyrics|text|instructions?|description|query|message|brief|caption|search) /u;
const COMMON =
  / (?:model|aspect|ratio|duration|seconds|resolution|quality|count|style|voice|language|mode|genre|mood) /u;
const MEDIA_NAME =
  / (?:media|medias|image|images|video|videos|audio|audios|photo|photos|picture|clip|file|files|frame|footage|recording) /u;

const kindsOf = (id: string, about: string): ReadonlyArray<MediaKind> => {
  const name = words(id);
  const found = [
    ...(/ (?:image|images|photo|photos|picture|frame) /u.test(name) ? (["image"] as const) : []),
    ...(/ (?:video|videos|clip|footage) /u.test(name) ? (["video"] as const) : []),
    ...(/ (?:audio|audios|recording|voice) /u.test(name) ? (["audio"] as const) : []),
  ];
  if (found.length > 0) return found;
  const text = about.toLowerCase();
  const said = (["image", "video", "audio"] as const).filter((kind) => text.includes(kind));
  return said.length > 0 ? said : ["image", "video", "audio"];
};

const singular = (word: string) => word.replace(/ies$/u, "y").replace(/s$/u, "");
/** Names a list goes by when it is not the plural of what it holds. */
const ALSO: Readonly<Record<string, ReadonlyArray<string>>> = {
  soul: ["character"],
  preset: ["preset", "style"],
  effect: ["sound effect", "sfx"],
  sound: ["sound effect", "sfx"],
  track: ["music", "song"],
  song: ["music"],
  element: ["reference element", "element"],
};

/** The tool that lists what an id field refers to, so nobody has to know an id. */
const listerFor = (id: string, tool: string, tools: ReadonlyArray<string>) => {
  const match = /^(.+?)[_ ]?ids?$/iu.exec(id.replace(/([a-z\d])([A-Z])/gu, "$1_$2"));
  if (match?.[1] === undefined) return null;
  const subject = words(match[1]).trim();
  const last = subject.split(" ").at(-1) ?? subject;
  const names = [subject, last, ...(ALSO[last] ?? [])].map(singular);
  const family = tool.split("_").slice(0, 2).join("_");
  const whole = (name: string) => words(name).includes(` ${subject}`);
  const found = tools
    .filter((name) => {
      const text = words(name);
      return (
        / (?:list|show|get|search|find|explore) /u.test(text) &&
        !/ (?:by|sharing|publication|asset prompt|source|status|submission|instructions) /u.test(
          text,
        ) &&
        names.some((noun) => text.split(" ").some((word) => singular(word) === noun))
      );
    })
    .toSorted(
      (a, b) =>
        Number(whole(b)) - Number(whole(a)) ||
        Number(b.startsWith(family)) - Number(a.startsWith(family)) ||
        Number(/list|search/u.test(b)) - Number(/list|search/u.test(a)) ||
        a.length - b.length,
    );
  return found[0] ?? null;
};

const scalar = (value: unknown): value is Scalar =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";
const constOf = (node: ToolObject): Scalar | null =>
  scalar(node.const)
    ? node.const
    : Array.isArray(node.enum) && node.enum.length === 1 && scalar(node.enum[0])
      ? node.enum[0]
      : null;
const optionsOf = (node: ToolObject): ReadonlyArray<Scalar> | null => {
  if (Array.isArray(node.enum) && node.enum.length > 0) {
    const values = node.enum.filter(scalar);
    return values.length > 0 ? values : null;
  }
  return null;
};

export const valueAt = (args: ToolObject, path: ReadonlyArray<string>): unknown =>
  path.reduce<unknown>((node, key) => asObject(node)[key], args);

/** A copy with one value changed. Undefined takes it out, along with any object that leaves empty. */
export const withValue = (
  args: ToolObject,
  path: ReadonlyArray<string>,
  value: unknown,
): ToolObject => {
  const [key, ...rest] = path;
  if (key === undefined) return asObject(value);
  const next = rest.length > 0 ? withValue(asObject(args[key]), rest, value) : value;
  const empty = next === undefined || (rest.length > 0 && Object.keys(asObject(next)).length === 0);
  const { [key]: _, ...others } = args;
  return empty ? others : { ...args, [key]: next };
};

/**
 * What a tool takes, as controls a person already knows. It reads whatever schema the account sent,
 * and only what it cannot place stays JSON.
 */
export const toolFields = (
  tool: { readonly name: string; readonly inputSchema: unknown },
  args: ToolObject,
  tools: ReadonlyArray<string> = [],
): ReadonlyArray<ToolField> => {
  const { root, resolve } = toolSchema(tool.inputSchema);
  const found: Array<ToolField> = [];

  /** Follows references, drops `null`, and picks the variant the current value belongs to. */
  const settle = (source: unknown, value: unknown): ToolObject => {
    const node = resolve(source);
    const union = [node.anyOf, node.oneOf].find(Array.isArray);
    if (union === undefined) {
      const { allOf, ...own } = node;
      return Array.isArray(allOf)
        ? Object.assign({}, own, ...allOf.map((part) => settle(part, value)))
        : node;
    }
    const { anyOf: _any, oneOf: _one, ...own } = node;
    const variants = union.map((part) => settle(part, value)).filter((v) => v.type !== "null");
    const constants = variants.map(constOf);
    if (constants.length > 1 && constants.every((item) => item !== null))
      return { ...own, type: "string", enum: constants };
    const objects = variants.filter((v) => Object.keys(asObject(v.properties)).length > 0);
    if (objects.length > 1) {
      const picked = asObject(value);
      const tells = Object.keys(asObject(objects[0]?.properties)).find((key) =>
        objects.every((v) => constOf(resolve(asObject(v.properties)[key])) !== null),
      );
      if (tells !== undefined) {
        const constant = (v: ToolObject) => constOf(resolve(asObject(v.properties)[tells]));
        const chosen = objects.find((v) => constant(v) === picked[tells]) ?? objects[0];
        return {
          ...own,
          ...chosen,
          properties: {
            [tells]: { enum: objects.map(constant) },
            ...Object.fromEntries(
              Object.entries(asObject(chosen?.properties)).filter(([key]) => key !== tells),
            ),
          },
        };
      }
    }
    return { ...own, ...(objects[0] ?? variants.find((v) => v.enum) ?? variants[0]) };
  };

  const visit = (source: unknown, path: ReadonlyArray<string>, needed: boolean, depth: number) => {
    const node = settle(source, valueAt(args, path));
    const id = path.at(-1) ?? "";
    if (path.length > 0 && (HIDDEN.test(id) || isSensitiveField(id))) return;
    const about = typeof node.description === "string" ? node.description : "";
    const name = words(id);
    const base = {
      path,
      label:
        typeof node.title === "string" && node.title.length < 40
          ? node.title
          : toolTitle(id.replace(/_?ids?$/iu, "") || id),
      about,
      required: needed && node.default === undefined,
      primary: needed || COMMON.test(name),
    };
    const initial = node.default;
    const properties = asObject(node.properties);
    if (Object.keys(properties).length > 0 && depth < 4) {
      const required = Array.isArray(node.required) ? node.required : [];
      for (const [key, child] of Object.entries(properties))
        visit(
          child,
          [...path, key],
          required.includes(key) && (needed || depth < 2 || valueAt(args, path) !== undefined),
          depth + 1,
        );
      return;
    }
    if (path.length === 0) return;
    const constant = constOf(node);
    const options = constant === null ? optionsOf(node) : [constant];
    if (options !== null) {
      // One possible value is a fact, not a question. It is still sent where the tool insists.
      if (options.length === 1 && !base.required) return;
      found.push({
        ...base,
        kind: "choice",
        options,
        many: false,
        initial: scalar(initial) ? initial : null,
      });
      return;
    }
    if (node.type === "boolean") {
      found.push({ ...base, kind: "toggle", initial: initial === true });
      return;
    }
    if (node.type === "integer" || node.type === "number") {
      const min = typeof node.minimum === "number" ? node.minimum : undefined;
      const max = typeof node.maximum === "number" ? node.maximum : undefined;
      found.push({
        ...base,
        kind: "number",
        min,
        max,
        whole: node.type === "integer",
        initial: typeof initial === "number" ? initial : null,
      });
      return;
    }
    const isMedia =
      MEDIA_NAME.test(name) && !/ (?:type|name|count|format|model|title) /u.test(name);
    if (node.type === "array") {
      const item = settle(node.items, undefined);
      const parts = asObject(item.properties);
      const most = typeof node.maxItems === "number" ? node.maxItems : 16;
      if (isMedia && Object.hasOwn(parts, "value")) {
        const roles = optionsOf(settle(parts.role, undefined))?.map(String) ?? [];
        const accepts = (["image", "video", "audio"] as const).filter((kind) =>
          roles.some((role) => role.includes(kind)),
        );
        found.push({
          ...base,
          primary: true,
          kind: "media",
          many: true,
          most,
          roles,
          accepts: accepts.length > 0 ? accepts : kindsOf(id, about),
        });
        return;
      }
      if (item.type === "string" || item.type === undefined) {
        const values = optionsOf(item);
        const from = listerFor(id, tool.name, tools);
        if (isMedia)
          found.push({
            ...base,
            primary: true,
            kind: "media",
            many: true,
            most,
            roles: null,
            accepts: kindsOf(id, about),
          });
        else if (values !== null)
          found.push({ ...base, kind: "choice", options: values, many: true, initial: null });
        else if (from !== null) found.push({ ...base, kind: "pick", from, many: true });
        else if (item.type === "string") found.push({ ...base, kind: "list" });
        else found.push({ ...base, kind: "json" });
        return;
      }
      if (Object.keys(parts).length > 0 && depth < 4) {
        // References inside the item still point into the whole schema.
        const { $defs, definitions, components } = root;
        const inputSchema = { $defs, definitions, components, ...resolve(node.items) };
        found.push({
          ...base,
          kind: "rows",
          most,
          fieldsOf: (row) => toolFields({ name: tool.name, inputSchema }, row, tools),
        });
        return;
      }
      found.push({ ...base, kind: "json" });
      return;
    }
    if (node.type === "string" || (node.type === undefined && !node.properties && depth > 0)) {
      const from = isMedia ? null : listerFor(id, tool.name, tools);
      if (isMedia && !PROMPT.test(name))
        found.push({
          ...base,
          primary: true,
          kind: "media",
          many: false,
          most: 1,
          roles: null,
          accepts: kindsOf(id, about),
        });
      else if (from !== null)
        found.push({ ...base, primary: true, kind: "pick", from, many: false });
      else if (node.type === undefined && !PROMPT.test(name)) found.push({ ...base, kind: "json" });
      else {
        const long = PROMPT.test(name) && !/ negative /u.test(name);
        found.push({
          ...base,
          primary: base.primary || long,
          kind: "text",
          long,
          initial: typeof initial === "string" ? initial : "",
        });
      }
      return;
    }
    found.push({ ...base, kind: "json" });
  };
  visit(root, [], true, 0);
  return found;
};

/** The one field someone writes in: the tool's own prompt, or the nearest thing it has. */
export const promptOf = (fields: ReadonlyArray<ToolField>) =>
  fields.find((field) => field.kind === "text" && field.long && field.required) ??
  fields.find((field) => field.kind === "text" && field.long);

export const mediaKindsOf = (fields: ReadonlyArray<ToolField>): ReadonlyArray<MediaKind> => [
  ...new Set(fields.flatMap((field) => (field.kind === "media" ? field.accepts : []))),
];

const roleFor = (
  field: ToolField & { readonly kind: "media" },
  kind: MediaKind,
  taken: ReadonlyArray<unknown>,
) => {
  const roles = field.roles ?? [];
  // Roles such as "subject" or "style" say how a file is used and leave open which kind it is.
  const fits = roles.some((role) => /image|video|audio/u.test(role))
    ? roles.filter((role) => role.includes(kind))
    : roles;
  return fits.find((role) => !taken.some((entry) => asObject(entry).role === role)) ?? fits[0];
};

type FileFacts = Pick<StudioAsset, "id" | "kind" | "width" | "height" | "durationSeconds">;

/** The fields beside a media field that only repeat what the file already says. */
const factsBeside = (
  field: ToolField,
  asset: FileFacts,
  fields: ReadonlyArray<ToolField>,
): ReadonlyArray<readonly [ReadonlyArray<string>, string | number]> => {
  const facts: Readonly<Record<string, string | number | null>> = {
    width: asset.width,
    height: asset.height,
    media_type: asset.kind,
    duration_seconds: asset.durationSeconds,
  };
  return Object.entries(facts).flatMap(([name, value]) => {
    const path = [...field.path.slice(0, -1), name];
    return value !== null && fields.some((item) => item.path.join("/") === path.join("/"))
      ? [[path, value] as const]
      : [];
  });
};

/** Puts a library file into a media field. */
export const withMedia = (
  args: ToolObject,
  field: ToolField & { readonly kind: "media" },
  asset: Pick<StudioAsset, "id" | "kind">,
  fields: ReadonlyArray<ToolField>,
): ToolObject => {
  if (asset.kind === "file") return args;
  const ref = libraryRef(asset.id);
  const now = valueAt(args, field.path);
  const held = Array.isArray(now) ? now : [];
  const role = field.roles === null ? undefined : roleFor(field, asset.kind, held);
  const entry = field.roles === null ? ref : { ...(role ? { role } : {}), value: ref };
  const next = withValue(
    args,
    field.path,
    field.many ? [...held, entry].slice(-field.most) : entry,
  );
  // Facts about the last file would be wrong for this one.
  const blank = { ...asset, width: 0, height: 0, durationSeconds: 0 };
  return factsBeside(field, blank, fields).reduce(
    (rest, [path]) => withValue(rest, path, undefined),
    next,
  );
};

/** Answers what a tool asks about a chosen file from the file itself. */
export const withFileFacts = (
  args: ToolObject,
  fields: ReadonlyArray<ToolField>,
  assets: ReadonlyArray<FileFacts>,
): ToolObject => {
  let next = args;
  for (const field of fields) {
    if (field.kind !== "media") continue;
    const now = valueAt(args, field.path);
    const last: unknown = Array.isArray(now) ? now.at(-1) : now;
    const id = refId(typeof last === "string" ? last : asObject(last).value);
    const asset = assets.find((item) => item.id === id);
    if (asset === undefined) continue;
    for (const [path, value] of factsBeside(field, asset, fields))
      if (valueAt(next, path) === undefined) next = withValue(next, path, value);
  }
  return next;
};

/** Puts a link into a media field, for a file that already lives somewhere the account can reach. */
export const withMediaLink = (
  args: ToolObject,
  field: ToolField & { readonly kind: "media" },
  url: string,
): ToolObject => {
  const now = valueAt(args, field.path);
  const held = Array.isArray(now) ? now : [];
  const role = field.roles === null ? undefined : roleFor(field, field.accepts[0] ?? "image", held);
  const entry = field.roles === null ? url : { ...(role ? { role } : {}), value: url };
  return withValue(args, field.path, field.many ? [...held, entry].slice(-field.most) : entry);
};

/** Chooses something the account listed, and fills in what the tool asks to know beside its id. */
export const withPick = (
  args: ToolObject,
  field: ToolField & { readonly kind: "pick" },
  item: Pick<StudioToolItem, "id" | "fields">,
  fields: ReadonlyArray<ToolField>,
): ToolObject => {
  const now = valueAt(args, field.path);
  const held = Array.isArray(now) ? now : [];
  let next = withValue(
    args,
    field.path,
    field.many
      ? held.includes(item.id)
        ? held.filter((id) => id !== item.id)
        : [...held, item.id]
      : item.id,
  );
  const beside = field.path.slice(0, -1);
  for (const [name, value] of Object.entries(item.fields)) {
    const path = [...beside, name].join("/");
    const other = fields.find((entry) => entry.path.join("/") === path);
    if (other && other !== field && other.kind !== "media" && other.kind !== "pick")
      next = withValue(next, other.path, value);
  }
  return next;
};

/** What a listing needs before it can be opened: the choice that lists, where it offers one. */
export const listingArgs = (fields: ReadonlyArray<ToolField>, args: ToolObject): ToolObject =>
  missingFields(fields, args).reduce<ToolObject>((next, field) => {
    if (field.kind !== "choice") return next;
    const lists = field.options.find((option) =>
      /^(?:list|browse|search|get)$/iu.test(`${option}`),
    );
    return withValue(next, field.path, lists ?? field.options[0]);
  }, args);

/** Starts every question that must be answered on its first answer, so only words are left to add. */
export const withFirstChoices = (fields: ReadonlyArray<ToolField>, args: ToolObject): ToolObject =>
  missingFields(fields, args).reduce<ToolObject>(
    (next, field) =>
      field.kind === "choice" && !field.many ? withValue(next, field.path, field.options[0]) : next,
    args,
  );

/** The field that would take this kind of file, preferring one that must be filled. */
export const mediaFieldFor = (fields: ReadonlyArray<ToolField>, kind: MediaKind) => {
  const fits = fields.filter(
    (field): field is ToolField & { readonly kind: "media" } =>
      field.kind === "media" && field.accepts.includes(kind),
  );
  return fits.find((field) => field.required) ?? fits[0];
};

export const rowsIn = (value: unknown): ReadonlyArray<ToolObject> =>
  Array.isArray(value) ? value.map(asObject) : [];

/** What must be filled in before a tool can be asked for anything. */
export const missingFields = (
  fields: ReadonlyArray<ToolField>,
  args: ToolObject,
): ReadonlyArray<ToolField> =>
  fields.filter((field) => {
    const value = valueAt(args, field.path);
    if (
      field.kind === "rows" &&
      rowsIn(value).some((row) => missingFields(field.fieldsOf(row), row).length > 0)
    )
      return true;
    if (!field.required) return false;
    return value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  });
