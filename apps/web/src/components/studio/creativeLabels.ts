import type { StudioModel } from "@t3tools/contracts";

const names = new Map([
  ["video_edit", "Edit video"],
  ["video_extend", "Extend video"],
  ["generate", "Create"],
  ["t2v", "Text to video"],
  ["i2v", "Image to video"],
  ["v2v", "Video to video"],
  ["omni_reference", "Use references"],
  ["text_to_image", "Text to image"],
]);

/** Catalogs sometimes put the API route or serialized metadata in the display name. */
export function displayChoice(value: string, fallback = ""): string {
  const raw = value.trim();
  if (!raw) return fallback;
  if (/^[[{]/u.test(raw)) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const key of ["display_name", "label", "title", "name"]) {
          const name: unknown = Reflect.get(parsed, key);
          if (typeof name === "string" && !/^\s*[[{]/u.test(name))
            return displayChoice(name, fallback);
        }
      }
    } catch {
      return fallback;
    }
    return fallback;
  }
  const text = raw.replace(/^(?:video|image|audio):/iu, "");
  const label = names.get(text);
  if (label) return label;
  if (!text.includes("_") && !text.includes("/") && !/^[a-z]+-[a-z]+/u.test(text)) return text;
  return (
    text
      .replace(/^hf_/u, "")
      .split(/[_/-]+/u)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ") || fallback
  );
}

export const modelLabel = (m: StudioModel) => displayChoice(m.name, displayChoice(m.id, "Model"));

/** A family is scoped to a connection. Keep each endpoint addressable for saved projects. */
export function modelFamilies(models: readonly StudioModel[]) {
  const families = new Map<string, Map<string, StudioModel>>();
  for (const model of models) {
    const key = JSON.stringify([
      model.connectionId,
      model.task,
      modelLabel(model).replace(/\s+/gu, " ").toLowerCase(),
    ]);
    const family = families.get(key) ?? new Map<string, StudioModel>();
    family.set(model.id, model);
    families.set(key, family);
  }
  return Array.from(families.values(), (family) => Array.from(family.values()));
}

export function versionLabel(model: StudioModel, variants: readonly StudioModel[]) {
  const labels = variants.map((m) => displayChoice(m.id).split(" "));
  let common = 0;
  while (labels[0]?.[common] && labels.every((label) => label[common] === labels[0]?.[common]))
    common++;
  const index = variants.indexOf(model);
  const suffix = labels[index]?.slice(common).join(" ");
  if (suffix && /^\d+(?: \d+)+$/u.test(suffix)) return suffix.replaceAll(" ", ".");
  if (suffix && suffix.length < 32 && !/^[a-z0-9]{12,}$/iu.test(suffix)) return suffix;
  return String(index + 1);
}
