import { BrandContext } from "./BrandContext";
import { ComposerSurface } from "../chat/ComposerSurface";
import styles from "./studio.module.css";
import type { StudioNode } from "@t3tools/contracts";
import { inputsOf, modelOf, resolveInput } from "@t3tools/shared/studio/graph";
import { LOOK_PARTS, lookOf } from "@t3tools/shared/studio/looks";
import { portsOf } from "@t3tools/shared/studio/models";
import { readIdeas } from "@t3tools/shared/studio/rounds";
import { useGT } from "gt-react";
import {
  AtSignIcon,
  ListPlusIcon,
  LockIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MoveIcon,
  PenLineIcon,
  Undo2Icon,
  MinusIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { cn, randomUUID } from "../../lib/utils";
import { ComposerControl } from "../chat/ComposerControl";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  batchOf,
  by,
  guessOf,
  mixesOf,
  MOST,
  ownSteps,
  problemOf,
  useBatchDraft,
  writeBatchDraft,
  type Making,
} from "./batches";
import { BrandLogo, ProviderMark } from "./BrandLogo";
import { CastCards } from "./CastCards";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { LookRow } from "./LookRow";
import { MediaBox } from "./MediaBox";
import { currentStep, variationsOf } from "./openings";
import { OpeningSwitch, TryVariation } from "./OpeningSwitch";
import type { StudioWrites } from "./openStudio";
import { useConnect } from "./creativeAccounts";
import { ModelCards, modelChoices, SettingTiles } from "./ModelCards";
import { DirectPerformance } from "./SceneDirection";
import { Activity } from "./StudioLoading";
import { useMidjourney } from "./useMidjourney";
import { useWriteGuard, useWriter } from "./useWriter";
import { useWriterModel, WriterModel } from "./WriterModel";
import { chatImageRequest, useStepPrompt, type StepProps } from "./StepControls";

export interface ComposerHandle {
  focus: () => void;
  /** Opens the list of lines and puts the caret in it. */
  write: () => void;
  send: () => void;
}

/** The last request of each step, so coming back to the page does not make it look new. */
const sentBefore = new Map<string, string>();

/** Everything one batch asks for, top to bottom. Sending prices it. It never spends. */
export function BatchComposer({
  ref,
  approval,
  writing,
  write,
  wish,
  granted,
  name,
  sent,
  ugc,
  arrange,
  beside,
  ...props
}: StepProps & {
  /** Asks only for a product, a person and a few words. The rest waits under More options. */
  ugc: boolean;
  /** Opens the set, for placing everything by hand. Null while it is open. */
  arrange: (() => void) | null;
  /** The whole cast is on the page beside this, so it is not offered here too. */
  beside: boolean;
  ref: Ref<ComposerHandle>;
  /** Stands in for the button while a price waits. It covers what was sent, not what is typed. */
  approval: ReactNode;
  /** This variation was just added, so the caret waits in its words. */
  writing: boolean;
  write: (nodeId: string | null) => void;
  /** What another page asked to have written here. */
  wish: StudioWrites | null;
  granted: () => void;
  name: string;
  sent: (round: { id: string; paid: boolean }) => void;
}) {
  const gt = useGT();
  const { session, shot, step } = props;
  const connect = useConnect(session.environmentId);
  const waiting = approval !== null;
  const { campaign: c, edit, busy } = session;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the current company.
  const { client: brand } = c;
  const [draft, change] = useBatchDraft(shot.id, step.id);
  const models = modelChoices({ ...props, draft, change });
  const prompt = useStepPrompt(props);
  const midjourney = useMidjourney();
  const writes = useWriterModel(session.environmentId);
  const writer = useWriter(props, prompt, writes, ugc);
  const [more, showMore] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const [mention, showMentions] = useState(false);
  const [listing, setListing] = useState(false);
  const [asked, setAsked] = useState(false);
  const [learned, learnedFrom] = useState(0);
  const [linesError, reportLines] = useState<{ from: string; text: string } | null>(null);
  const [last, setLast] = useState(() => sentBefore.get(step.id) ?? "");
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const { picks } = models;
  const video = step.kind === "video";
  const kinds = [
    { id: "show", name: gt`Show it working` },
    { id: "closeup", name: gt`Close-up` },
    { id: "unbox", name: gt`Unbox it` },
    { id: "review", name: gt`Honest look` },
    { id: "problem", name: gt`Solve a problem` },
    { id: "routine", name: gt`In a routine` },
    { id: "question", name: gt`Answer a question` },
  ] as const;
  const learnedText = (count: number) =>
    count === 1
      ? gt`Written with what one of your posts showed.`
      : gt`Written with what ${{ count }} of your posts showed.`;
  const lines = readIdeas(draft.lines);
  const says = video ? draft.says : "action";
  const rowsContext = JSON.stringify([writer.context, draft.lines, says]);
  const captureRows = useWriteGuard(rowsContext);
  const linesProblem = linesError?.from === rowsContext ? linesError.text : "";
  const open = listing || draft.lines.trim() !== "";
  const mixes = mixesOf(c.characters, step, draft.also ?? []).length;
  const total = picks.length * Math.max(1, lines.length) * draft.repeat * mixes;
  const node: StudioNode = { ...step, prompt: prompt.text };
  const batch = batchOf(shot, node, picks, draft, name, c.characters);
  const said = prompt.text.trim() !== "" || (lines.length > 0 && says === "action");
  const problems = new Map(
    picks.flatMap((pick) => {
      const problem = said ? problemOf(c, shot, node, pick, batch, today) : null;
      return problem ? [[pick.key, problem] as const] : [];
    }),
  );
  const primary = picks.find((pick) => pick.own)?.model ?? null;
  const ports = portsOf(step.kind, primary);
  const references = primary?.maxReferences ?? 14;
  const offline =
    !models.agent &&
    !c.models.some(
      (m) =>
        m.task === step.kind &&
        c.connections.some((a) => a.id === m.connectionId && a.status === "connected"),
    );
  const blocker =
    picks.length === 0
      ? offline
        ? gt`Your draft is saved. Connect a provider to generate.`
        : gt`Choose a model.`
      : !said
        ? video
          ? ugc && step.references.length === 0
            ? gt`Pick a product or describe the video.`
            : gt`Describe the video.`
          : gt`Describe the image.`
        : total > MOST
          ? gt`A batch holds ${{ most: MOST }}. This is ${{ total }}.`
          : ([...problems.values()][0] ?? null);
  // With nothing written yet, the next step is to have it written. What they do can stand alone.
  const blank = ugc && !said && step.references.length > 0;
  // Words written for one product go on naming it after another one is picked.
  const gone =
    ugc && !writer.writing && !asked
      ? c.characters.find(
          (item) =>
            (prompt.text.includes(item.name) || draft.lines.includes(item.name)) &&
            !step.references.some((x) => x.type === "character" && x.characterId === item.id) &&
            step.references.some(
              (x) =>
                x.type === "character" &&
                c.characters.some(({ id, kind }) => id === x.characterId && kind === item.kind),
            ),
        )
      : undefined;
  const guesses = [
    ...by(
      picks.filter((pick) => pick.model),
      (pick) => pick.model?.connectionId ?? "",
    ),
  ].flatMap(([id, mine]) => {
    const account = c.connections.find((a) => a.id === id);
    const each = mine.map((pick) => guessOf(c, pick));
    if (!account) return [];
    const known = each.every((x) => x !== null);
    return [
      {
        account,
        credits: known
          ? each.reduce((sum, x) => sum + (x?.credits ?? 0), 0) * (total / picks.length)
          : null,
        exact: known && each.every((x) => x?.exact),
      },
    ];
  });

  const paid = picks.some((pick) => pick.model);
  const switchTo = async (kind: Making) => {
    if (kind === step.kind) return;
    await prompt.save();
    const known = currentStep(c, shot, kind);
    const nodeId = known?.id ?? randomUUID();
    if (!known && !(await edit({ type: "node.add", shotId: shot.id, nodeId, kind }))) return;
    let model = known ? modelOf(c.models, known) : null;
    // Without the chat's own images, a picture needs a model before anyone can ask for one.
    if (kind === "image" && !model && !models.agent) {
      const found = c.models
        .filter((m) => m.task === "image" && !m.requiresStartFrame)
        .toSorted((a, b) => b.maxReferences - a.maxReferences)[0];
      if (
        found &&
        (await edit({
          type: "node.model",
          shotId: shot.id,
          nodeId,
          connectionId: found.connectionId,
          modelId: found.id,
          acceptReset: true,
        }))
      )
        model = found;
    }
    // An untouched step starts with the people, products and layout of the one beside it.
    const cast = step.references.filter(
      (ref) =>
        ref.type === "character" || (ref.type === "asset" && ref.assetId === shot.layout?.assetId),
    );
    if (
      cast.length > 0 &&
      (!known || inputsOf(known).length === 0) &&
      portsOf(kind, model).includes("references")
    ) {
      if (draft.also?.length) writeBatchDraft(shot.id, nodeId, { also: draft.also });
      await edit({
        type: "node.input",
        shotId: shot.id,
        nodeId,
        port: "references",
        inputs: cast.slice(0, model?.maxReferences ?? cast.length),
      });
    }
    void session.run({ type: "view", campaignId: c.id, shotId: shot.id, nodeId });
  };
  /** The same request again is allowed, but only on purpose. */
  const request = JSON.stringify([
    prompt.text,
    step.fields,
    step.source,
    step.references,
    step.startFrame,
    step.endFrame,
    draft,
    step.params,
    step.modelId,
  ]);
  const again = request === last;
  const focus = () => requestAnimationFrame(() => input.current?.focus());
  const [sending, setSending] = useState(false);
  const dispatch = async () => {
    if (waiting || blocker !== null || busy || shot.locked) {
      if (!waiting && blocker !== null) focus();
      return;
    }
    if (!(await prompt.save())) return;
    const round = batchOf(shot, node, picks, draft, name, c.characters);
    if (!(await edit(round))) return;
    sentBefore.set(step.id, request);
    setLast(request);
    const free = round.versions.filter((v) => v.model === null);
    if (free.length && session.askForImages)
      await session.askForImages(
        free.map((v) => chatImageRequest(shot.id, v.nodeId)).join("\n\n") +
          "\n\nDo each of these on its own, one after another.",
      );
    sent({ id: round.roundId, paid: free.length < round.versions.length });
  };
  const send = async () => {
    if (sending) return;
    setSending(true);
    try {
      await dispatch();
    } finally {
      setSending(false);
    }
  };
  useImperativeHandle(ref, () => ({
    focus,
    write: () => setListing(true),
    send: () => {
      if (!again) void send();
    },
  }));

  const writeLines = async (replacing?: string, alreadySaved = false) => {
    if (asked || shot.locked) return;
    const currentRows = captureRows();
    const currentPrompt = writer.capture();
    setAsked(true);
    reportLines(null);
    try {
      if (!alreadySaved && !(await prompt.save())) return;
      if (!currentRows() || (!alreadySaved && !currentPrompt())) return;
      const answer = await session.write({
        shotId: shot.id,
        nodeId: step.id,
        idea: replacing && !video ? "" : draft.lines,
        ...(replacing && video ? { replacing } : {}),
        ugc,
        ...(ugc && video ? { variation: says } : {}),
        lines: replacing && video ? lines.length : 4,
        ...writes.input,
      });
      if (!currentRows() || (!alreadySaved && !currentPrompt())) return;
      if ("problem" in answer) reportLines({ from: rowsContext, text: answer.problem });
      else {
        change({ lines: answer.text });
        learnedFrom(answer.learned ?? 0);
      }
    } finally {
      setAsked(false);
    }
  };
  const grant = useEffectEvent((asked: StudioWrites) => {
    granted();
    if (shot.locked) return;
    if (asked === "prompt") return void writer.write();
    setListing(true);
    void writeLines();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The page that asked is gone, and this step may only have appeared after it.
  useEffect(() => {
    if (!wish) return;
    const frame = requestAnimationFrame(() => grant(wish));
    return () => cancelAnimationFrame(frame);
  }, [wish]);

  const attached = inputsOf(step).flatMap(({ port, input: from }) => {
    const found = resolveInput(shot, from, c);
    if (!found.ok) return [];
    const token =
      port === "startFrame"
        ? "Start frame"
        : port === "endFrame"
          ? "End frame"
          : "Reference " + (step.references.indexOf(from) + 1);
    return [{ token, name: c.assets.find((a) => a.id === found.assetId)?.name ?? token }];
  });
  /** Midjourney is no model here, so its pictures come in as takes of this step. */
  const drawInMidjourney = async () => {
    const { aspect } = step.params;
    const words = attached.reduce(
      (text, { token, name }) => text.replaceAll("@" + token, name),
      prompt.text.trim().replace(/\s+/gu, " "),
    );
    await midjourney({
      asks: [
        {
          id: step.id,
          name: step.name,
          prompt: `${words} --ar ${typeof aspect === "string" && /^\d+:\d+$/u.test(aspect) ? aspect : "9:16"} --raw`,
        },
      ],
      take: (pictures) => {
        for (const { file } of pictures)
          void session.upload(file, { shotId: shot.id, nodeId: step.id, as: "take" }, "Midjourney");
      },
    });
  };
  const insert = (token: string) => {
    const caret = input.current?.selectionStart ?? prompt.text.length;
    const end = input.current?.selectionEnd ?? caret;
    const prefix = prompt.text.slice(0, caret).replace(/@$/u, "") + "@" + token + " ";
    prompt.change(prefix + prompt.text.slice(end));
    showMentions(false);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(prefix.length, prefix.length);
    });
  };
  // Someone saved for the brand can be named before they are attached.
  const nearby =
    ports.includes("references") && step.references.length < references
      ? c.characters.filter(
          (item) =>
            !step.references.some((x) => x.type === "character" && x.characterId === item.id),
        )
      : [];
  const tuned = LOOK_PARTS.some((part) => lookOf(step, part));
  const pictured = inputsOf(step).some((item) => item.input.type !== "character");
  const several = (
    <ComposerControl size="xs" disabled={shot.locked} onClick={() => setListing(true)}>
      <ListPlusIcon />
      {video ? gt`Several lines` : gt`Several versions`}
    </ComposerControl>
  );
  const own = ownSteps(c, shot).filter((n) => n.kind === step.kind);
  const variations = variationsOf(c, shot, step);
  const factors = [
    picks.length > 1 ? gt`${{ count: picks.length }} models` : null,
    lines.length > 1
      ? video
        ? gt`${{ count: lines.length }} lines`
        : gt`${{ count: lines.length }} versions`
      : null,
    mixes > 1 ? gt`${{ count: mixes }} casts` : null,
    draft.repeat > 1 ? gt`${{ count: draft.repeat }} takes` : null,
  ].filter(Boolean);
  const vary = variations ? (
    <TryVariation
      {...props}
      steps={variations.steps}
      words={prompt.text}
      save={prompt.save}
      added={(nodeId) => {
        // Models picked beside the step's own live here. Listed lines are versions already.
        writeBatchDraft(shot.id, nodeId, { ...draft, lines: "" });
        write(nodeId);
      }}
    />
  ) : null;
  return (
    <section
      aria-label={video ? gt`Make videos` : gt`Make images`}
      className="flex min-h-0 flex-1 flex-col bg-card/65"
    >
      <div
        inert={waiting}
        className={cn(
          "grid min-h-0 flex-1 auto-rows-max grid-cols-[minmax(0,1fr)] content-start gap-3 overflow-y-auto overscroll-contain p-3",
          waiting && "opacity-50",
        )}
      >
        <div className={cn(styles.modes, "flex items-center justify-between gap-2")}>
          <ToggleGroup
            size="sm"
            aria-label={gt`Make`}
            value={[step.kind]}
            onValueChange={([next]) => {
              if (next === "video" || next === "image") void switchTo(next);
            }}
          >
            <Toggle value="video">{gt`Video`}</Toggle>
            <Toggle value="image">{gt`Image`}</Toggle>
          </ToggleGroup>
          {ugc ? null : vary}
          {own.length > (variations?.steps.length ?? 1) ? (
            <Choice
              size="xs"
              label={gt`Step`}
              value={step.id}
              options={own.map((n) => ({ id: n.id, name: n.name }))}
              onChange={(nodeId) =>
                void session.run({ type: "view", campaignId: c.id, shotId: shot.id, nodeId })
              }
            />
          ) : null}
        </div>
        {!ugc ? (
          <>
            {picks.length ? <ModelCards {...props} models={models} problems={problems} /> : null}
            <MediaBox {...props} ports={ports} limit={references} />
          </>
        ) : arrange ? (
          <div className={cn(beside && "@min-[46rem]/make:hidden")}>
            <CastCards {...props} />
          </div>
        ) : null}
        {variations ? <OpeningSwitch {...props} variations={variations} /> : null}
        <div className={cn(styles.composer, "relative grid rounded-2xl")}>
          {sending ? <ComposerSurface.SendFeedback /> : null}
          <div className="flex items-center justify-between ps-3 pe-1.5 pt-1.5 text-xs font-medium text-muted-foreground">
            {gt`Prompt`}
            {brand.profile && !shot.locked ? (
              <BrandContext
                name={brand.name}
                profile={brand.profile}
                insert={(line) => {
                  void prompt
                    .replace([prompt.text.trimEnd(), line].filter(Boolean).join("\n"))
                    .then((saved) => {
                      if (saved) focus();
                    });
                }}
              />
            ) : null}
          </div>
          <textarea
            ref={input}
            autoFocus={writing}
            onFocus={(event) => {
              if (!writing) return;
              const { length } = event.target.value;
              event.target.setSelectionRange(length, length);
              write(null);
            }}
            className="max-h-60 min-h-24 field-sizing-content w-full resize-none bg-transparent px-3 pt-1 pb-1 text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
            disabled={shot.locked || writer.writing}
            aria-label={gt`Prompt`}
            placeholder={
              ugc
                ? gt`Say what you have in mind, or have it written for you`
                : video
                  ? gt`What happens, where, and how the camera moves`
                  : gt`What the picture shows, and how it is lit and framed`
            }
            value={prompt.text}
            onChange={(event) => {
              prompt.change(event.target.value);
              if (
                attached.length + nearby.length &&
                event.target.value.slice(0, event.target.selectionStart).endsWith("@")
              )
                showMentions(true);
            }}
            onBlur={() => void prompt.save()}
          />
          <div className="flex items-center gap-0.5 border-t border-border/70 p-1.5">
            {attached.length + nearby.length ? (
              <Popover open={mention} onOpenChange={showMentions}>
                <PopoverTrigger
                  render={
                    <ComposerControl
                      size="xs"
                      aria-label={gt`Mention a person, product or picture`}
                      disabled={shot.locked}
                    />
                  }
                >
                  <AtSignIcon />
                </PopoverTrigger>
                <PopoverPopup width="sm" padding="compact" align="start">
                  <div className="grid max-h-64 overflow-auto">
                    {attached.map((item) => (
                      <Button
                        key={item.token}
                        size="sm"
                        variant="ghost"
                        className="justify-start"
                        onClick={() => insert(item.token)}
                      >
                        <span className="truncate">{item.name}</span>
                        <span className="ms-auto text-muted-foreground">@{item.token}</span>
                      </Button>
                    ))}
                    {nearby.map((item) => (
                      <Button
                        key={item.id}
                        size="sm"
                        variant="ghost"
                        className="justify-start"
                        disabled={busy}
                        onClick={async () => {
                          const token = "Reference " + (step.references.length + 1);
                          insert(token);
                          await edit({
                            type: "node.input",
                            shotId: shot.id,
                            nodeId: step.id,
                            port: "references",
                            inputs: [
                              ...step.references,
                              { type: "character", characterId: item.id },
                            ],
                          });
                        }}
                      >
                        <PlusIcon />
                        <span className="truncate">{item.name}</span>
                      </Button>
                    ))}
                  </div>
                </PopoverPopup>
              </Popover>
            ) : null}
            {/* The button at the bottom writes the first one. */}
            {blank && picks.length ? null : (
              <ComposerControl
                size="xs"
                disabled={shot.locked || writer.writing}
                onClick={() => void writer.write()}
              >
                {writer.writing ? <Activity /> : <PenLineIcon />}
                {writer.writing
                  ? gt`Writing`
                  : writer.undo
                    ? gt`Write another`
                    : prompt.text.trim()
                      ? gt`Improve it`
                      : gt`Write it for me`}
              </ComposerControl>
            )}
            {writer.undo ? (
              <IconAction label={gt`Put back what I had`} size="icon-xs" onClick={writer.undo}>
                <Undo2Icon />
              </IconAction>
            ) : null}
            {ugc ? null : <DirectPerformance {...props} />}
            {open || ugc ? null : several}
            {video || !prompt.text.trim() ? null : (
              <IconAction
                label={gt`Draw it in Midjourney`}
                size="icon-xs"
                disabled={shot.locked || busy}
                onClick={() => void drawInMidjourney()}
              >
                <BrandLogo brand="midjourney" />
              </IconAction>
            )}
            <span className="ms-auto flex min-w-0">
              <WriterModel writer={writes} disabled={shot.locked || writer.writing} />
            </span>
          </div>
        </div>
        {gone && !waiting ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            {gt`This still talks about ${{ name: gone.name }}.`}
            <Button
              size="xs"
              variant="outline"
              disabled={shot.locked || (video && lines.length > MOST)}
              onClick={async () => {
                const unchanged = captureRows();
                const rewritePrompt = prompt.text.includes(gone.name);
                if (rewritePrompt && !(await writer.write(writer.style, gone.name))) return;
                if (unchanged() && draft.lines.includes(gone.name))
                  await writeLines(gone.name, rewritePrompt);
              }}
            >
              {gt`Rewrite it`}
            </Button>
          </p>
        ) : null}
        {writer.learned > 0 ? (
          <p className="text-xs text-muted-foreground">{learnedText(writer.learned)}</p>
        ) : null}
        {writer.problem ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            {writer.problem}
          </p>
        ) : null}
        {!ugc || !video ? null : prompt.text.trim() ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="xs"
                  variant="ghost-muted"
                  className="justify-self-start"
                  disabled={shot.locked || writer.writing}
                />
              }
            >
              {kinds.find(({ id }) => id === writer.style)?.name ?? gt`Try another kind`}
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup align="start">
              {kinds.map(({ id, name: label }) => (
                <MenuItem key={id} onClick={() => void writer.write(id)}>
                  {label}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        ) : (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Kind of video`}>
            {kinds.map(({ id, name: label }) => (
              <Button
                key={id}
                size="xs-pill"
                variant={writer.style === id ? "secondary" : "outline"}
                aria-pressed={writer.style === id}
                disabled={shot.locked || writer.writing}
                onClick={() => void writer.write(id)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        {open ? (
          <div className="grid gap-1 rounded-xl border bg-input/20 p-1.5 focus-within:border-foreground/30">
            <div className="flex items-center gap-1">
              {video ? (
                <ToggleGroup
                  aria-label={gt`What each line is`}
                  value={[says]}
                  onValueChange={([next]) => {
                    if (next === "line" || next === "action") change({ says: next });
                  }}
                >
                  <Toggle value="line">{gt`They say`}</Toggle>
                  <Toggle value="action">{gt`They do`}</Toggle>
                </ToggleGroup>
              ) : (
                <span className="px-1.5 text-xs text-muted-foreground">{gt`Versions`}</span>
              )}
              <span className="ms-auto" />
              <IconAction
                label={gt`Back to one version`}
                size="icon-xs"
                onClick={() => {
                  reportLines(null);
                  setListing(false);
                  change({ lines: "" });
                }}
              >
                <XIcon />
              </IconAction>
            </div>
            <textarea
              autoFocus={listing}
              className="max-h-56 min-h-28 field-sizing-content w-full resize-none bg-transparent px-1.5 py-0.5 text-sm leading-6 outline-none placeholder:text-muted-foreground"
              aria-label={gt`Lines, one per version`}
              placeholder={
                says === "line"
                  ? gt`One spoken line per version. Paste a list.`
                  : gt`One change per version. Paste a list.`
              }
              value={draft.lines}
              onChange={(event) => change({ lines: event.target.value })}
              onPaste={(event) => {
                // A pasted list loses its bullets and numbers here, so what is read is what is said.
                const pasted = event.clipboardData.getData("text/plain");
                if (!pasted.includes("\n")) return;
                event.preventDefault();
                const { selectionStart, selectionEnd } = event.currentTarget;
                change({
                  lines:
                    draft.lines.slice(0, selectionStart) +
                    readIdeas(pasted).join("\n") +
                    draft.lines.slice(selectionEnd),
                });
              }}
            />
            <Button
              size="xs"
              variant="ghost-muted"
              className="justify-self-start"
              disabled={asked || writer.writing || shot.locked}
              onClick={() => void writeLines()}
            >
              {asked ? <Activity /> : <PenLineIcon />}
              {asked ? gt`Writing` : gt`Write four for me`}
            </Button>
            {learned > 0 && draft.lines.trim() ? (
              <p className="px-1.5 text-xs text-muted-foreground">{learnedText(learned)}</p>
            ) : null}
            {linesProblem ? (
              <p role="alert" className="px-1.5 text-xs text-destructive-foreground">
                {linesProblem}
              </p>
            ) : null}
          </div>
        ) : null}
        {ugc ? (
          <>
            {picks.length ? (
              <ModelCards {...props} models={models} problems={problems} compare={more} />
            ) : null}
            <SettingTiles models={models} disabled={shot.locked || busy} />
            <Button
              size="sm"
              variant="ghost-muted"
              className="justify-self-start"
              aria-expanded={more}
              onClick={() => showMore(!more)}
            >
              <ChevronRightIcon className={cn("transition-transform", more && "rotate-90")} />
              {gt`More options`}
            </Button>
            {/* What is set stays in view here, in one place, open or closed. */}
            {tuned || more ? <LookRow {...props} /> : null}
            {pictured || more ? (
              <MediaBox {...props} ports={ports} limit={references} castElsewhere />
            ) : null}
            {more ? (
              <div className="flex flex-wrap gap-1">
                <DirectPerformance {...props} />
                {open ? null : several}
                {vary}
                {arrange ? (
                  <ComposerControl size="xs" onClick={arrange}>
                    <MoveIcon />
                    {gt`Arrange it myself`}
                  </ComposerControl>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <>
            <LookRow {...props} />
            <SettingTiles models={models} disabled={shot.locked || busy} />
          </>
        )}
      </div>
      <div className="grid max-h-[55%] shrink-0 gap-2 overflow-y-auto border-t bg-background p-3">
        {approval ?? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground tabular-nums empty:hidden">
              {shot.locked || (blocker && !blank && (picks.length || offline)) || factors.length ? (
                <span className="flex min-w-0 items-center gap-1">
                  {shot.locked ? <LockIcon className="size-3.5 shrink-0" /> : null}
                  <span>
                    {shot.locked
                      ? gt`Locked for a test`
                      : ((blank || (!picks.length && !offline) ? null : blocker) ??
                        factors.join(" × "))}
                  </span>
                </span>
              ) : null}
              {guesses.some((g) => g.credits !== null) ? (
                <span className="flex flex-wrap items-center gap-2">
                  {guesses.map(({ account, credits, exact }) =>
                    credits === null ? (
                      <span key={account.id} className="flex items-center gap-1">
                        <ProviderMark provider={account.provider} className="size-3.5" />
                        {gt`Unpriced`}
                      </span>
                    ) : (
                      <SharedTooltipTrigger
                        key={account.id}
                        label={gt`${{ account: account.label }} credits. Review the provider estimate before generating.`}
                        render={<span className="flex items-center gap-1" />}
                      >
                        <ProviderMark provider={account.provider} className="size-3.5" />
                        {exact ? gt`About ${{ credits }} credits` : gt`From ${{ credits }} credits`}
                      </SharedTooltipTrigger>
                    ),
                  )}
                </span>
              ) : null}
            </div>
            {!picks.length ? (
              offline ? (
                <Button
                  variant="send"
                  size="lg"
                  onClick={async () => {
                    if (await prompt.save()) connect("make");
                  }}
                >{gt`Connect a provider`}</Button>
              ) : (
                <ModelCards {...props} models={models} problems={problems} />
              )
            ) : (
              <div className="flex items-center gap-2">
                {blank ? null : (
                  <div
                    role="group"
                    aria-label={gt`Takes of each`}
                    className="flex h-9 items-center rounded-lg border tabular-nums"
                  >
                    <IconAction
                      label={gt`One take less`}
                      disabled={shot.locked || draft.repeat <= 1}
                      onClick={() => change({ repeat: draft.repeat - 1 })}
                    >
                      <MinusIcon />
                    </IconAction>
                    <span aria-live="polite" className="w-5 text-center text-sm">
                      {draft.repeat}
                    </span>
                    <IconAction
                      label={gt`One take more`}
                      disabled={shot.locked || total + total / draft.repeat > MOST}
                      onClick={() => change({ repeat: draft.repeat + 1 })}
                    >
                      <PlusIcon />
                    </IconAction>
                  </div>
                )}
                <Button
                  size="lg"
                  variant="send"
                  className="min-w-0 flex-1"
                  disabled={
                    shot.locked || busy || sending || writer.writing || (blocker !== null && !blank)
                  }
                  onClick={() => void (blank ? writer.write() : send())}
                >
                  {blank
                    ? writer.writing
                      ? gt`Writing`
                      : gt`Write the prompt`
                    : again
                      ? paid
                        ? gt`Review cost for ${{ count: total }} more`
                        : gt`Make ${{ count: total }} more`
                      : paid
                        ? total === 1
                          ? video
                            ? gt`Review video cost`
                            : gt`Review image cost`
                          : video
                            ? gt`Review cost for ${{ count: total }} videos`
                            : gt`Review cost for ${{ count: total }} images`
                        : total === 1
                          ? gt`Make the image`
                          : gt`Make ${{ count: total }} images`}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
