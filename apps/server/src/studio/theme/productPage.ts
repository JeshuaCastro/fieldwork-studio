import type { StudioSite } from "@t3tools/contracts";
import { productPagePlan, videoFigure } from "@t3tools/shared/studio/storefront";
import { readThemeJson, sectionSchema } from "./renderTheme.ts";
import type { ThemePage } from "./themeFiles.ts";

const template = "templates/product.json";
const snippet = "snippets/fieldwork-clips.liquid";
const main = "sections/main-product.liquid";
const start = "{% comment %}fw-start{% endcomment %}";
const end = "{% comment %}fw-end{% endcomment %}";

export function supportsClips(files: Readonly<Record<string, string>>) {
  const page = readThemeJson<ThemePage>(files[template]);
  const clips = files[snippet] ?? "";
  return (
    Array.isArray(page?.order) &&
    page.order.some(
      (key) => page.sections?.[key]?.type === "main-product" && !page.sections[key]?.disabled,
    ) &&
    /\{%-?\s*render\s+["']fieldwork-clips["']/u.test(files[main] ?? "") &&
    clips.includes(start) &&
    clips.indexOf(end) > clips.indexOf(start)
  );
}

/** Generate the same product settings and approved clips for editing, rendering and delivery. */
export function productFiles(
  site: Pick<StudioSite, "pages">,
  files: Readonly<Record<string, string>>,
) {
  const result: Record<string, string> = {};
  const pages = site.pages.flatMap((page) =>
    page.product ? [{ product: page.product, sections: page.sections }] : [],
  );
  const schema = sectionSchema(files[main] ?? "");
  const page = readThemeJson<ThemePage>(files[template]);
  const entry = Object.values(page?.sections ?? {}).find(
    (section) => section?.type === "main-product",
  );
  if (
    entry &&
    schema?.blocks?.some((b) => b.type === "decision") &&
    (!entry.blocks || (typeof entry.blocks === "object" && !Array.isArray(entry.blocks))) &&
    (!entry.block_order || Array.isArray(entry.block_order))
  ) {
    const blocks = entry.blocks ?? {};
    const order = entry.block_order ?? Object.keys(blocks);
    let changed = false;
    let index = Object.keys(blocks).length;
    for (const { product } of pages) {
      if (Object.keys(blocks).length >= 50) break;
      if (
        Object.values(blocks).some(
          (b) => b?.type === "decision" && b.settings?.item === product.handle,
        )
      )
        continue;
      const plan = productPagePlan(product);
      const settings: Record<string, string> = { item: product.handle, question: plan.question };
      if (plan.outcome) settings.outcome = plan.outcome;
      plan.benefits.forEach((text, n) => {
        settings[`benefit_${n + 1}`] = text;
      });
      while (blocks[`decision${index}`]) index++;
      const id = `decision${index++}`;
      blocks[id] = { type: "decision", settings };
      order.push(id);
      entry.blocks = blocks;
      entry.block_order = order;
      changed = true;
    }
    if (changed) result[template] = JSON.stringify(page, null, 2) + "\n";
  }
  if (supportsClips(files)) {
    const clips = files[snippet]!;
    const rows = pages.flatMap(({ product, sections }) => {
      if (!/^[\p{L}\p{N}_-]+$/u.test(product.handle)) return [];
      const seen = new Set<string>();
      const videos = sections
        .flatMap((section) => (section.kind === "videos" ? (section.videos ?? []) : []))
        .flatMap((video) => {
          if (seen.has(video.url)) return [];
          seen.add(video.url);
          return [videoFigure(video, product.title)];
        });
      return videos.length
        ? [`{% if item.handle == '${product.handle}' %}${videos.join("")}{% endif %}`]
        : [];
    });
    result[snippet] =
      clips.slice(0, clips.indexOf(start) + start.length) +
      rows.join("") +
      clips.slice(clips.indexOf(end));
  }
  return result;
}
