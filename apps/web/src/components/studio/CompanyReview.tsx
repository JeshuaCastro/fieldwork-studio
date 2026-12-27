import { KitColors } from "./BrandKit";
import { Activity } from "./StudioLoading";
import styles from "./studio.module.css";
import { CompanyReference } from "./CompanyReference";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { StudioCompanyProposal, StudioClient, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowRightIcon, ImagePlusIcon, XIcon, PencilIcon, CheckIcon } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useThreadVisibleTurnItems, useThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { companyDraft, mergeReview, withSources } from "./brandConversation";
import { useCompanyThread } from "./companyThread";
import { suggestDefaults, useCompanyGoals } from "./company";
import { Choice } from "./Choice";
import { companyCover, saveCover, type Projects } from "./companyCover";

async function readCover(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 16000000)
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(880, bitmap.width);
    canvas.height = Math.min(440, bitmap.height);
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const w = bitmap.width * scale,
      h = bitmap.height * scale;
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    return canvas.toDataURL("image/webp", 0.77);
  } finally {
    bitmap.close();
  }
}

const field =
  "min-w-0 w-full resize-none field-sizing-content rounded-md border bg-background px-2 py-1.5 text-sm text-foreground focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring";

function Brief({
  projects,
  initial,
  company,
  setupThreadId,
  close,
  finish,
  startEditing = false,
  stale,
  earlier,
  refresh,
}: {
  projects: Projects;
  initial: StudioCompanyProposal;
  company?: StudioClient;
  setupThreadId?: ThreadId;
  close: () => void;
  finish?: (name: string) => void;
  startEditing?: boolean;
  stale?: boolean;
  earlier?: boolean;
  refresh?: () => void;
}) {
  const gt = useGT();
  const [name, setName] = useState(initial.name);
  const [profile, set] = useState(initial.profile);
  const [previous, updatePrevious] = useState(initial);
  const [acknowledged, acknowledge] = useState(false);
  if (setupThreadId && previous !== initial) {
    updatePrevious(initial);
    acknowledge(false);
    if (name === previous.name) setName(initial.name);
    set(mergeReview(previous.profile, profile, initial.profile));
  }
  const [cover, setCover] = useState(() => (company ? companyCover(projects, company.id) : null));
  const [reading, read] = useState(false);
  const [edit, toggle] = useState(startEditing);
  const { opening, guard, run, chooseCompany } = projects;
  const duplicate = projects.companies.some(
    (c) => c.id !== company?.id && c.name.toLowerCase() === name.trim().toLowerCase(),
  );
  const idea = profile.firstProject;
  const disabled =
    reading || opening || duplicate || !name.trim() || !!stale || (!!earlier && !acknowledged);
  const save = async () => {
    if (disabled) return;
    const saved = await guard(() =>
      run({
        type: "client.save",
        ...(company ? { clientId: company.id } : {}),
        ...(setupThreadId ? { setupThreadId } : {}),
        name: name.trim(),
        timezone: company?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        currency: company?.currency ?? "USD",
        profile: {
          ...profile,
          description: profile.description.trim(),
        },
      }),
    );
    if (!saved?.id) return;
    try {
      saveCover(projects, saved.id, cover);
    } catch {
      toastManager.add({
        type: "error",
        title: gt`The company was saved, but the cover could not be stored on this device.`,
      });
    }
    chooseCompany(saved.id);
    close();
    finish?.(name.trim());
  };
  const labels = {
    description: gt`Brand brief`,
    audience: gt`Audience`,
    voice: gt`Voice`,
    typography: gt`Typography`,
    visualStyle: gt`Visual direction`,
    guardrails: gt`What to avoid`,
  };
  const modes = [
    { id: "video", name: gt`Video` },
    { id: "image", name: gt`Image` },
    { id: "agent", name: gt`Agent` },
  ] as const;
  const goals = useCompanyGoals();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-12 shrink-0 items-center gap-2 px-5 pt-2">
        {company ? (
          <DialogTitle>{gt`Company settings`}</DialogTitle>
        ) : (
          <h2 className="text-sm font-medium">{gt`Review company`}</h2>
        )}
        <Button
          size="sm"
          className={company ? "ms-auto me-8" : "ms-auto"}
          variant="ghost-muted"
          onClick={() => toggle(!edit)}
          disabled={opening || (edit && !name.trim())}
        >
          {edit ? (
            <>
              <CheckIcon />
              {gt`Done`}
            </>
          ) : (
            <>
              <PencilIcon />
              {gt`Edit`}
            </>
          )}
        </Button>
        {!company ? (
          <Button
            variant="ghost-muted"
            size="sm"
            aria-label={gt`Close review`}
            disabled={opening}
            onClick={close}
          >
            <XIcon />
          </Button>
        ) : null}
      </div>
      <div
        inert={opening}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pt-4 pb-5 text-sm"
      >
        <div className="space-y-2 rounded-2xl border bg-card p-4 shadow-xs">
          <div className="flex items-center gap-2.5">
            {edit ? (
              <input
                className={field}
                maxLength={64}
                aria-label={gt`Company or brand name`}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            ) : (
              <h3 className="break-words text-2xl font-semibold tracking-tight">{name}</h3>
            )}
          </div>
          <KitColors profile={profile} edit={edit} change={set} />
          {(
            ["description", "audience", "voice", "visualStyle", "typography", "guardrails"] as const
          ).map((key) =>
            edit ? (
              <label key={key} className="grid gap-1 text-xs text-muted-foreground">
                {labels[key]}
                <textarea
                  rows={1}
                  className={field}
                  aria-label={labels[key]}
                  maxLength={key === "description" ? 2000 : 300}
                  value={profile[key] ?? ""}
                  onChange={(e) => set({ ...profile, [key]: e.target.value })}
                />
              </label>
            ) : profile[key] ? (
              <div key={key} className={key === "description" ? "" : "pt-2"}>
                {key !== "description" ? (
                  <div className="mb-0.5 text-xs font-medium text-muted-foreground">
                    {labels[key]}
                  </div>
                ) : null}
                <p className="whitespace-pre-line break-words leading-relaxed">{profile[key]}</p>
              </div>
            ) : null,
          )}
        </div>
        {idea ? (
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer font-medium">
              {gt`Saved brief`} · {idea.title}
            </summary>
            <p className="my-2 whitespace-pre-wrap break-words">{idea.prompt}</p>
            <Button
              variant="ghost-muted"
              size="sm"
              onClick={() => {
                const { firstProject: _, ...rest } = profile;
                set(rest);
              }}
            >{gt`Remove brief`}</Button>
          </details>
        ) : null}
        <div className="grid gap-2">
          {cover ? <CompanyReference src={cover} className="h-36 w-full rounded-xl" /> : null}
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md focus-within:ring-inset focus-within:ring-2 focus-within:ring-ring hover:text-foreground">
              <ImagePlusIcon className="size-4" />
              {cover ? gt`Replace cover` : gt`Add cover`}
              <input
                className="sr-only"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={reading}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  read(true);
                  try {
                    setCover(await readCover(file));
                  } catch {
                    toastManager.add({
                      type: "error",
                      title: gt`Choose a PNG, JPEG or WebP image under 16 MB.`,
                    });
                  } finally {
                    read(false);
                  }
                }}
              />
            </label>
            {cover ? (
              <button
                type="button"
                className="cursor-pointer hover:text-foreground"
                onClick={() => setCover(null)}
              >{gt`Remove`}</button>
            ) : null}
            <span className="ml-auto">{gt`Only on this device`}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t pt-3 text-xs">
          <span className="text-muted-foreground">{gt`Open in`}</span>
          <Choice
            label={gt`Start with`}
            value={profile.start}
            options={modes}
            onChange={(start) => set({ ...profile, start })}
          />
          <span className="text-muted-foreground">{gt`Goal`}</span>
          <Choice
            label={gt`Goal`}
            value={profile.goal}
            options={goals}
            onChange={(goal) => set({ ...profile, goal })}
          />
        </div>
      </div>
      <div className="grid shrink-0 gap-2 border-t p-4">
        {earlier && !stale ? (
          <label className="flex items-start gap-2 text-xs leading-relaxed">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-foreground"
              checked={acknowledged}
              onChange={(e) => acknowledge(e.target.checked)}
            />
            {gt`Use this earlier draft. I’ve checked it against my latest messages.`}
          </label>
        ) : null}
        {stale && refresh ? (
          <Button
            variant="outline"
            onClick={refresh}
            disabled={opening}
          >{gt`Update review and keep my edits`}</Button>
        ) : null}
        {stale || duplicate || projects.error ? (
          <p role="alert" className="text-sm">
            {stale
              ? refresh
                ? gt`New replies are available.`
                : gt`Waiting for the agent…`
              : duplicate
                ? gt`This company already exists.`
                : projects.error}
          </p>
        ) : null}
        <Button variant="send" disabled={disabled} onClick={() => void save()}>
          {company ? gt`Save changes` : gt`Create company`}
          {opening ? <Activity /> : <ArrowRightIcon />}
        </Button>
      </div>
    </div>
  );
}

export function CompanySettings({
  startEditing = false,
  company,
  projects,
  close,
}: {
  company: StudioClient;
  startEditing?: boolean;
  projects: Projects;
  close: () => void;
}) {
  return (
    <Brief
      startEditing={startEditing}
      company={company}
      projects={projects}
      close={close}
      initial={{
        name: company.name,
        profile: company.profile ?? { description: "", start: "video", goal: "reach" },
      }}
    />
  );
}

export function ReviewCompany({ projects, title }: { projects: Projects; title: string }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, opening } = projects;
  const [{ id, kickoff }, store] = useCompanyThread(environmentId);
  const ref = id ? scopeThreadRef(environmentId, id) : null;
  const shell = useThreadShell(ref);
  const items = useThreadVisibleTurnItems(ref);
  const rename = useOrchestrationCommand(threadEnvironment.updateMetadata);
  const [review, show] = useState<{
    host: Element;
    earlier: boolean;
    visible: boolean;
    data: StudioCompanyProposal;
    runId: string | null;
  } | null>(null);
  const runId = shell?.latestRun?.runId ?? null;
  const working = !!shell && isThreadWorking(shell);
  const draft = companyDraft(items, kickoff);
  const close = () => show((current) => (current ? { ...current, visible: false } : null));
  const open = async (button?: HTMLButtonElement) => {
    if (button && review?.visible) return close();
    const host =
      review?.host ??
      button
        ?.closest("[data-chat-column-maximized-away]")
        ?.querySelector("[data-company-review-host]");
    if (!host || !draft || !id) return;
    const result = await projects.guard(() =>
      projects.run({ type: "client.proposal", threadId: id }),
    );
    if (!result) {
      toastManager.add({ type: "error", title: gt`Could not open the company draft.` });
      return;
    }
    const proposed = result.proposal;
    const answers = items.flatMap(({ item }) =>
      item.type === "user_message" && item.messageId !== kickoff ? [item.text] : [],
    );
    const data = proposed
      ? {
          name: proposed.name,
          profile: {
            ...proposed.profile,
            description: withSources(proposed.profile.description, answers),
          },
        }
      : {
          name: draft.name,
          profile: { description: draft.description, ...suggestDefaults(draft.description) },
        };
    show({
      host,
      data,
      runId,
      visible: true,
      earlier: !!proposed && result.proposalRunId !== runId,
    });
  };
  const finish = (name: string) => {
    if (id && title === gt`Company setup`)
      void rename({
        environmentId,
        input: { threadId: id, title: gt`${{ name }} · Company setup` },
      });
    store({ id: null });
    void navigate({ to: "/studio" });
  };
  return (
    <>
      <Button
        size="sm"
        variant={draft && !review?.visible ? "send" : "outline"}
        aria-expanded={!!review?.visible}
        disabled={!draft || opening || (!review?.visible && working)}
        onClick={(e) => void open(e.currentTarget)}
      >
        {opening || working ? <Activity /> : null}
        {gt`Review company`}
      </Button>
      {review && id
        ? createPortal(
            <aside
              aria-label={gt`Company review`}
              data-studio-paper=""
              style={review.visible ? undefined : { display: "none" }}
              className={
                styles.review +
                " absolute inset-y-0 right-0 z-30 flex w-full max-w-[27rem] shrink-0 flex-col border-l bg-background shadow-xl @min-[54rem]/review:static @min-[54rem]/review:w-[42%] @min-[54rem]/review:shadow-none"
              }
            >
              <Brief
                initial={review.data}
                setupThreadId={id}
                projects={projects}
                close={close}
                finish={finish}
                stale={working || runId !== review.runId}
                earlier={review.earlier}
                {...(working ? {} : { refresh: () => void open() })}
              />
            </aside>,
            review.host,
          )
        : null}
    </>
  );
}
