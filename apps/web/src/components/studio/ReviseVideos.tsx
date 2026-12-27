import type { StudioCommand, StudioRevisionPlan, StudioVersion } from "@t3tools/contracts";
import { fileIdOf, isReplaced } from "@t3tools/shared/studio/clientReview";
import { editableWords, isFlat } from "@t3tools/shared/studio/revise";
import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Choice } from "./Choice";
import { Frame } from "./StudioMedia";
import { useDifferenceText } from "./studioNames";
import type { Session } from "./useStudio";

type Request = Omit<
  Extract<StudioCommand, { type: "version.revise" }>,
  "type" | "campaignId" | "expectedRevision" | "stage" | "acceptChecks"
>;
type Reach = "one" | "market" | "all";

const SIZES = [
  { id: "1080x1920", name: "9:16" },
  { id: "1080x1350", name: "4:5" },
  { id: "1080x1080", name: "1:1" },
  { id: "1920x1080", name: "16:9" },
] as const;

const wordKey = (word: { place: string; text: string }) => word.place + "\n" + word.text;

/** Changes the words in finished videos, or makes them again for another market or shape. */
export function ReviseForm({
  session,
  version,
  done,
}: {
  session: Session;
  version: StudioVersion;
  done: (versionId: string | null) => void;
}) {
  const gt = useGT();
  const describe = useDifferenceText();
  const { campaign: c, run, busy, environmentId } = session;
  const flat = isFlat(version);
  const current = c.versions.filter(
    (item) =>
      item === version ||
      (fileIdOf(item) !== null && !isReplaced(item, c.versions) && isFlat(item) === flat),
  );
  const { market } = version;
  const sameMarket = current.filter((item) => item.market === market);
  const [reach, setReach] = useState<Reach>(market && sameMarket.length > 1 ? "market" : "one");
  const chosen = reach === "all" ? current : reach === "market" ? sameMarket : [version];
  const [changed, setChanged] = useState<Readonly<Record<string, string>>>({});
  const [copy, setCopy] = useState(false);
  const [forMarket, setForMarket] = useState("");
  const [size, setSize] = useState("");
  const [cardId, setCardId] = useState(
    () => c.components.find((item) => item.error === null && item.id !== "captions")?.id ?? "",
  );
  const [cardFields, setCardFields] = useState<Readonly<Record<string, string>>>({});
  const [seconds, setSeconds] = useState("3");
  const [plan, setPlan] = useState<StudioRevisionPlan | null>(null);
  const [checked, setChecked] = useState(false);

  const words = editableWords(chosen, c);
  const card = c.components.find((item) => item.id === cardId);
  const cardText = card?.fields.filter((field) => field.kind === "text") ?? [];
  const covers = Object.values(cardFields).some((text) => text.trim() !== "");
  const [width = 0, height = 0] = size.split("x").map(Number);
  const request: Request = {
    versionIds: chosen.map((item) => item.id),
    words: words.flatMap((word) => {
      const to = changed[wordKey(word)];
      return to === undefined || to === word.text
        ? []
        : [{ place: word.place, from: word.text, to }];
    }),
    replace: !copy,
    ...(copy && size ? { size: { width, height } } : {}),
    ...(copy && forMarket.trim() ? { market: forMarket.trim() } : {}),
    ...(flat && covers && card
      ? {
          ending: {
            componentId: card.id,
            // A field left empty stays empty, rather than showing the template's sample words.
            fields: Object.fromEntries(
              cardText.map((field) => [field.id, cardFields[field.id] ?? ""]),
            ),
            seconds: Number(seconds) || 1,
          },
        }
      : {}),
  };
  const something =
    request.words.length > 0 || request.ending !== undefined || request.size !== undefined;
  // A preview only stands for the exact request it was made from.
  const change = (apply: () => void) => {
    setPlan(null);
    setChecked(false);
    apply();
  };
  const revise = (stage: "draw" | "make") =>
    run({ type: "version.revise", campaignId: c.id, ...request, stage, acceptChecks: checked });

  if (plan) {
    const ready = plan.problems.length === 0 && plan.videos.length > 0;
    const live = plan.videos.filter((video) => video.live).length;
    const differences = new Map(
      plan.videos.flatMap((video) =>
        video.changes.map((item) => {
          const text = describe(item);
          return [text, text] as const;
        }),
      ),
    );
    return (
      <div className="grid gap-3">
        <p className="text-center font-medium">
          {gt`${plan.videos.length} changed, ${plan.kept} untouched`}
        </p>
        {plan.layouts.length > 0 ? (
          <div className="flex flex-wrap justify-center gap-2">
            {plan.layouts.map((layout) => (
              <figure key={layout.key} className="grid justify-items-center gap-1">
                <div
                  className="h-44 overflow-hidden rounded-lg bg-black"
                  style={{ aspectRatio: `${layout.width} / ${layout.height}` }}
                >
                  <Frame
                    environmentId={environmentId}
                    asset={c.assets.find((asset) => asset.id === layout.assetId)}
                  />
                </div>
                <figcaption className="text-xs text-muted-foreground">
                  {layout.name} · {layout.width}×{layout.height}
                </figcaption>
              </figure>
            ))}
          </div>
        ) : null}
        <ul className="grid justify-center gap-1">
          {[...differences.keys()].map((text) => (
            <li key={text} dir="auto">
              {text}
            </li>
          ))}
        </ul>
        {plan.problems.map((problem) => (
          <p key={problem.versionId} role="alert" className="text-destructive-foreground">
            {problem.message}
          </p>
        ))}
        <p className="text-center text-muted-foreground">
          {[
            plan.keptApprovals > 0 ? gt`Client approvals kept: ${plan.keptApprovals}` : null,
            request.replace && plan.videos.some((video) => video.clientApproved)
              ? gt`The changed ones need approval again`
              : null,
            live > 0 ? gt`Posts already live stay as they are` : null,
          ]
            .filter(Boolean)
            .join(". ")}
        </p>
        <Checks plan={plan} checked={checked} setChecked={setChecked} />
        <div className="flex justify-end gap-1">
          <Button variant="ghost" onClick={() => setPlan(null)}>{gt`Back`}</Button>
          <Button
            variant="send"
            disabled={busy || !ready || (plan.checks.length > 0 && !checked)}
            onClick={() =>
              void revise("make").then((result) => {
                if (result) done(result.id);
              })
            }
          >
            {busy ? <Spinner size="sm" aria-hidden /> : null}
            {plan.videos.length === 1 ? gt`Make video` : gt`Make ${plan.videos.length} videos`}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void revise("draw").then((result) => {
          if (result?.plan) setPlan(result.plan);
        });
      }}
    >
      {current.length > 1 ? (
        <ToggleGroup
          aria-label={gt`Which videos`}
          value={[reach]}
          onValueChange={([next]) => {
            if (next === "one" || next === "market" || next === "all") change(() => setReach(next));
          }}
        >
          <ToggleGroupItem value="one">{gt`This video`}</ToggleGroupItem>
          {market && sameMarket.length > 1 && sameMarket.length < current.length ? (
            <ToggleGroupItem value="market">
              {market} · {sameMarket.length}
            </ToggleGroupItem>
          ) : null}
          <ToggleGroupItem value="all">{gt`All ${current.length}`}</ToggleGroupItem>
        </ToggleGroup>
      ) : null}
      {flat ? (
        <div className="grid gap-2">
          <p>
            {gt`The words are part of this file. Ask for the project it was made in, or cover its ending.`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Choice
              label={gt`Ending`}
              value={cardId}
              options={c.components.filter((item) => item.id !== "captions" && !item.error)}
              onChange={(id) =>
                change(() => {
                  setCardId(id);
                  setCardFields({});
                })
              }
            />
            <span className="w-28">
              <Input
                type="number"
                min={0.5}
                step={0.5}
                aria-label={gt`Seconds from the end`}
                value={seconds}
                onChange={(event) => change(() => setSeconds(event.target.value))}
              />
            </span>
            <span className="text-muted-foreground">{gt`seconds from the end`}</span>
          </div>
          {cardText.map((field) => (
            <Input
              key={field.id}
              aria-label={field.label}
              placeholder={field.label}
              value={cardFields[field.id] ?? ""}
              onChange={(event) =>
                change(() => setCardFields({ ...cardFields, [field.id]: event.target.value }))
              }
            />
          ))}
        </div>
      ) : words.length > 0 ? (
        <div className="grid max-h-64 gap-2 overflow-y-auto p-1">
          {words.map((word) => {
            const key = wordKey(word);
            return (
              <label key={key} className="grid gap-1">
                <span className="text-xs text-muted-foreground">
                  {word.place === "captions" ? gt`Caption` : word.shots.join(", ")}
                  {chosen.length > 1 ? ` · ${word.versionIds.length}` : null}
                </span>
                <Input
                  dir="auto"
                  value={changed[key] ?? word.text}
                  onChange={(event) =>
                    change(() => setChanged({ ...changed, [key]: event.target.value }))
                  }
                />
              </label>
            );
          })}
        </div>
      ) : (
        <p className="text-center text-muted-foreground">
          {gt`No words here can be changed. Text inside footage has to be made again.`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label={gt`Originals`}
          value={[copy ? "copy" : "replace"]}
          onValueChange={([value]) => {
            if (value) change(() => setCopy(value === "copy"));
          }}
        >
          <ToggleGroupItem value="replace">{gt`New version`}</ToggleGroupItem>
          <ToggleGroupItem value="copy">{gt`Another market or size`}</ToggleGroupItem>
        </ToggleGroup>
        {copy ? (
          <>
            <span className="w-32">
              <Input
                aria-label={gt`Market`}
                placeholder={gt`Market`}
                value={forMarket}
                onChange={(event) => change(() => setForMarket(event.target.value))}
              />
            </span>
            <Choice
              label={gt`Size`}
              value={size}
              options={[{ id: "", name: gt`Same size` }, ...SIZES]}
              onChange={(next: string) => change(() => setSize(next))}
            />
          </>
        ) : null}
      </div>
      <div className="flex justify-end gap-1">
        <Button variant="ghost" onClick={() => done(null)}>{gt`Cancel`}</Button>
        <Button variant="send" type="submit" disabled={busy || !something}>
          {busy ? <Spinner size="sm" aria-hidden /> : null}
          {gt`Preview`}
        </Button>
      </div>
    </form>
  );
}

/** Places the old words may still be. Someone has to listen or look, because nothing here can. */
function Checks({
  plan,
  checked,
  setChecked,
}: {
  plan: StudioRevisionPlan;
  checked: boolean;
  setChecked: (next: boolean) => void;
}) {
  const gt = useGT();
  if (plan.checks.length === 0) return null;
  const labels: Record<StudioRevisionPlan["checks"][number]["place"], string> = {
    speech: gt`Still spoken`,
    unheard: gt`Listen for it`,
    footage: gt`Still in the footage`,
    screen: gt`Still on screen`,
    captions: gt`Still in the captions`,
    post: gt`Still in the post text`,
    template: gt`This template changed since`,
  };
  return (
    <div className="grid gap-2 rounded-lg bg-muted/50 p-3">
      <ul className="grid gap-1">
        {plan.checks.map((check) => (
          <li key={check.place + check.text} dir="auto">
            <span className="font-medium">{labels[check.place]}</span>
            {": "}
            {check.place === "template" ? check.text : `“${check.text}”`}
            <span className="text-muted-foreground">{" · " + check.names.join(", ")}</span>
          </li>
        ))}
      </ul>
      <label className="flex items-center gap-2">
        <Checkbox checked={checked} onCheckedChange={(on) => setChecked(on)} />
        {gt`I checked these`}
      </label>
    </div>
  );
}
