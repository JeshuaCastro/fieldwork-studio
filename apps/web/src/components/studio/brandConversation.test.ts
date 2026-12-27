import { it, expect } from "vite-plus/test";
import {
  mergeReview,
  companyDraft,
  nameFromMessage,
  readBrandReply,
  withSources,
} from "./brandConversation";
it("accepts a site, bare domain or a company introduction", () => {
  expect(nameFromMessage("https://www.forma.studio/work")).toBe("Forma");
  expect(nameFromMessage("pelago.co.uk")).toBe("Pelago");
  expect(nameFromMessage("We are North Studio, a tiny photo studio")).toBe("North Studio");
});
it("keeps the question out of the company profile and preserves social handles", () => {
  const parsed = readBrandReply(
    "Forma\n\nPhotos for independent studios.\n\nWhich channels do you use?",
  );
  expect(parsed).toEqual({
    name: "Forma",
    description: "Photos for independent studios.",
    question: "Which channels do you use?",
  });
  expect(withSources(parsed?.description ?? "", ["forma.studio", "Instagram @forma"])).toBe(
    "Photos for independent studios.\nforma.studio\n@forma",
  );
  expect(readBrandReply("Could you share the website?")).toBeNull();
});

const sent = (text: string, messageId = "user") => ({
  item: { type: "user_message", messageId, text },
});
const reply = (text: string, streaming = false) => ({
  item: { type: "assistant_message", text, streaming },
});
it("uses only actual replies in the active chat and leaves the initial request out", () => {
  const thread = [sent("Help me set up my company", "start"), reply("What is your website?")];
  expect(companyDraft(thread, "start")).toBeNull();
  expect(
    companyDraft(
      [
        ...thread,
        sent("forma.studio"),
        reply("**Forma**\n\nProduct photography.\n\nWhat channels do you use?"),
      ],
      "start",
    ),
  ).toEqual({ name: "Forma", description: "Product photography.\nforma.studio" });
});
it("keeps new details even while the brief is being updated", () => {
  expect(
    companyDraft([
      sent("forma.studio"),
      reply("Forma\n\nPhotos."),
      sent("@forma"),
      reply("Forma\n\nStill typing", true),
    ]),
  ).toEqual({ name: "Forma", description: "forma.studio\n@forma" });
});
it("resumes a previous version's chat without including its setup instructions", () => {
  expect(
    companyDraft([
      sent("pelago.co.uk\n\nHelp me onboard this company in Fieldwork. Read the site."),
    ]),
  ).toEqual({ name: "Pelago", description: "pelago.co.uk" });
});

it("reads compact headings and rejects follow-up questions as briefs", () => {
  expect(readBrandReply("## Forma\nProduct photos.\n\nWhat is your handle?")?.description).toBe(
    "Product photos.",
  );
  expect(readBrandReply("Forma\n\nWhat is your handle?")).toBeNull();
  expect(readBrandReply("Great!\n\nWhat is your handle?")).toBeNull();
});

it("keeps a creator’s changes when a new agent draft arrives", () => {
  const first = {
    description: "Training",
    start: "video",
    goal: "hold",
    voice: "Bold",
    accent: "#112233",
    supportingColors: ["#777777"],
    audience: "Athletes",
    firstProject: { title: "Early", prompt: "Track", kind: "video" },
  } as const;
  const { firstProject: _, accent: _primary, supportingColors: _colors, ...rest } = first;
  const changed = { ...rest, voice: "Human", visualStyle: "Daylight", typography: "Inter" };
  expect(mergeReview(first, changed, { ...first, audience: "Runners" })).toEqual({
    ...changed,
    audience: "Runners",
  });
});
