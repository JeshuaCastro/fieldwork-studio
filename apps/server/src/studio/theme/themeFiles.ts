import type { StudioThemeSection } from "@t3tools/contracts";

import { readThemeJson, routeOf, sectionSchema } from "./renderTheme.ts";

const TEXT = /\.(?:liquid|json|css|js|svg)$/u;
export const isThemeText = (path: string) => TEXT.test(path);
const MEDIA: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  woff2: "font/woff2",
  mp4: "video/mp4",
};
const SERVED: Readonly<Record<string, string>> = {
  ...MEDIA,
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml",
};
const extension = (path: string) => path.split(".").at(-1)?.toLowerCase() ?? "";
export const isThemeMedia = (path: string) =>
  path.startsWith("assets/") && extension(path) in MEDIA;
export const typeOf = (path: string) => SERVED[extension(path)] ?? "application/octet-stream";

const EDITABLE = new Set([
  "text",
  "textarea",
  "richtext",
  "inline_richtext",
  "checkbox",
  "url",
  "select",
  "radio",
  "range",
  "number",
  "color",
]);

type Value = string | boolean | number;
interface Entry {
  type: string;
  settings?: Record<string, Value>;
  disabled?: boolean;
  blocks?: Record<string, { type: string; settings?: Record<string, Value> }>;
  block_order?: Array<string>;
}
export interface ThemePage {
  sections: Record<string, Entry>;
  order: Array<string>;
}
const isValue = (value: unknown): value is Value =>
  typeof value === "string" || typeof value === "boolean" || typeof value === "number";
interface Field {
  readonly id?: string;
  readonly type?: string;
  readonly label?: unknown;
  readonly default?: unknown;
  readonly options?: ReadonlyArray<{ readonly value: string; readonly label: unknown }>;
}
const words = (value: unknown, otherwise: string) =>
  typeof value === "string" ? value : otherwise;

/** What the page at this store path is made of, as fields somebody can fill in. */
export const sectionsAt = (
  files: Readonly<Record<string, string>>,
  path: string,
): ReadonlyArray<StudioThemeSection> => {
  const { type, handle } = routeOf(path);
  const at = ["sections/header-group.json", `templates/${type}.json`, "sections/footer-group.json"];
  return at.flatMap((template) => {
    const page = readThemeJson<ThemePage>(files[template]);
    return (page?.order ?? []).flatMap((id): Array<StudioThemeSection> => {
      const entry = page?.sections[id];
      const schema = entry && sectionSchema(files[`sections/${entry.type}.liquid`] ?? "");
      if (!entry || !schema) return [];
      const fieldsOf = (
        list: ReadonlyArray<Field> | undefined,
        values: Record<string, Value> | undefined,
        block?: string,
      ) =>
        (list ?? []).flatMap((field) => {
          if (!field.id || !field.type || !EDITABLE.has(field.type)) return [];
          const value =
            values?.[field.id] ?? field.default ?? (field.type === "checkbox" ? false : "");
          return [
            {
              id: field.id,
              type: field.type,
              label: words(field.label, field.id),
              value: isValue(value) ? value : "",
              ...(field.options
                ? {
                    options: field.options.map((option) => ({
                      value: option.value,
                      label: words(option.label, option.value),
                    })),
                  }
                : {}),
              ...(block === undefined ? {} : { block }),
            },
          ];
        });
      return [
        {
          id,
          template,
          name: words(schema.name, entry.type),
          hidden: entry.disabled === true,
          fields: [
            ...fieldsOf(schema.settings, entry.settings),
            ...(entry.block_order ?? []).flatMap((key) => {
              const block = entry.blocks?.[key];
              if (
                entry.type === "main-product" &&
                block?.type === "decision" &&
                block.settings?.item !== handle
              )
                return [];
              return fieldsOf(
                schema.blocks?.find((item) => item.type === block?.type)?.settings,
                block?.settings,
                key,
              );
            }),
          ],
        },
      ];
    });
  });
};

export type SectionChange =
  | { readonly type: "set"; readonly block?: string; readonly field: string; readonly value: Value }
  | { readonly type: "move"; readonly by: -1 | 1 }
  | { readonly type: "hide"; readonly hidden: boolean };

/** The template with one change to a section, or null when that section is not in it. */
export const changeSection = (text: string | undefined, id: string, change: SectionChange) => {
  const page = readThemeJson<ThemePage>(text);
  const entry = page?.sections[id];
  if (!page || !entry) return null;
  if (change.type === "hide") {
    if (change.hidden) entry.disabled = true;
    else delete entry.disabled;
  } else if (change.type === "move") {
    const from = page.order.indexOf(id);
    const to = from + change.by;
    if (to < 0 || to >= page.order.length) return null;
    page.order.splice(from, 1);
    page.order.splice(to, 0, id);
  } else {
    const holder = change.block === undefined ? entry : entry.blocks?.[change.block];
    if (!holder) return null;
    holder.settings = { ...holder.settings, [change.field]: change.value };
  }
  return `${JSON.stringify(page, null, 2)}\n`;
};
