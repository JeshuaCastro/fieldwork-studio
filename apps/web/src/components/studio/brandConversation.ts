import type { StudioBrandProfile } from "@t3tools/contracts";
export function nameFromMessage(message: string) {
  const address = /(?:https?:\/\/)?(?:www\.)?([\p{L}\d-]+)\.(?:[a-z]{2,}\.)?[a-z]{2,}\b/iu.exec(
    message,
  );
  const fromSite = address?.[1]?.replaceAll("-", " ");
  if (fromSite) return fromSite.charAt(0).toUpperCase() + fromSite.slice(1);
  return (
    message
      .split(/[\n,•|]|\s+[—–]|\s+(?:is|makes?|sells?|creates?|offers?)\s+/iu)[0]
      ?.replace(/^(?:we are|we're|our company is|my company is|our brand is|my brand is)\s+/iu, "")
      .trim()
      .slice(0, 64) ?? ""
  );
}

export function readBrandReply(text: string) {
  const [heading, ...lines] = text.trim().split("\n");
  const parts = lines
    .join("\n")
    .trim()
    .split(/\n\s*\n/u);
  const name = heading?.replace(/^[#*\s]+|[*\s]+$/gu, "").trim();
  if (!name || name.length > 64 || /[?？!:.]$/u.test(name)) return null;
  const question = /[?？]$/u.test(parts.at(-1) ?? "") ? parts.pop() : undefined;
  const description = parts.join("\n\n").trim();
  return description ? { name, description: description.slice(0, 2000), question } : null;
}

/** Keep links supplied by the creator even if the agent condensed them out of the brief. */
export function withSources(brief: string, answers: ReadonlyArray<string>) {
  const sources = new Set(
    answers.flatMap(
      (a) =>
        a.match(/(?:https?:\/\/|www\.)[^\s]+|@[\w.-]+|\b[\w.-]+\.[a-z]{2,}(?:\/[^\s]*)?/giu) ?? [],
    ),
  );
  const missing = [...sources]
    .map((s) => s.replace(/[,.!?)]*$/u, ""))
    .filter((s) => !brief.includes(s));
  return [brief, ...missing].join("\n").slice(0, 2000);
}

export type BrandDraft = { name: string; description: string };

export function companyDraft(
  items: ReadonlyArray<{
    item: {
      type: string;
      text?: string | undefined;
      streaming?: boolean | undefined;
      messageId?: string | undefined;
    };
  }>,
  kickoff?: string,
): BrandDraft | null {
  const answers: string[] = [];
  let summary: ReturnType<typeof readBrandReply> = null;
  for (const { item } of items) {
    if (item.type === "user_message" && (!kickoff || item.messageId !== kickoff)) {
      // Older setup threads appended instructions to the first message.
      const answer = item.text?.split("\n\nHelp me onboard this company in Fieldwork.")[0]?.trim();
      if (answer) {
        answers.push(answer);
        summary = null;
      }
    } else if (
      answers.length &&
      item.type === "assistant_message" &&
      !item.streaming &&
      item.text
    ) {
      summary = readBrandReply(item.text);
    }
  }
  if (!answers.length) return null;
  return {
    name: summary?.name ?? nameFromMessage(answers[0] ?? ""),
    description: withSources(summary?.description ?? answers.join("\n"), answers),
  };
}

/** A later agent pass can change untouched fields, but never overwrite a manual correction. */
export function mergeReview(
  previous: StudioBrandProfile,
  edited: StudioBrandProfile,
  next: StudioBrandProfile,
): StudioBrandProfile {
  const merged = { ...next };
  for (const key of [
    "description",
    "audience",
    "voice",
    "guardrails",
    "typography",
    "visualStyle",
  ] as const) {
    if (edited[key] !== previous[key] && edited[key] !== undefined) merged[key] = edited[key];
  }
  // Treat the first swatch and its supporting colors as one user choice, including clearing it.
  if (edited.accent !== previous.accent || edited.supportingColors !== previous.supportingColors) {
    if (edited.accent) merged.accent = edited.accent;
    else delete merged.accent;
    if (edited.supportingColors) merged.supportingColors = edited.supportingColors;
    else delete merged.supportingColors;
  }
  if (edited.goal !== previous.goal) merged.goal = edited.goal;
  if (edited.start !== previous.start) merged.start = edited.start;
  if (edited.firstProject !== previous.firstProject) {
    if (edited.firstProject) merged.firstProject = edited.firstProject;
    else delete merged.firstProject;
  }
  return merged;
}
