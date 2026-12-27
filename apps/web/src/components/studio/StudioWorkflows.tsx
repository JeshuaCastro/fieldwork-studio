import { Activity } from "./StudioLoading";
import type { StudioDecision, StudioWorkflow, StudioShot } from "@t3tools/contracts";
import { formatMoney, formatPercent } from "@t3tools/shared/studio/metrics";
import {
  matchesDecision,
  workflowChanges,
  workflowFields,
  workflowShot,
  workflowSlots,
} from "@t3tools/shared/studio/workflows";
import { useGT } from "gt-react";
import { StudioSearch } from "./StudioSearch";

import { ArchiveIcon, ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { Frame } from "./StudioMedia";
import { StepTrail } from "./StepTrail";
import type { Session } from "./useStudio";
interface ShelfProps {
  session: Session;
  close: () => void;
}
function Poster({ session, assetId }: { session: Session; assetId: string | null | undefined }) {
  if (!assetId) return null;
  return (
    <span className="block h-14 w-14 shrink-0 overflow-hidden rounded-md">
      <Frame
        environmentId={session.environmentId}
        asset={session.campaign.assets.find((asset) => asset.id === assetId)}
        thumbnail
      />
    </span>
  );
}

const trailOf = (shot: StudioShot) =>
  shot.nodes.map(({ id, kind, name, selected }) => ({ id, kind, name, done: selected !== null }));

function SaveWorkflow({
  session,
  shot,
  previous,
  back,
}: {
  session: Session;
  shot: StudioShot;
  previous: StudioWorkflow | undefined;
  back: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const [name, setName] = useState(
    previous?.name ?? (c.draft.shots.length === 1 ? c.draft.name : shot.name),
  );
  const recipe = workflowShot(shot, c.draft.rounds);
  const slots = workflowSlots(recipe, c.components);
  const [labels, setLabels] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      slots.flatMap((slot) => {
        const input = previous?.inputs.find((field) => field.key === slot.key);
        if (previous ? !input : !slot.value.trim()) return [];
        return [[slot.key, input?.label ?? slot.label]];
      }),
    ),
  );
  const inputs = slots
    .filter((slot) => labels[slot.key] !== undefined)
    .map((slot) => ({ key: slot.key, label: labels[slot.key]?.trim() ?? "" }));
  const save = async () => {
    const result = await run({
      type: "workflow.save",
      campaignId: c.id,
      shotId: shot.id,
      name: name.trim(),
      inputs,
      ...(previous ? { previousId: previous.id } : {}),
    });
    if (result) back();
  };
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex items-center gap-2">
        <IconAction label={gt`Workflows`} onClick={back}>
          <ChevronLeftIcon />
        </IconAction>
        <strong className="truncate">{gt`From ${{ shot: shot.name }}`}</strong>
      </div>
      <Input
        required
        aria-label={gt`Workflow name`}
        placeholder={gt`Workflow name`}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      {slots.length ? (
        <details>
          <summary className="cursor-pointer py-2 text-sm font-medium">{gt`Choose what changes each time`}</summary>
          <div className="grid gap-3 py-2">
            {slots.map((slot) => (
              <div key={slot.key} className="grid grid-cols-2 items-center gap-3">
                <label className="flex min-w-0 items-center gap-2">
                  <Checkbox
                    checked={labels[slot.key] !== undefined}
                    onCheckedChange={(on) =>
                      setLabels((current) => {
                        const next = { ...current };
                        if (on) next[slot.key] = slot.label;
                        else delete next[slot.key];
                        return next;
                      })
                    }
                  />
                  <span className="grid min-w-0">
                    <span className="truncate">{slot.label}</span>
                    {slot.type === "reference" ? null : (
                      <span className="truncate text-xs text-muted-foreground" dir="auto">
                        {slot.value || gt`Empty`}
                      </span>
                    )}
                  </span>
                </label>
                {labels[slot.key] !== undefined ? (
                  <Input
                    required
                    aria-label={gt`Name for ${{ label: slot.label }}`}
                    value={labels[slot.key]}
                    onChange={(event) => setLabels({ ...labels, [slot.key]: event.target.value })}
                  />
                ) : null}
              </div>
            ))}
          </div>
        </details>
      ) : null}
      <Button
        variant="send"
        className="justify-self-end"
        type="submit"
        disabled={busy || !name.trim() || inputs.some((input) => !input.label)}
      >
        {previous ? gt`Save v${{ number: previous.number + 1 }}` : gt`Save workflow`}
      </Button>
    </form>
  );
}

function WorkflowDraft({
  session,
  workflow,
  close,
}: {
  session: Session;
  workflow: StudioWorkflow;
  close: () => void;
}) {
  const gt = useGT();
  const { campaign: c, busy, run } = session;
  const [values, setValues] = useState<Record<string, string>>({});
  const fields = workflowFields(workflow, c.components);
  const changes = Object.entries(values).filter(([key, value]) =>
    fields.some((field) => field.key === key && field.value !== value),
  );
  const { invalidated } = workflowChanges(workflow.shot, fields, new Map(changes));
  const missing = Object.entries(workflow.components).find(
    ([id, version]) =>
      !c.components.some((comp) => comp.id === id && !comp.error && comp.version === version),
  );
  const add = async () => {
    const result = await run({
      type: "workflow.use",
      campaignId: c.id,
      workflowId: workflow.id,
      values: changes.map(([key, value]) => ({ key, value })),
    });
    if (result) close();
  };
  return (
    <div className="grid gap-3">
      <StepTrail names steps={trailOf(workflow.shot)} />
      <div className="flex gap-2 overflow-auto">
        {workflow.shot.nodes.map((node) => (
          <div key={node.id} className="grid max-w-28 shrink-0 gap-1 text-xs">
            <Poster
              session={session}
              assetId={
                node.selected?.assetId ??
                (node.source?.type === "asset" ? node.source.assetId : null)
              }
            />
            <span className="truncate">{node.name}</span>
            <span className="text-muted-foreground">
              {invalidated.has(node.id) ? gt`Changed` : node.selected ? gt`Keep take` : gt`No take`}
            </span>
          </div>
        ))}
      </div>
      {fields.map((field) => {
        const value = values[field.key] ?? field.value;
        const setValue = (next: string) => setValues({ ...values, [field.key]: next });
        return (
          <div className="grid gap-1" key={field.key}>
            <span className="text-xs font-medium">{field.label}</span>
            {field.type === "reference" ? (
              <div>
                <Choice
                  label={field.label}
                  value={value}
                  onChange={setValue}
                  options={[
                    ...(!field.value ? [{ id: "", name: gt`Choose a reference` }] : []),
                    ...c.characters.map((ch) => ({ id: "character:" + ch.id, name: ch.name })),
                    ...c.assets
                      .filter(
                        (a) =>
                          a.kind === "image" ||
                          (a.kind === "video" &&
                            workflow.shot.nodes.find((n) => n.id === field.nodeId)?.kind ===
                              "graphic"),
                      )
                      .map((a) => ({ id: "asset:" + a.id, name: a.name })),
                  ]}
                />
              </div>
            ) : (
              <Textarea
                rows={2}
                aria-label={field.label}
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            )}
          </div>
        );
      })}
      {missing ? (
        <p role="alert">{gt`The pinned template is unavailable. Restore it or save a new revision.`}</p>
      ) : null}
      <p className="text-xs text-muted-foreground">{gt`Adds an editable shot to ${{ name: c.draft.name }}. No approvals carry over. No generation or credits used.`}</p>
      <Button
        variant="send"
        className="justify-self-end"
        disabled={busy || !!missing}
        onClick={() => void add()}
      >{gt`Add draft shot`}</Button>
    </div>
  );
}

export function WorkflowShelf({
  session,
  close,
  save = false,
}: ShelfProps & {
  /** Starts at saving the selected shot. */
  save?: boolean;
}) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const all = c.workflows ?? [];
  const selected = c.draft.shots.find((s) => s.id === c.view.shotId) ?? c.draft.shots[0];
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string>();
  const [saving, setSaving] = useState(save);
  const active = all.find((w) => w.id === openId);
  const revisions = all.filter((w) => w.seriesId === active?.seriesId).toReversed();
  const latest = revisions[0];
  const list = [...new Map(all.map((w) => [w.seriesId, w])).values()]
    .filter(
      (w) =>
        w.archived === archived &&
        [w.name, w.campaignName, w.shot.name, ...w.inputs.map((i) => i.label)]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .toReversed();
  const back = () => {
    setSaving(false);
    setOpenId(undefined);
  };
  if (saving && selected)
    return (
      <SaveWorkflow
        key={selected.id}
        session={session}
        shot={selected}
        previous={latest}
        back={save ? close : back}
      />
    );
  if (active && latest)
    return (
      <div className="grid gap-3">
        <div className="flex items-center gap-2">
          <IconAction label={gt`Workflows`} onClick={back}>
            <ChevronLeftIcon />
          </IconAction>
          <strong className="min-w-0 truncate">{active.name}</strong>
          <Choice
            label={gt`Revision`}
            value={active.id}
            options={revisions.map((w) => ({
              id: w.id,
              name: w.id === latest.id ? gt`v${{ number: w.number }} · Latest` : "v" + w.number,
            }))}
            onChange={setOpenId}
          />
          <div className="ms-auto">
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run({
                  type: "workflow.archive",
                  campaignId: c.id,
                  workflowId: latest.id,
                  archived: !latest.archived,
                }).then((result) => {
                  if (result) back();
                })
              }
            >
              {latest.archived ? gt`Restore all` : gt`Archive all revisions`}
            </Button>
          </div>
        </div>
        <div className="text-xs text-muted-foreground">
          {active.campaignName} / {active.shot.name} ·{" "}
          {new Date(active.createdAt).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </div>
        {active.archived ? null : (
          <WorkflowDraft key={active.id} session={session} workflow={active} close={close} />
        )}
        {selected && !latest.archived && latest.id === active.id ? (
          <Button
            variant="outline"
            onClick={() => setSaving(true)}
          >{gt`New revision from ${{ name: selected.name }}`}</Button>
        ) : null}
      </div>
    );
  return (
    <div className="grid gap-3">
      {selected?.origin ? (
        <div className="truncate text-xs text-muted-foreground">{gt`Selected shot from ${{ source: selected.origin.label }}`}</div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-28 flex-1">
          <StudioSearch label={gt`Find a workflow`} value={query} change={setQuery} />
        </div>
        {all.some((w) => w.archived) || archived ? (
          <Button size="sm" variant="ghost" onClick={() => setArchived(!archived)}>
            <ArchiveIcon />
            {archived ? gt`Active` : gt`Archived`}
          </Button>
        ) : null}
        {selected && !archived ? (
          <Button size="sm" variant="outline" onClick={() => setSaving(true)}>
            <PlusIcon />
            {gt`Save selected shot`}
          </Button>
        ) : null}
      </div>
      {!list.length ? (
        <div className="grid justify-items-center gap-3 py-6 text-center text-sm text-muted-foreground">
          {query || archived
            ? gt`No matching workflows.`
            : gt`Save a shot’s steps, references and prompts for the next campaign.`}
        </div>
      ) : null}
      {list.map((w) => (
        <button
          key={w.id}
          type="button"
          onClick={() => setOpenId(w.id)}
          className="flex items-center gap-3 rounded-xl border bg-card p-2 text-start hover:bg-muted"
        >
          <Poster
            session={session}
            assetId={
              w.shot.nodes.find((n) => n.id === w.shot.outputNodeId)?.selected?.assetId ??
              w.shot.nodes.find((n) => n.selected)?.selected?.assetId
            }
          />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">
              {w.name} <span className="font-normal text-muted-foreground">v{w.number}</span>
            </div>
            <div className="truncate text-xs text-muted-foreground">{w.campaignName}</div>
          </div>

          <ChevronRightIcon className="size-4" />
        </button>
      ))}
    </div>
  );
}

export function DecisionShelf({
  session,
  close,
  items,
}: {
  session: Session;
  close: () => void;
  items: readonly StudioDecision[] | undefined;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string>();
  const list = items?.filter((item) => matchesDecision(item, query));
  const decision = items?.find((d) => d.versionId === open);
  if (decision)
    return (
      <div className="grid gap-3">
        <div className="flex items-center gap-2">
          <IconAction label={gt`Decisions`} onClick={() => setOpen(undefined)}>
            <ChevronLeftIcon />
          </IconAction>
          <span className="truncate font-medium">
            {decision.campaign} / {decision.name}
          </span>
        </div>
        {decision.hypothesis ? <p>{decision.hypothesis}</p> : null}
        {decision.references.length ? (
          <p className="text-xs text-muted-foreground">{decision.references.join(" · ")}</p>
        ) : null}
        {[...new Set([...decision.placements, ...decision.changes])].map((line) => (
          <div key={line} className="break-words text-xs text-muted-foreground">
            {line}
          </div>
        ))}
        {decision.findings.map((finding) => (
          <div key={finding.id} className="grid gap-1 border-s-2 border-border ps-3">
            <p className="text-xs text-muted-foreground">
              {finding.simulated ? gt`Sample · ` : null}
              {finding.window.from} – {finding.window.to} · {finding.confidence} · {finding.status}
            </p>
            <p className="font-medium">{finding.headline}</p>
            <p className="text-xs">{finding.detail}</p>
            {finding.rows.length ? (
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">{gt`Evidence at the time`}</summary>
                <div className="mt-2 overflow-auto">
                  <table className="w-full text-end tabular-nums">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="text-start font-medium">{gt`Post`}</th>
                        <th className="font-medium">{gt`Spend`}</th>
                        <th className="font-medium">{gt`Purchases`}</th>
                        <th className="font-medium">{gt`Store orders`}</th>
                        <th className="font-medium">{gt`3s hold`}</th>
                        <th className="font-medium">{gt`Click rate`}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {finding.rows.map((row) => (
                        <tr
                          key={row.releaseId}
                          className={row.versionId === decision.versionId ? "font-medium" : ""}
                        >
                          <td className="py-1 text-start">{row.name}</td>
                          <td>{formatMoney(row.spendCents, finding.currency)}</td>
                          <td>{row.platformPurchases ?? "–"}</td>
                          <td>{row.storeOrders ?? "–"}</td>
                          <td>{row.hold === null ? "–" : formatPercent(row.hold)}</td>
                          <td>{row.outboundCtr === null ? "–" : formatPercent(row.outboundCtr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-1 text-muted-foreground">{gt`Platform purchases and tagged orders can overlap. Missing counts are shown as a dash.`}</p>
              </details>
            ) : null}
          </div>
        ))}
        {!decision.shots.length ? (
          <p className="text-muted-foreground">{gt`The finished file has no verified shot mapping.`}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{gt`Reuse a source shot as an editable draft. The saved version stays intact.`}</p>
        )}
        {decision.shots.map((shot) => (
          <div key={shot.id} className="flex items-center gap-3">
            <Poster session={session} assetId={shot.assetId} />
            <span className="min-w-0 flex-1 truncate">{shot.name}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={session.busy}
              onClick={() =>
                void session
                  .run({
                    type: "library.reuse",
                    campaignId: session.campaign.id,
                    sourceCampaignId: decision.campaignId,
                    versionId: decision.versionId,
                    shotId: shot.id,
                  })
                  .then((result) => {
                    if (result) close();
                  })
              }
            >{gt`Add draft shot`}</Button>
          </div>
        ))}
      </div>
    );
  return (
    <div className="grid gap-3">
      <StudioSearch
        label={gt`Search decisions`}
        placeholder={gt`Search cuts, hypotheses and results`}
        value={query}
        change={setQuery}
      />
      {!list ? (
        session.error ? null : (
          <p role="status" className="flex items-center gap-2">
            <Activity />
            {gt`Loading saved cuts…`}
          </p>
        )
      ) : list.length === 0 ? (
        <div className="grid justify-items-center gap-3 py-6 text-center text-muted-foreground">
          {query
            ? gt`No matching decisions.`
            : gt`Saved cuts and their results will appear here for this brand.`}
        </div>
      ) : null}
      {list?.map((item) => (
        <button
          key={item.versionId}
          type="button"
          className="flex items-center gap-3 rounded-xl border bg-card p-2 text-start hover:bg-muted"
          onClick={() => setOpen(item.versionId)}
        >
          <Poster session={session} assetId={item.posterAssetId} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">
              {item.name === item.campaign ? item.name : [item.name, item.campaign].join(" · ")}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {new Date(item.createdAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}{" "}
              · {item.approved ? gt`Approved` : gt`Saved`}{" "}
              {item.findings[0]?.simulated ? gt`· Sample` : null}
            </div>
            <div className="line-clamp-2 text-xs">
              {item.findings[0]?.headline || item.hypothesis || item.changes[0]}
            </div>
          </div>
          <ChevronRightIcon className="size-4" />
        </button>
      ))}
    </div>
  );
}
