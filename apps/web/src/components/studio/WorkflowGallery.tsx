import { ArrowLeftIcon, ChevronRightIcon, WorkflowIcon } from "lucide-react";
import { PictureDrop } from "./PictureDrop";
import type { EnvironmentId, StudioWorkflowSummary } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { IconAction } from "./IconAction";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { Choice } from "./Choice";
import type { useNewProject } from "./newProject";
import { useOpenProject } from "./openStudio";
import { Poster } from "./StudioMedia";
import { StudioSearch } from "./StudioSearch";

type Projects = ReturnType<typeof useNewProject>;
const NEW = "";

function SavedCard({
  environmentId,
  workflow,
  brand,
  onClick,
}: {
  environmentId: EnvironmentId;
  workflow: StudioWorkflowSummary;
  brand: string | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl p-2.5 text-start outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={onClick}
    >
      {workflow.posterAssetId ? (
        <span aria-hidden className="block h-14 w-20 shrink-0 overflow-hidden rounded-lg bg-muted">
          <Poster environmentId={environmentId} assetId={workflow.posterAssetId} />
        </span>
      ) : null}
      <span className="grid min-w-0 flex-1 gap-1 text-sm">
        <span className="line-clamp-2 font-medium" dir="auto">
          {workflow.name}
        </span>
        <span className="truncate text-xs text-muted-foreground" dir="auto">
          {[brand, workflow.campaignName].filter(Boolean).join(" · ")}
        </span>
      </span>
      <ChevronRightIcon className="size-4 text-muted-foreground" />
    </button>
  );
}

function SavedStart({
  projects,
  workflow,
}: {
  projects: Projects;
  workflow: StudioWorkflowSummary;
}) {
  const gt = useGT();
  const { environmentId, data, run, opening, error } = projects;
  const open = useOpenProject(environmentId);
  const [campaignId, choose] = useState(NEW);
  const [name, setName] = useState(workflow.name);
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const [pictures, setPictures] = useState<Readonly<Record<string, File>>>({});
  const targets = (data?.campaigns ?? [])
    .filter((c) => c.clientId === workflow.clientId)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const start = async () => {
    const id = await projects.startWith({
      key: workflow.id,
      campaignId: campaignId || undefined,
      brandId: workflow.clientId,
      brandName: "",
      name,
      brief: "",
      files: Object.values(pictures),
      work: async (target, uploaded) => {
        const changed = workflow.inputs.flatMap(({ key, value }) => {
          const file = pictures[key];
          const next = file ? "asset:" + uploaded.get(file) : values[key];
          return next === undefined || next === value ? [] : [{ key, value: next }];
        });
        const used = await run({
          type: "workflow.use",
          campaignId: target,
          workflowId: workflow.id,
          values: changed,
        });
        return used !== null;
      },
    });
    if (id) open(id);
  };
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (!opening) void start();
      }}
    >
      <DialogPanel>
        <div className="grid gap-5 text-sm" inert={opening}>
          {workflow.inputs.map((input) => (
            <div key={input.key} className="grid gap-1.5">
              <span className="font-medium" dir="auto">
                {input.label}
              </span>
              {input.kind === "text" ? (
                <Textarea
                  rows={2}
                  aria-label={input.label}
                  value={values[input.key] ?? input.value}
                  onChange={(event) => setValues({ ...values, [input.key]: event.target.value })}
                />
              ) : (
                <div className="flex items-start gap-3">
                  {input.assetId && !pictures[input.key] ? (
                    <span className="size-16 shrink-0 overflow-hidden rounded-lg bg-muted">
                      <Poster environmentId={environmentId} assetId={input.assetId} />
                    </span>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <PictureDrop
                      label={input.value ? gt`Replace this picture` : gt`Add a picture`}
                      limit={1}
                      files={pictures[input.key] ? [pictures[input.key] as File] : []}
                      change={([file]) => {
                        const { [input.key]: _, ...rest } = pictures;
                        setPictures(file ? { ...rest, [input.key]: file } : rest);
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 border-t pt-4">
            <span className="text-muted-foreground">{gt`Add it to`}</span>
            <span className="flex min-w-0 items-center gap-1">
              {campaignId === NEW ? (
                <Input
                  size="sm"
                  required
                  aria-label={gt`Project name`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              ) : null}
              <Choice
                size="sm"
                label={gt`Project`}
                search={gt`Search projects`}
                value={campaignId}
                options={[
                  { id: NEW, name: gt`New project` },
                  ...targets.map((c) => ({ id: c.id, name: c.name })),
                ]}
                onChange={choose}
              />
            </span>
          </div>
        </div>
      </DialogPanel>
      <DialogFooter>
        <span className="me-auto min-w-0 flex-1 self-center text-xs text-muted-foreground">
          {error || !workflow.ready ? (
            <span role="alert" className="text-destructive-foreground">
              {error || gt`A graphic template this workflow uses is missing or changed.`}
            </span>
          ) : (
            gt`This adds an editable shot. Nothing runs until you approve it.`
          )}
        </span>
        <Button type="submit" variant="send" disabled={opening || !workflow.ready}>
          {opening ? <Spinner size="sm" aria-hidden /> : null}
          {campaignId === NEW ? gt`Create project` : gt`Add to project`}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function WorkflowGallery({ projects }: { projects: Projects }) {
  const gt = useGT();
  const { environmentId, data, brands } = projects;
  const names = new Map(brands.map((b) => [b.id, b.name]));
  const saved = (data?.workflows ?? []).filter((w) => names.has(w.clientId));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [workflow, select] = useState<StudioWorkflowSummary | null>(null);
  const wanted = query.trim().toLowerCase();
  const listed = saved.filter((w) =>
    [w.name, w.campaignName, names.get(w.clientId)].join(" ").toLowerCase().includes(wanted),
  );
  if (!saved.length) return null;
  return (
    <>
      <Button
        size="sm"
        variant="ghost-muted"
        disabled={projects.opening}
        onClick={() => {
          setQuery("");
          select(null);
          setOpen(true);
        }}
      >
        <WorkflowIcon />
        {gt`Workflows`}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!projects.opening) setOpen(next);
        }}
      >
        <DialogPopup data-studio-paper="" className="max-w-xl">
          <DialogHeader>
            <div className="flex min-w-0 items-center gap-2">
              {workflow ? (
                <IconAction
                  label={gt`Back to workflows`}
                  disabled={projects.opening}
                  onClick={() => select(null)}
                >
                  <ArrowLeftIcon />
                </IconAction>
              ) : null}
              <DialogTitle>{workflow?.name ?? gt`Workflows`}</DialogTitle>
            </div>
            {workflow ? (
              <DialogDescription>{gt`Saved from ${{ project: workflow.campaignName }}`}</DialogDescription>
            ) : null}
          </DialogHeader>
          {workflow ? (
            <SavedStart key={workflow.id} projects={projects} workflow={workflow} />
          ) : (
            <DialogPanel>
              {saved.length > 5 || query ? (
                <StudioSearch label={gt`Find a workflow`} value={query} change={setQuery} />
              ) : null}
              <div className="grid gap-1">
                {listed.map((item) => (
                  <SavedCard
                    key={item.id}
                    environmentId={environmentId}
                    workflow={item}
                    brand={names.get(item.clientId)}
                    onClick={() => select(item)}
                  />
                ))}
                {!listed.length ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{gt`No matching workflows.`}</p>
                ) : null}
              </div>
            </DialogPanel>
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}
