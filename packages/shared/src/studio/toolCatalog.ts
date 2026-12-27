import type { StudioProvider, StudioToolEntry, StudioToolSpec } from "@t3tools/contracts";

export const toolTitle = (key: string) =>
  key
    .replace(/([a-z\d])([A-Z])/gu, "$1 $2")
    .replace(/[_./-]+/gu, " ")
    .trim()
    .replace(/^./u, (letter) => letter.toUpperCase());

type Group = StudioToolEntry["group"];

/** First match wins, so the narrower jobs come before the broad ones. */
const GROUPS: ReadonlyArray<readonly [RegExp, Group]> = [
  [
    /\b(?:voices?|speech|speak|sound|sfx|audio|music|songs?|dub(?:bing)?|stems?|transcri\w*|lip ?sync|narrat\w*|dialogue)\b/u,
    "sound",
  ],
  [/\b(?:virality|analysis|analy[sz]e|insights?|predict\w*)\b/u, "insights"],
  [
    /\b(?:characters?|soul|elements?|avatars?|influencers?|persona|digital twin)\b(?!.*\bads studio\b)/u,
    "cast",
  ],
  [/\b(?:marketing|ads|brands?|products?|katana|drama|what if|tiktok|social|explainer)\b/u, "ads"],
  [
    /\b(?:upscale|enhance|outpaint|expand|reframe|resize|remove background|background|motion control|inpaint|restore|relight|editing room|clipper|trim|crop|colou?r grade|visual effects?|replace)\b/u,
    "edit",
  ],
  [/\b(?:scene builder|3d)\b/u, "create"],
  [
    /\b(?:projects?|folders?|canvas(?:es)?|flows?|assets?|workspaces?|timelines?|scenes?)\b/u,
    "projects",
  ],
  [
    /\b(?:generations?|medias?|jobs?|history|balance|credits?|usage|transactions?|account|status|result)\b(?!.*\bgenerate\b)/u,
    "history",
  ],
  [
    /\b(?:generate|create|make|presets?|animat\w*|models?|image|video|3d|text to|styles?|templates?|apps?)\b/u,
    "create",
  ],
];

/** What people reach for first. A tool that matches an earlier line is shown sooner. */
const FEATURED: ReadonlyArray<RegExp> = [
  /^generate image$/u,
  /^generate video$/u,
  /^generate (?:audio|3d)$|^(?:text to speech|speech|generate speech|create music|generate music)$/u,
  /^(?:upscale|remove background|outpaint|reframe|motion control|voice change)/u,
  /^(?:text to|image to|sound effects?|music|lip ?sync|search (?:music|sound|sfx|songs?)|list voices|voices)/u,
  /^(?:get presets|show (?:characters|reference elements|generations|medias)|virality predictor|list projects)$/u,
  /^(?:execute preset|soul train|personal clipper create|create (?:project|voice)|generate .* batch|separate stems)/u,
  /^(?:video analysis create|marketing studio|ads studio generate|visual effects)/u,
];

/**
 * Handled somewhere better than a form: money, secrets, other people's access and machines belong in
 * the provider's own app, and the upload steps happen by themselves when a file is used.
 */
const ELSEWHERE =
  /\b(?:billing|payments?|purchase|subscriptions?|trial|plans|secrets?|tokens?|api keys?|sandbox|gpu|python|exec|db|repo|webhooks?|members?|invites?|admin|permissions?|limit increase|contests?|arena|hustle|enroll|register|registration|verification|feedback|(?:re|dis)?connect|preferences|get more tools|use higgsfield|agents?|websites?|estimate|playable|cancel trial)\b|^(?:media (?:upload|confirm|import)|genjutsu upload|canvas upload|upload|track |apps? )|widget$|picker|tiktok (?:publish|prepare)|meta ads (?:write|tools)|compose message|deploy|phone camera/u;

const DELETES =
  /\b(?:delete|remove (?:project|folder|asset)|canvas remove|archive|unarchive|erase|clear|disable)\b/u;
const PUBLISHES = /\b(?:publish|publication|unpublish|share|sharing|submit)\b/u;
const LOOKS =
  /(?:^|\b(?:studio|room|v2|influencer|3d|effects|builder|clipper|analysis|ads|marketing|elements) )(?:get|list|search|show|explore|find|browse|view|read|query|inspect|open|history|status|samples|presets|avatars|jobs)\b/u;
/** Arguments that only narrow a list. Anything else might ask a listing tool to make something. */
const NARROWS =
  /^(?:action|mode|cursor|size|limit|offset|page|page_size|after|query|search|q|type|types|status|filter|sort|category|source|language|gender|genre|mood|(?:\w+_)?ids?|only_completed|include_\w+)$/iu;
const LOOK_ACTIONS = /^(?:list|get|status|search|browse|preview|show|read)$/iu;

/** Steps another tool or the agent takes on the way to something. They come last. */
const PLUMBING = /^(?:get|resolve|prepare|inspect|open|reveal|jobs?|canvas|register)\b|\bget\b/u;

const plain = (name: string) => toolTitle(name).toLowerCase();

/** Whether a person's click can only be asking to see something. */
export const isLook = (
  tool: { readonly name: string; readonly readOnly: boolean; readonly destructive: boolean },
  args: ToolObject = {},
) =>
  tool.readOnly ||
  (LOOKS.test(plain(tool.name)) &&
    !tool.destructive &&
    !DELETES.test(plain(tool.name)) &&
    Object.keys(args).every((key) => NARROWS.test(key)) &&
    [args.action, args.mode].every(
      (action) => action === undefined || (typeof action === "string" && LOOK_ACTIONS.test(action)),
    ));

/** What a tool is for and how carefully it has to be asked. Null for one that belongs elsewhere. */
export const classifyTool = (
  tool: { readonly name: string; readonly readOnly: boolean; readonly destructive: boolean },
  provider: StudioProvider,
): Pick<StudioToolEntry, "group" | "rank" | "effect" | "spends" | "editor"> | null => {
  const name = plain(tool.name);
  if (ELSEWHERE.test(name)) return null;
  // Its canvas and run tools are what image and video steps already use.
  if (provider === "fuser" && /^(?:run|canvas|upload)\b/u.test(name)) return null;
  const group = GROUPS.find(([pattern]) => pattern.test(name))?.[1] ?? "more";
  const rank = FEATURED.findIndex((pattern) => pattern.test(name));
  const looks = isLook(tool);
  const effect =
    tool.destructive || DELETES.test(name)
      ? "deletes"
      : !looks && PUBLISHES.test(name)
        ? "publishes"
        : "none";
  const files =
    /^(?:create|rename|move|update|attach|copy|set|save|add|assign|organize|select)\b.*\b(?:folder|project|asset|like|canvas|elements?|workspace)\b|\b(?:quote|costs|cancel run)$/u;
  return {
    group,
    rank: rank >= 0 ? rank : FEATURED.length + Number(PLUMBING.test(name)),
    effect,
    spends: !looks && effect === "none" && !files.test(name),
    editor:
      provider === "higgsfield" && /^generate (?:image|video)$/u.test(name)
        ? name.endsWith("image")
          ? "image"
          : "video"
        : null,
  };
};

/** The kind of file a tool most likely answers with, read from its name. */
export const toolMakes = (name: string): StudioToolEntry["makes"] => {
  const said = plain(name);
  if (/\b(?:lip ?sync|motion|animat\w*|video|clips?|reels?|drama|explainer)\b/u.test(said))
    return "video";
  if (
    /\b(?:speech|voice\w*|sounds?|sfx|audio|music|songs?|dub\w*|stems?|narrat\w*|dialogue)\b/u.test(
      said,
    )
  )
    return "audio";
  return /\b(?:image|picture|photo|poster|outpaint|background|upscale|soul|headshot|thumbnail)\b/u.test(
    said,
  )
    ? "image"
    : null;
};

export type ToolObject = Readonly<Record<string, unknown>>;
export const asObject = (value: unknown): ToolObject =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as ToolObject) : {};
export const isSensitiveField = (key: string) =>
  /(password|passphrase|api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|cookie|bearer|^token$|^__proto__$|^constructor$|^prototype$)/iu.test(
    key,
  );
export function inputProblem(value: unknown, depth = 0): string | null {
  if (depth > 16) return "Inputs are nested too deeply.";
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (isSensitiveField(key))
        return "Keep credentials out of tool inputs. Use Accounts to sign in.";
      const problem = inputProblem(item, depth + 1);
      if (problem) return problem;
    }
  }
  return null;
}
export function toolSchema(input: unknown) {
  const root = asObject(input);
  const resolve = (field: unknown): ToolObject => {
    const node = asObject(field);
    if (typeof node.$ref === "string" && node.$ref.startsWith("#/")) {
      let result: unknown = root;
      for (const key of node.$ref.slice(2).split("/")) {
        const part = key.replaceAll("~1", "/").replaceAll("~0", "~");
        if (!Object.hasOwn(asObject(result), part)) return node;
        result = asObject(result)[part];
      }
      const { $ref: _, ...own } = node;
      return { ...asObject(result), ...own };
    }
    return node;
  };
  return { root: resolve(root), resolve };
}

const variantsOf = (node: ToolObject) =>
  Array.isArray(node.anyOf) ? node.anyOf : Array.isArray(node.oneOf) ? node.oneOf : null;

/** The ways a request can be made that still fit what has been chosen, such as its model. */
const fitting = (
  variants: ReadonlyArray<unknown>,
  value: unknown,
  resolve: (field: unknown) => ToolObject,
) => {
  const chosen = asObject(value);
  const fits = variants.map(resolve).filter((variant) =>
    Object.entries(asObject(variant.properties)).every(([key, field]) => {
      const constant = resolve(field).const;
      return constant === undefined || chosen[key] === undefined || constant === chosen[key];
    }),
  );
  return fits.length > 0 ? fits : variants;
};

/** Takes out what belonged to a choice that has since changed, such as another model's settings. */
export const withoutLeftovers = (inputSchema: unknown, args: ToolObject): ToolObject => {
  const { root, resolve } = toolSchema(inputSchema);
  const visit = (source: unknown, value: unknown): unknown => {
    const node = resolve(source);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
    const variants = variantsOf(node)
      ?.map(resolve)
      .filter((variant) => Object.keys(asObject(variant.properties)).length > 0);
    const [first] = variants?.length ? fitting(variants, value, resolve) : [node];
    const properties = asObject(asObject(first).properties);
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !variants?.length || Object.hasOwn(properties, key))
        .map(([key, child]) => [key, visit(properties[key], child)]),
    );
  };
  return asObject(visit(root, args));
};

export function checkToolInput(
  spec: Pick<StudioToolSpec, "inputSchema">,
  args: ToolObject,
): string | null {
  const unsafe = inputProblem(args);
  if (unsafe) return unsafe;
  const { root, resolve } = toolSchema(spec.inputSchema);
  const check = (source: unknown, value: unknown, key: string, depth: number): string | null => {
    if (depth > 16) return "Inputs are nested too deeply.";
    const node = resolve(source);
    const variants = variantsOf(node);
    if (variants) {
      const problems = fitting(variants, value, resolve).map((variant) =>
        check(variant, value, key, depth + 1),
      );
      if (!problems.includes(null)) return problems[0] ?? null;
    }
    if (node.const !== undefined && node.const !== value)
      return key + " must be one of the available values.";
    if (Array.isArray(node.enum) && !node.enum.includes(value))
      return key + " must be one of the available values.";
    if (typeof node.type === "string") {
      if (
        node.type === "integer"
          ? !Number.isInteger(value)
          : node.type === "array"
            ? !Array.isArray(value)
            : node.type === "null"
              ? value !== null
              : typeof value !== node.type || value === null || Array.isArray(value)
      )
        return key + " needs a valid " + node.type + ".";
    }
    if (
      typeof value === "number" &&
      ((typeof node.minimum === "number" && value < node.minimum) ||
        (typeof node.maximum === "number" && value > node.maximum))
    )
      return key + " is outside its range.";
    if (
      typeof value === "string" &&
      ((typeof node.minLength === "number" && value.length < node.minLength) ||
        (typeof node.maxLength === "number" && value.length > node.maxLength))
    )
      return key + " has the wrong length.";
    if (Array.isArray(value)) {
      if (
        (typeof node.minItems === "number" && value.length < node.minItems) ||
        (typeof node.maxItems === "number" && value.length > node.maxItems)
      )
        return key + " has the wrong number of items.";
      for (const item of value) {
        const problem = check(node.items, item, key, depth + 1);
        if (problem) return problem;
      }
    } else if (value !== null && typeof value === "object") {
      const fields = asObject(node.properties);
      if (Array.isArray(node.required))
        for (const name of node.required)
          if (typeof name === "string" && !Object.hasOwn(value, name))
            return toolTitle(name) + " is required.";
      for (const [name, child] of Object.entries(value)) {
        if (node.additionalProperties === false && !variants && !Object.hasOwn(fields, name))
          return "Unexpected field " + name + ".";
        const problem = check(fields[name], child, toolTitle(name), depth + 1);
        if (problem) return problem;
      }
    }
    return null;
  };
  return check(root, args, "Inputs", 0);
}

/** Only whole JSON string values are references. Embedded text and object keys are never expanded. */
export const libraryRef = (id: string) => "fieldwork:asset:" + id;
export const refId = (value: unknown) =>
  typeof value === "string" && value.startsWith(libraryRef(""))
    ? value.slice(libraryRef("").length)
    : null;
export function mapLibraryRefs(args: ToolObject, visit: (id: string) => string): ToolObject {
  const map = (value: unknown): unknown => {
    const id = refId(value);
    if (id !== null) return visit(id);
    if (Array.isArray(value)) return value.map(map);
    if (value !== null && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, map(item)]));
    return value;
  };
  return asObject(map(args));
}
export const libraryIds = (args: ToolObject) => {
  const ids = new Set<string>();
  mapLibraryRefs(args, (id) => {
    ids.add(id);
    return id;
  });
  return [...ids];
};
