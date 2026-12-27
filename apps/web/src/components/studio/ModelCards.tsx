import { modelLabel, displayChoice } from "./creativeLabels";
import type { StudioModel, StudioParamValue } from "@t3tools/contracts";
import { modelOf } from "@t3tools/shared/studio/graph";
import { paramLabel, planModelSwitch } from "@t3tools/shared/studio/models";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  PlusIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { CreativeModelPicker } from "./CreativeModelPicker";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  AGENT,
  AGENT_IMAGES,
  keyOf,
  pickedModels,
  settingsFor,
  type BatchDraft,
  type PickedModel,
} from "./batches";
import { BrandLogo, makerOf } from "./BrandLogo";
import { IconAction } from "./IconAction";

import { SettingsPanel } from "./SettingsPanel";
import { RatioShape, type StepProps } from "./StepControls";

type RowProps = StepProps & {
  draft: BatchDraft;
  change: (patch: Partial<BatchDraft>) => void;
};

/** What a batch is usually set to as a whole, in the order it is read. */
const SHARED = ["aspect", "duration", "resolution", "quality"];

const offers = (model: StudioModel, id: string, value: StudioParamValue) => {
  const spec = model.params.find((p) => p.id === id);
  if (!spec) return false;
  return spec.kind === "number"
    ? typeof value === "number" &&
        value >= (spec.min ?? value) &&
        value <= (spec.max ?? value) &&
        Number.isInteger((value - (spec.min ?? 0)) / (spec.step ?? 1))
    : spec.choices.some((choice) => choice.value === value);
};

/** The settings the models have in common, and what each is set to now. */
const sharedOf = (picks: ReadonlyArray<PickedModel>) =>
  SHARED.flatMap((id) => {
    const set = picks.flatMap(({ model, params }) => {
      const spec = model?.params.find((p) => p.id === id);
      return spec && spec.kind !== "toggle" && model
        ? [{ model, spec, value: params[id] ?? spec.default }]
        : [];
    });
    const [first] = set;
    if (!first) return [];
    const labels = new Map(
      set.map(({ spec, value }) => [displayChoice(paramLabel(spec, value)), value]),
    );
    const options = new Map<string, StudioParamValue>();
    for (const { spec } of set) {
      const { min, max, step = 1 } = spec;
      const values =
        spec.kind === "number"
          ? min === undefined || max === undefined
            ? []
            : Array.from(
                { length: Math.min(60, Math.floor((max - min) / step) + 1) },
                (_, i) => min + i * step,
              )
          : spec.choices.map((choice) => choice.value);
      for (const value of values) options.set(displayChoice(paramLabel(spec, value)), value);
    }
    return [{ id, name: first.spec.label, labels: [...labels.keys()], options, set }];
  });

/** Choosing models for a batch. The first is saved on the step, and the others run beside it. */
export function modelChoices({ session, shot, step, draft, change }: RowProps) {
  const { campaign: c, edit } = session;
  const agent = step.kind === "image" && session.gptImages === true;
  const picks = pickedModels(c, step, draft, agent);
  const at = { shotId: shot.id, nodeId: step.id };
  const own = picks.find((pick) => pick.own);
  const others = draft.others.filter((other) => keyOf(other) !== keyOf(step));
  const setOwn = (model: StudioModel) =>
    edit({
      type: "node.model",
      ...at,
      connectionId: model.connectionId,
      modelId: model.id,
      acceptReset: true,
    });
  const setAgent = () => edit({ type: "node.update", ...at, patch: { useChatImage: true } });
  const api = {
    agent,
    picks,
    /** Puts another model in one place of the batch and leaves the rest of it alone. */
    swap: async (pick: PickedModel, model: StudioModel | null) => {
      if (pick.own && model) return void (await setOwn(model));
      if (pick.own) {
        if (others.length === 0) return void ((await setAgent()) && change({ agent: false }));
        await api.remove(pick);
        return change({ agent: true });
      }
      const kept = others.filter((other) => keyOf(other) !== pick.key);
      const added = model && {
        connectionId: model.connectionId,
        modelId: model.id,
        params: settingsFor(step, model),
      };
      change({
        others: added ? [...kept, added] : kept,
        agent: model ? draft.agent && pick.key !== AGENT : true,
      });
    },
    add: async (model: StudioModel | null) => {
      if (picks.length === 0) return void (await (model ? setOwn(model) : setAgent()));
      // A paid model leads, so the step keeps settings to edit.
      if (model && own?.model === null) {
        if (await setOwn(model)) change({ agent: true });
        return;
      }
      if (!model) return change({ agent: true });
      change({
        others: [
          ...others,
          {
            connectionId: model.connectionId,
            modelId: model.id,
            params: settingsFor(step, model),
          },
        ],
      });
    },
    remove: async (pick: PickedModel) => {
      if (pick.key === AGENT && !pick.own) return change({ agent: false });
      if (!pick.own) return change({ others: others.filter((other) => keyOf(other) !== pick.key) });
      const [next] = others;
      const model = next && modelOf(c.models, next);
      if (next && model) {
        const moved = await edit(
          {
            type: "node.model",
            ...at,
            connectionId: next.connectionId,
            modelId: next.modelId,
            acceptReset: true,
          },
          { type: "node.update", ...at, patch: { params: next.params } },
        );
        if (moved) change({ others: others.slice(1) });
      } else if (agent && (await setAgent())) change({ agent: false });
    },
    /** One value for every model that offers it. The others keep their own. */
    setAll: async (id: string, value: StudioParamValue) => {
      if (own?.model && offers(own.model, id, value))
        if (!(await edit({ type: "node.update", ...at, patch: { params: { [id]: value } } })))
          return;
      const next = others.map((other) => {
        const model = modelOf(c.models, other);
        return model && offers(model, id, value)
          ? { ...other, params: { ...other.params, [id]: value } }
          : other;
      });
      if (next.some((other, index) => other !== others[index])) change({ others: next });
    },
    set: (pick: PickedModel, id: string, value: StudioParamValue) =>
      pick.own
        ? edit({ type: "node.update", ...at, patch: { params: { [id]: value } } })
        : Promise.resolve(
            change({
              others: others.map((other) =>
                keyOf(other) === pick.key
                  ? { ...other, params: { ...other.params, [id]: value } }
                  : other,
              ),
            }),
          ),
  };
  return api;
}

type Models = ReturnType<typeof modelChoices>;

function ModelMenu({
  models,
  replacing,
  trigger,
  children,
  session,
  step,
}: StepProps & {
  models: Models;
  replacing: PickedModel | null;
  trigger: ReactElement;
  children: ReactNode;
}) {
  return (
    <CreativeModelPicker
      environmentId={session.environmentId}
      accounts={session.campaign.connections}
      models={session.campaign.models.filter((m) => m.task === step.kind)}
      agent={models.agent}
      current={replacing?.key}
      disabled={models.picks.map((p) => p.key)}
      conflicts={(model) =>
        (replacing?.own || !models.picks.length) && planModelSwitch(step, model).droppedPorts.length
          ? planModelSwitch(step, model).conflicts.map((c) => c.text)
          : []
      }
      trigger={trigger}
      choose={(model) => void (replacing ? models.swap(replacing, model) : models.add(model))}
    >
      {children}
    </CreativeModelPicker>
  );
}

/** One model in the batch: what it is, who is paid, and whatever only it can be told. */
function ModelCard({
  pick,
  problem,
  ...props
}: StepProps & { models: Models; pick: PickedModel; problem: string | null }) {
  const gt = useGT();
  const { models, shot } = props;
  const { model, account, params } = pick;
  const name = model ? modelLabel(model) : AGENT_IMAGES;
  const alone = models.picks.length === 1;
  // Settings with a tile of their own are only repeated here when the models can differ.
  const extra = (model?.params ?? []).filter(
    (spec) => !alone || (!SHARED.includes(spec.id) && spec.kind !== "toggle"),
  );
  const differs = alone
    ? []
    : sharedOf(models.picks).flatMap(({ labels, set }) => {
        const mine = labels.length > 1 && set.find((item) => item.model === model);
        return mine ? [displayChoice(paramLabel(mine.spec, mine.value))] : [];
      });
  return (
    <div className="grid gap-1 rounded-xl border bg-gradient-to-br from-foreground/[0.09] via-foreground/[0.035] to-transparent p-1">
      <div className="flex min-w-0 items-center gap-0.5">
        <ModelMenu
          {...props}
          replacing={pick}
          trigger={
            <button
              type="button"
              disabled={shot.locked}
              aria-label={gt`Model: ${{ name }}`}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg p-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
            />
          }
        >
          <span className="grid size-8 shrink-0 place-content-center rounded-md bg-muted">
            <BrandLogo brand={model ? makerOf(modelLabel(model)) : "openai"} className="size-4.5" />
          </span>
          <span className="grid min-w-0 flex-1">
            <span className="truncate font-medium">{name}</span>
            <span className="truncate text-xs text-muted-foreground tabular-nums">
              {differs.length
                ? differs.join(" · ")
                : (account?.label ?? gt`Codex · No creative credits`)}
            </span>
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
        </ModelMenu>
        {extra.length ? (
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  disabled={shot.locked}
                  aria-label={gt`Settings for ${{ name }}`}
                />
              }
            >
              <Settings2Icon />
            </PopoverTrigger>
            <PopoverPopup padding="none" side="right" align="start" className="before:hidden">
              {model ? (
                <SettingsPanel
                  model={model}
                  params={params}
                  specs={extra}
                  save={(id, next) => void models.set(pick, id, next)}
                />
              ) : null}
            </PopoverPopup>
          </Popover>
        ) : null}
        {alone ? null : (
          <IconAction label={gt`Remove ${{ name }}`} onClick={() => void models.remove(pick)}>
            <XIcon />
          </IconAction>
        )}
      </div>
      {problem ? (
        <p role="alert" className="flex items-start gap-1.5 px-1.5 pb-1 text-xs">
          <CircleAlertIcon className="mt-px size-3.5 shrink-0 text-warning-foreground" />
          {problem}
        </p>
      ) : null}
    </div>
  );
}

export function ModelCards({
  problems,
  compare = true,
  ...props
}: StepProps & { models: Models; problems: ReadonlyMap<string, string>; compare?: boolean }) {
  const gt = useGT();
  const { models, shot } = props;
  return (
    <div className="grid gap-1.5">
      {models.picks.map((pick) => (
        <ModelCard key={pick.key} {...props} pick={pick} problem={problems.get(pick.key) ?? null} />
      ))}
      {compare || models.picks.length === 0 ? (
        <ModelMenu
          {...props}
          replacing={null}
          trigger={
            <Button
              {...(models.picks.length
                ? {
                    size: "sm" as const,
                    variant: "ghost-muted" as const,
                    className: "justify-start",
                  }
                : { variant: "send" as const })}
              disabled={shot.locked}
            />
          }
        >
          {models.picks.length ? <PlusIcon /> : null}
          {models.picks.length ? gt`Compare with another model` : gt`Choose a model`}
        </ModelMenu>
      ) : null}
    </div>
  );
}

const TILE =
  "grid min-w-0 cursor-pointer gap-0.5 rounded-xl border px-3 py-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-60";

/** Length, shape and quality of the whole batch, each one click away. */
export function SettingTiles({ models, disabled }: { models: Models; disabled: boolean }) {
  const gt = useGT();
  const [open, setOpen] = useState<string | null>(null);
  const [one] = models.picks;
  const switches =
    models.picks.length === 1 ? (one?.model?.params ?? []).filter((s) => s.kind === "toggle") : [];
  const shared = sharedOf(models.picks);
  if (shared.length + switches.length === 0) return null;
  return (
    <div
      className={cn(
        "grid gap-2",
        shared.length + switches.length === 3 ? "grid-cols-3" : "grid-cols-2",
      )}
    >
      {shared.map(({ id, name, labels, options, set }) => {
        const [label = ""] = labels;
        const shown = labels.length > 1 ? gt`Mixed` : label;
        return (
          <Popover key={id} open={open === id} onOpenChange={(next) => setOpen(next ? id : null)}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  className={TILE}
                  disabled={disabled}
                  aria-label={`${name}: ${shown}`}
                />
              }
            >
              <span className="truncate text-xs text-muted-foreground">{name}</span>
              <span className="flex items-center gap-1.5 tabular-nums">
                {id === "aspect" && labels.length === 1 ? <RatioShape ratio={label} /> : null}
                <span className="truncate">{shown}</span>
              </span>
            </PopoverTrigger>
            <PopoverPopup padding="compact" side="right" align="start">
              <div className="grid max-h-72 min-w-32 overflow-auto">
                {[...options].map(([text, value]) => {
                  const able = set.filter(({ model }) => offers(model, id, value));
                  return (
                    <Button
                      key={text}
                      size="sm"
                      variant="ghost"
                      className="justify-start"
                      aria-pressed={labels.length === 1 && text === label}
                      onClick={() => {
                        setOpen(null);
                        void models.setAll(id, value);
                      }}
                    >
                      {id === "aspect" ? <RatioShape ratio={text} /> : null}
                      <span className="tabular-nums">{text}</span>
                      {able.length < set.length ? (
                        <span className="font-normal text-muted-foreground">
                          {gt`${{ models: able.map(({ model }) => modelLabel(model)).join(", ") }} only`}
                        </span>
                      ) : null}
                      {labels.includes(text) ? <CheckIcon className="ms-auto" /> : null}
                    </Button>
                  );
                })}
              </div>
            </PopoverPopup>
          </Popover>
        );
      })}
      {one
        ? switches.map((spec) => {
            const on = (one.params[spec.id] ?? spec.default) === true;
            return (
              <button
                key={spec.id}
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={spec.label}
                className={TILE}
                disabled={disabled}
                onClick={() => void models.set(one, spec.id, !on)}
              >
                <span className="truncate text-xs text-muted-foreground">{spec.label}</span>
                <span>{on ? gt`On` : gt`Off`}</span>
              </button>
            );
          })
        : null}
    </div>
  );
}
