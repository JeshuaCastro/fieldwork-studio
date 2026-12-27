import type {
  StudioParams,
  StudioParamSpec,
  StudioParamValue,
  StudioTask,
} from "@t3tools/contracts";

/** One input a provider's model or tool takes, whatever format the provider described it in. */
export interface ProviderField {
  readonly id: string;
  readonly kind: "text" | "number" | "integer" | "boolean" | "enum" | "image" | "video" | "other";
  readonly description: string;
  readonly required: boolean;
  readonly multiple: boolean;
  readonly values: ReadonlyArray<string | number>;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly maxItems?: number | undefined;
  readonly defaultValue?: StudioParamValue | undefined;
}

/** Where each part of a run goes in the provider's own arguments. */
export interface ModelBinding {
  readonly prompt: string;
  readonly startFrame: string | null;
  readonly endFrame: string | null;
  readonly references: string | null;
  readonly referencesMultiple: boolean;
  readonly sourceVideo?: string;
  readonly sourceVideoMultiple?: boolean;
  /** Studio setting id to the provider's field. */
  readonly params: Readonly<Record<string, string>>;
}

export interface ReadModel {
  readonly binding: ModelBinding;
  readonly params: ReadonlyArray<StudioParamSpec>;
  readonly startFrame: boolean;
  readonly requiresStartFrame?: boolean;
  readonly sourceVideo?: boolean;
  readonly requiresSourceVideo?: boolean;
  readonly endFrame: boolean;
  readonly maxReferences: number;
}

const words = (id: string) =>
  ` ${(id.split(".").at(-1) ?? id)
    .replace(/([a-z\d])([A-Z])/gu, "$1 $2")
    .replace(/[^A-Za-z\d]+/gu, " ")
    .toLowerCase()} `;

const label = (id: string) => {
  const text = words(id).trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Settings people name the same way everywhere, so an instruction reads alike on every provider. */
const canonical = (id: string): string => {
  const name = words(id);
  if (/ duration | seconds /u.test(name)) return "duration";
  if (/ aspect /u.test(name)) return "aspect";
  if (/ resolution /u.test(name)) return "resolution";
  if (/ (?:generate |with |enable )?(?:audio|sound) /u.test(name)) return "audio";
  if (/ (?:num|number|count|batch) /u.test(name)) return "count";
  return id;
};

const LABELS: Readonly<Record<string, string>> = {
  duration: "Length",
  aspect: "Aspect ratio",
  resolution: "Resolution",
  audio: "Audio",
  count: "Batch size",
};

const isPrompt = (field: ProviderField) =>
  field.kind === "text" &&
  !field.multiple &&
  / prompt /u.test(words(field.id)) &&
  !/ negative /u.test(words(field.id));

/**
 * Reads what one model takes. Fails in words when a required input has no place in a step, because
 * running it anyway would send something the person never saw.
 */
export const readModel = (
  fields: ReadonlyArray<ProviderField>,
  task: StudioTask,
  /** Arguments the caller fills in itself. */
  handled: ReadonlyArray<string> = [],
):
  | { readonly ok: true; readonly model: ReadModel }
  | { readonly ok: false; readonly reason: string } => {
  const prompt = fields.find(isPrompt);
  if (prompt === undefined) return { ok: false, reason: "It takes no prompt." };
  const images = fields.filter((field) => field.kind === "image");
  const end = images.find(
    (field) => !field.multiple && / (?:end|last|tail|final) /u.test(words(field.id)),
  );
  const references = images.find(
    (field) =>
      field !== end && (field.multiple || / (?:ref|reference|references) /u.test(words(field.id))),
  );
  const single = images.find((field) => field !== end && field !== references && !field.multiple);
  const start = task === "video" ? single : undefined;
  const clip = task === "video" ? fields.find((field) => field.kind === "video") : undefined;
  const source = references ?? (task === "image" ? single : undefined);

  const binding: Record<string, string> = {};
  const params: Array<StudioParamSpec> = [];
  for (const field of fields) {
    if (field === prompt || field.multiple || handled.includes(field.id)) continue;
    const id = canonical(field.id);
    if (id in binding) continue;
    const name = LABELS[id] ?? label(field.id);
    if (field.kind === "enum" && field.values.length > 0) {
      const first = field.values[0] ?? "";
      params.push({
        id,
        label: name,
        kind: "choice",
        choices: field.values.map((value) => ({
          value,
          label:
            id === "duration" && /^\d+(?:\.\d+)?$/u.test(String(value))
              ? `${value}s`
              : String(value),
        })),
        default: field.values.find((value) => value === field.defaultValue) ?? first,
      });
    } else if (field.kind === "boolean") {
      params.push({
        id,
        label: name,
        kind: "toggle",
        choices: [],
        default: field.defaultValue === true,
      });
    } else if (
      (field.kind === "number" || field.kind === "integer") &&
      // An optional number with no default has no honest starting value to show.
      (typeof field.defaultValue === "number" || (field.required && field.min !== undefined))
    ) {
      params.push({
        id,
        label: name,
        kind: "number",
        choices: [],
        ...(field.min === undefined ? {} : { min: field.min }),
        ...(field.max === undefined ? {} : { max: field.max }),
        ...(field.kind === "integer" ? { step: 1 } : {}),
        default: typeof field.defaultValue === "number" ? field.defaultValue : (field.min ?? 0),
      });
    } else continue;
    binding[id] = field.id;
  }
  const placed = new Set([
    prompt.id,
    ...handled,
    ...Object.values(binding),
    ...[start, end, source, clip].flatMap((field) => (field === undefined ? [] : [field.id])),
  ]);
  const missing = fields.find((field) => field.required && !placed.has(field.id));
  if (missing !== undefined) {
    return { ok: false, reason: `It needs “${missing.id}”, which a step cannot provide.` };
  }
  return {
    ok: true,
    model: {
      binding: {
        prompt: prompt.id,
        startFrame: start?.id ?? null,
        endFrame: task === "video" ? (end?.id ?? null) : null,
        references: source?.id ?? null,
        referencesMultiple: source?.multiple ?? false,
        ...(clip === undefined ? {} : { sourceVideo: clip.id, sourceVideoMultiple: clip.multiple }),
        params: binding,
      },
      params,
      startFrame: start !== undefined,
      ...(start?.required ? { requiresStartFrame: true } : {}),
      ...(clip === undefined ? {} : { sourceVideo: true }),
      ...(clip?.required ? { requiresSourceVideo: true } : {}),
      endFrame: task === "video" && end !== undefined,
      maxReferences: source === undefined ? 0 : source.multiple ? (source.maxItems ?? 8) : 1,
    },
  };
};

/** The provider's arguments for one run, keyed by its own field ids. */
export const providerArguments = (
  binding: ModelBinding,
  run: {
    readonly prompt: string;
    readonly params: StudioParams;
    readonly source?: string | undefined;
    readonly startFrame?: string | undefined;
    readonly endFrame?: string | undefined;
    readonly references: ReadonlyArray<string>;
  },
): ReadonlyArray<{
  readonly id: string;
  readonly value: StudioParamValue | ReadonlyArray<string>;
}> => [
  { id: binding.prompt, value: run.prompt },
  ...Object.entries(run.params).flatMap(([id, value]) => {
    const field = binding.params[id];
    return field === undefined ? [] : [{ id: field, value }];
  }),
  ...mediaArguments(binding, run),
];

export const mediaArguments = (
  binding: ModelBinding,
  run: {
    readonly source?: string | undefined;
    readonly startFrame?: string | undefined;
    readonly endFrame?: string | undefined;
    readonly references: ReadonlyArray<string>;
  },
): ReadonlyArray<{ readonly id: string; readonly value: string | ReadonlyArray<string> }> => [
  ...(binding.sourceVideo !== undefined && run.source !== undefined
    ? [
        {
          id: binding.sourceVideo,
          value: binding.sourceVideoMultiple ? [run.source] : run.source,
        },
      ]
    : []),
  ...(binding.startFrame !== null && run.startFrame !== undefined
    ? [{ id: binding.startFrame, value: run.startFrame }]
    : []),
  ...(binding.endFrame !== null && run.endFrame !== undefined
    ? [{ id: binding.endFrame, value: run.endFrame }]
    : []),
  ...(binding.references !== null && run.references[0] !== undefined
    ? [
        {
          id: binding.references,
          value: binding.referencesMultiple ? run.references : run.references[0],
        },
      ]
    : []),
];

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const numeric = (value: unknown) => (typeof value === "number" ? value : undefined);
const scalar = (value: unknown): value is string | number =>
  typeof value === "string" || typeof value === "number";

/** The aspect ratios, lengths, settings and media slots one Higgsfield catalog entry states. */
export const fieldsOfCatalogEntry = (value: unknown): ReadonlyArray<ProviderField> => {
  const entry = record(value);
  const fields = new Map<string, ProviderField>();
  const add = (field: Pick<ProviderField, "id" | "kind"> & Partial<ProviderField>) => {
    if (!fields.has(field.id))
      fields.set(field.id, {
        description: "",
        required: false,
        multiple: false,
        values: [],
        ...field,
      });
  };
  add({ id: "prompt", kind: "text", required: true });
  const stated = entry.parameters ?? entry.params;
  const settings = Array.isArray(stated)
    ? stated.map((setting) => {
        const about = record(setting);
        return [text(about.name) || text(about.id) || text(about.key), about] as const;
      })
    : Object.entries(record(stated)).map(([id, about]) => [id, record(about)] as const);
  for (const [id, about] of settings) {
    // Media goes in by role, below.
    if (id === "" || /^medias?$/u.test(id)) continue;
    const values = [about.enum, about.options, about.values, about.allowed_values, about.choices]
      .map(list)
      .find((options) => options.length > 0)
      ?.map((option) => (scalar(option) ? option : record(option).value))
      .filter(scalar);
    const type = text(about.type).toLowerCase();
    add({
      id,
      kind: values?.length
        ? "enum"
        : /^bool/u.test(type)
          ? "boolean"
          : /^int/u.test(type)
            ? "integer"
            : /^(?:number|float)/u.test(type)
              ? "number"
              : type === "string" || type === "text"
                ? "text"
                : "other",
      description: text(about.description),
      required: about.required === true && about.default === undefined,
      multiple: type === "array",
      values: values ?? [],
      min: numeric(about.min) ?? numeric(about.minimum),
      max: numeric(about.max) ?? numeric(about.maximum),
      defaultValue:
        scalar(about.default) || typeof about.default === "boolean" ? about.default : undefined,
    });
  }
  const ratios = list(entry.aspect_ratios).filter(scalar);
  if (ratios.length > 0) add({ id: "aspect_ratio", kind: "enum", values: ratios });
  const lengths = list(entry.durations).filter(scalar);
  const range = record(entry.durations);
  const min = numeric(range.min);
  if (lengths.length > 0) add({ id: "duration", kind: "enum", values: lengths });
  else if (min !== undefined)
    add({
      id: "duration",
      kind: "integer",
      min,
      max: numeric(range.max),
      defaultValue: numeric(range.default) ?? min,
    });
  for (const slot of list(entry.medias).map(record)) {
    const roles = [...list(slot.roles), slot.role].map(text).filter((role) => role !== "");
    for (const role of roles) {
      const frame = /^(?:start|end)_image$/u.test(role);
      const picture = frame || /^(?:image|images|image_references|reference_image)$/u.test(role);
      add({
        id: role,
        kind: picture ? "image" : /^video/u.test(role) ? "video" : "other",
        multiple: !frame,
        maxItems: numeric(slot.max) ?? numeric(slot.max_items) ?? numeric(slot.max_count),
        required: slot.required === true && roles.length === 1,
      });
    }
  }
  return [...fields.values()];
};

/** What a tool answered about a job, found by the names such answers use. */
export interface JobReport {
  readonly jobId: string | null;
  readonly state: "running" | "succeeded" | "failed" | "cancelled" | null;
  readonly urls: ReadonlyArray<string>;
  readonly credits: number | null;
  readonly detail: string | null;
}

const JOB_KEYS = [
  "job_id",
  "jobId",
  "request_id",
  "requestId",
  "generation_id",
  "generationId",
  "task_id",
  "taskId",
  "job_set_id",
  "id",
];
const STATES: ReadonlyArray<readonly [RegExp, NonNullable<JobReport["state"]>]> = [
  [/^(?:succeeded|success|completed?|done|finished|ready)$/iu, "succeeded"],
  [/^(?:failed|failure|error|errored|rejected|nsfw|blocked|ip_detected)$/iu, "failed"],
  [/^(?:cancell?ed|aborted|stopped)$/iu, "cancelled"],
  [
    /^(?:queued|pending|running|processing|in[_ -]?progress|submitted|started|created|waiting)$/iu,
    "running",
  ],
];
const MEDIA_URL = /\.(?:png|jpe?g|webp|gif|mp4|mov|webm|m4v|mp3|wav|m4a|ogg|flac|aac)(?:$|[?#])/iu;

export const readJobReport = (value: unknown): JobReport => {
  const urls = new Set<string>();
  const found: {
    jobId: string | null;
    state: JobReport["state"];
    credits: number | null;
    detail: string | null;
  } = { jobId: null, state: null, credits: null, detail: null };
  const visit = (node: unknown, key: string, depth: number) => {
    if (depth > 8) return;
    if (typeof node === "string") {
      if (
        /^https?:\/\//iu.test(node) &&
        (MEDIA_URL.test(node) || /url|output|result/iu.test(key))
      ) {
        urls.add(node);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const entry of node) visit(entry, key, depth + 1);
      return;
    }
    const fields = record(node);
    for (const id of JOB_KEYS) {
      const candidate = fields[id];
      if (found.jobId === null && scalar(candidate) && String(candidate) !== "")
        found.jobId = String(candidate);
    }
    for (const name of ["status", "state"]) {
      const status = text(fields[name]);
      const match = STATES.find(([pattern]) => pattern.test(status))?.[1];
      if (found.state === null && match !== undefined) found.state = match;
    }
    for (const name of [
      "credits_used",
      "creditsUsed",
      "charged_credits",
      "chargedCredits",
      "cost",
    ]) {
      found.credits ??= numeric(fields[name]) ?? null;
    }
    for (const name of ["error", "message", "detail"]) {
      if (found.detail === null && text(fields[name]) !== "")
        found.detail = text(fields[name]).slice(0, 300);
    }
    for (const [name, child] of Object.entries(fields)) {
      // An answer often echoes its inputs and adds small previews, which also have media addresses.
      if (
        /^(?:input|params|parameters|request|medias|start|end|reference|image_url|min|thumbnail|preview|poster)/iu.test(
          name,
        )
      ) {
        continue;
      }
      visit(child, name, depth + 1);
    }
  };
  visit(value, "", 0);
  return { ...found, urls: [...urls] };
};

/** What a run would cost, when the answer states one price. */
export const readPrice = (value: unknown): number | null => {
  const amounts = new Set<number>();
  const visit = (node: unknown, depth: number) => {
    if (depth > 4) return;
    for (const [key, child] of Object.entries(record(node))) {
      const amount = numeric(child);
      if (
        amount !== undefined &&
        /^(?:(?:total|estimated)_)?(?:credits?|cost)(?:_cost|_credits|_total)?$/u.test(key)
      )
        amounts.add(amount);
      else if (!/balance|remaining|available/iu.test(key)) visit(child, depth + 1);
    }
  };
  visit(value, 0);
  const [only] = amounts;
  return amounts.size === 1 ? (only ?? null) : null;
};

/** The spendable balance in an account answer, when it states exactly one. */
export const readBalance = (value: unknown): number | null => {
  const amounts: Array<number> = [];
  const visit = (node: unknown, depth: number) => {
    if (depth > 4) return;
    for (const [key, child] of Object.entries(record(node))) {
      if (
        /^(?:credits|balance|credit_balance|creditBalance|credits_remaining|available_credits)$/u.test(
          key,
        ) &&
        numeric(child) !== undefined
      ) {
        amounts.push(Number(child));
      } else visit(child, depth + 1);
    }
  };
  visit(value, 0);
  return amounts.length === 1 ? (amounts[0] ?? null) : null;
};

/** Models a listing tool names: any array of entries that each carry an id. */
export const readModelList = (
  value: unknown,
): ReadonlyArray<{
  readonly id: string;
  readonly name: string;
  readonly hint: string;
  readonly entry: unknown;
}> => {
  const queue: Array<unknown> = [value];
  for (let steps = 0; queue.length > 0 && steps < 500; steps += 1) {
    const node = queue.shift();
    if (Array.isArray(node)) {
      const entries = node.map(record).flatMap((entry) => {
        const id = [entry.id, entry.model, entry.slug, entry.model_id].find(
          (candidate) => text(candidate) !== "",
        );
        if (id === undefined) return [];
        return [
          {
            id: text(id),
            name: text(entry.name) || text(entry.title) || text(entry.display_name) || text(id),
            hint: text(entry.description).slice(0, 120),
            entry,
          },
        ];
      });
      if (entries.length > 0 && entries.length === node.length) return entries;
      queue.push(...node);
    } else queue.push(...Object.values(record(node)));
  }
  return [];
};
