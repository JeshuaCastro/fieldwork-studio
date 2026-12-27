import { modelLabel } from "./creativeLabels";
import type { StudioRound, StudioSeries } from "@t3tools/contracts";
import { readIdeas, settledSteps } from "@t3tools/shared/studio/rounds";
import { useGT } from "gt-react";
import { CalendarSyncIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Choice } from "./Choice";
import type { Session } from "./useStudio";

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
/** 1 January 2023 was a Sunday. */
export const weekdayName = (day: number, weekday: "short" | "long" = "short") =>
  new Date(Date.UTC(2023, 0, 1 + day)).toLocaleDateString(undefined, { weekday, timeZone: "UTC" });

/** The most a month of episodes could spend, for someone deciding whether to allow it. */
export const monthlyMost = (series: Pick<StudioSeries, "autoCredits" | "weekdays">) =>
  // A 31-day month holds five of three weekdays and four of the others.
  (series.autoCredits ?? 0) * (4 * series.weekdays.length + Math.min(3, series.weekdays.length));

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function SeriesEditor({
  session,
  series,
  from,
  close,
}: {
  session: Session;
  series?: StudioSeries;
  from?: { shotId: string; nodeId: string; variable: StudioRound["variable"] };
  close: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const steps = c.draft.shots.flatMap((shot) =>
    settledSteps(c.draft, shot, shot.nodes).flatMap((node) =>
      node.kind === "image" || node.kind === "video"
        ? [{ id: shot.id + "/" + node.id, shot, node, name: `${shot.name} · ${node.name}` }]
        : [],
    ),
  );
  const origin = series ?? from;
  const [stepId, setStep] = useState(
    (origin && steps.find((s) => s.shot.id === origin.shotId && s.node.id === origin.nodeId)?.id) ??
      steps.find((s) => s.node.kind === "video")?.id ??
      steps[0]?.id ??
      "",
  );
  const [name, setName] = useState(series?.name ?? "");
  const [variable, setVariable] = useState<"line" | "action">(
    origin?.variable === "action" ? "action" : "line",
  );
  const [modelId, setModel] = useState(
    series?.model ? series.model.connectionId + "/" + series.model.modelId : "",
  );
  const [ideas, setIdeas] = useState(series?.ideas.join("\n") ?? "");
  const [perEpisode, setPerEpisode] = useState(series?.perEpisode ?? 3);
  const [weekdays, setWeekdays] = useState<readonly number[]>(series?.weekdays ?? [1, 3, 5]);
  const [timeOfDay, setTime] = useState(series?.timeOfDay ?? "09:00");
  const [auto, setAuto] = useState(series ? series.autoCredits !== null : false);
  const step = steps.find((s) => s.id === stepId);
  const connected = new Map(
    c.connections.filter((a) => a.status === "connected").map((a) => [a.id, a.label]),
  );
  const models = c.models.flatMap((model) =>
    model.task === step?.node.kind && connected.has(model.connectionId)
      ? [
          {
            id: model.connectionId + "/" + model.id,
            name: `${modelLabel(model)} · ${connected.get(model.connectionId)}`,
            model,
          },
        ]
      : [],
  );
  const pinned = models.find((m) => m.id === modelId)?.model;
  const priced = c.reviews.findLast(
    (r) =>
      r.snapshot.modelId === pinned?.id &&
      r.snapshot.connectionId === pinned.connectionId &&
      r.quote.type === "estimate",
  )?.quote;
  const each = priced?.type === "estimate" ? priced.credits : (pinned?.fromCredits ?? 0);
  const guess = Math.ceil(each * perEpisode);
  const [limit, setLimit] = useState(series?.autoCredits ? String(series.autoCredits) : "");
  const autoCredits = auto ? Number(limit || guess) : null;
  const list = readIdeas(ideas);
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The brand record owns the time zone.
  const { client: brand } = c;
  const lostModel = modelId !== "" && !pinned;
  const problem = !step
    ? gt`Add an image or video step to the campaign first.`
    : lostModel
      ? gt`That model is not available now. Choose another.`
      : auto && !pinned
        ? gt`Choose the model it may spend credits on.`
        : autoCredits !== null && !(Number.isFinite(autoCredits) && autoCredits > 0)
          ? gt`Set the most one episode may spend.`
          : !/^\d\d:\d\d$/u.test(timeOfDay)
            ? gt`Choose a time.`
            : null;
  const save = async () => {
    if (!step || problem) return;
    const saved = await run({
      type: "series.save",
      campaignId: c.id,
      ...(series ? { seriesId: series.id } : {}),
      name: name.trim(),
      shotId: step.shot.id,
      nodeId: step.node.id,
      variable,
      model: pinned ? { connectionId: pinned.connectionId, modelId: pinned.id } : null,
      ideas: list,
      perEpisode,
      weekdays,
      timeOfDay,
      autoCredits,
      paused: series?.paused ?? false,
    });
    if (saved) close();
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <CalendarSyncIcon className="size-4" />
              {series ? gt`Edit series` : gt`New series`}
            </span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm">
            <Input
              autoFocus
              aria-label={gt`Series name`}
              placeholder={gt`Series name`}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Row label={gt`Copy this step`}>
              <Choice
                size="xs"
                label={gt`Copy this step`}
                value={stepId}
                options={steps}
                onChange={(id) => {
                  setStep(id);
                  setModel("");
                }}
              />
            </Row>
            <Row label={gt`Model`}>
              <Choice
                size="xs"
                label={gt`Model`}
                value={modelId}
                options={[
                  { id: "", name: gt`Same as the step` },
                  ...(lostModel ? [{ id: modelId, name: gt`Model unavailable` }] : []),
                  ...models,
                ]}
                onChange={setModel}
              />
            </Row>
            <Row label={gt`Each idea changes`}>
              <ToggleGroup
                aria-label={gt`Each idea changes`}
                value={[variable]}
                onValueChange={([next]) => {
                  if (next === "line" || next === "action") setVariable(next);
                }}
              >
                <Toggle value="line">{gt`Line`}</Toggle>
                <Toggle value="action">{gt`Action`}</Toggle>
              </ToggleGroup>
            </Row>
            <Textarea
              rows={5}
              aria-label={gt`Ideas, one per line`}
              placeholder={
                variable === "line" ? gt`Lines to use, one per line` : gt`Actions, one per line`
              }
              value={ideas}
              onChange={(event) => setIdeas(event.target.value)}
            />
            <Row label={gt`Versions each time`}>
              <Choice
                size="xs"
                label={gt`Versions each time`}
                value={String(perEpisode)}
                options={["1", "2", "3", "4", "5", "6"].map((id) => ({ id, name: id }))}
                onChange={(id) => setPerEpisode(Number(id))}
              />
            </Row>
            <Row label={gt`Days`}>
              <ToggleGroup
                multiple
                aria-label={gt`Days`}
                value={weekdays.map(String)}
                onValueChange={(next) => setWeekdays(next.map(Number))}
              >
                {WEEKDAYS.map((day) => (
                  <Toggle key={day} value={String(day)} aria-label={weekdayName(day, "long")}>
                    {weekdayName(day)}
                  </Toggle>
                ))}
              </ToggleGroup>
            </Row>
            <Row label={gt`Time in ${{ zone: brand.timezone }}`}>
              <span className="w-32">
                <Input
                  size="sm"
                  type="time"
                  aria-label={gt`Time`}
                  value={timeOfDay}
                  onChange={(event) => setTime(event.target.value)}
                />
              </span>
            </Row>
            <div className="grid gap-2 border-t pt-3">
              <Row label={gt`Generate without asking me`}>
                <Switch
                  aria-label={gt`Generate without asking me`}
                  checked={auto}
                  onCheckedChange={setAuto}
                />
              </Row>
              {auto ? (
                <Row label={gt`Most credits for each episode`}>
                  <span className="w-24">
                    <Input
                      size="sm"
                      type="number"
                      min={1}
                      aria-label={gt`Most credits for each episode`}
                      placeholder={guess ? String(guess) : undefined}
                      value={limit}
                      onChange={(event) => setLimit(event.target.value)}
                    />
                  </span>
                </Row>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {auto
                  ? autoCredits
                    ? gt`Up to ${{ credits: monthlyMost({ autoCredits, weekdays }) }} credits a month. An episode that costs more waits for you.`
                    : gt`An episode that costs more than this waits for you.`
                  : gt`Each episode is written and priced, then waits for you.`}{" "}
                {gt`Fieldwork has to be open. If it was closed, the missed episode is made once when it opens.`}
              </p>
            </div>
            {problem ? <p role="status">{problem}</p> : null}
            {session.error ? (
              <p role="alert" className="text-destructive-foreground">
                {session.error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{gt`Cancel`}</Button>
          <Button
            size="sm"
            variant="glass"
            disabled={busy || !name.trim() || problem !== null}
            onClick={() => void save()}
          >{gt`Save series`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
