import type { StudioBrandProfile } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, PlusIcon, Settings2Icon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { Menu, MenuTrigger, MenuPopup, MenuSeparator, MenuItem } from "../ui/menu";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Choice } from "./Choice";
import { suggestDefaults, useCompanyGoals } from "./company";
import type { useNewProject } from "./newProject";
import { useOpenProject } from "./openStudio";
import { useStartCompanyThread } from "./companyThread";
import { companyCover } from "./companyCover";
import { CompanySettings } from "./CompanyReview";

type Projects = ReturnType<typeof useNewProject>;
function ProjectForm({ projects, close }: { projects: Projects; close: () => void }) {
  const gt = useGT();
  const { company, opening, environmentId } = projects;
  const open = useOpenProject(environmentId);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const goals = useCompanyGoals();
  const [goal, setGoal] = useState<StudioBrandProfile["goal"]>();
  const [start, setStart] = useState<StudioBrandProfile["start"]>();
  const defaults = suggestDefaults(description);
  const mode = start ?? company?.profile?.start ?? defaults.start;
  const metric = goal ?? company?.profile?.goal ?? defaults.goal;
  const save = async () => {
    if (opening || !name.trim()) return;
    const id = await projects.create({
      name: name.trim(),
      brief: description.trim(),
      goal: metric,
      brandId: company?.id ?? null,
      brandName: "",
      files: [],
      kind: mode === "image" ? "image" : "video",
    });
    if (id) {
      close();
      open(id);
    }
  };
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>{gt`New project`}</DialogTitle>
        <DialogDescription>{gt`Start a draft for ${{ name: company?.name ?? gt`My brand` }}. You can change the brief later.`}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-4 text-sm" inert={opening}>
          <label className="grid gap-1.5 font-medium">
            {gt`Project name`}
            <Input
              maxLength={64}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="grid gap-1.5 font-medium">
            {gt`First shot`}
            <Textarea
              className="min-h-22"
              maxLength={2000}
              placeholder={gt`Describe the first image or clip, or leave it blank.`}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <div className="grid gap-1 border-t pt-2">
            <div className="flex items-center justify-between">
              {gt`First shot type`}
              <Choice
                size="sm"
                label={gt`Start with`}
                value={mode === "agent" ? "video" : mode}
                onChange={setStart}
                options={[
                  { id: "video", name: gt`Video` },
                  { id: "image", name: gt`Image` },
                ]}
              />
            </div>
            <div className="flex items-center justify-between">
              {gt`Measure success by`}
              <Choice
                size="sm"
                label={gt`Goal`}
                value={metric}
                onChange={setGoal}
                options={goals}
              />
            </div>
          </div>
          {projects.error ? (
            <p role="alert" className="text-destructive-foreground">
              {projects.error}
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
          onClick={close}
          disabled={opening}
        >{gt`Cancel`}</Button>
        <Button type="submit" variant="send" disabled={opening || !name.trim()}>
          {gt`Create project`}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CompanySetup({
  projects,
  newProject = false,
}: {
  projects: Projects;
  newProject?: boolean;
}) {
  const gt = useGT();
  const [kind, setKind] = useState<"edit" | "project" | null>(null);
  const { companies, company, chooseCompany, opening } = projects;
  const begin = useStartCompanyThread(projects);
  const cover = company && companyCover(projects, company.id);
  return (
    <div className="flex min-w-0 items-center gap-2">
      {company ? (
        <Menu>
          <MenuTrigger render={<Button size="sm" variant="ghost" disabled={opening} />}>
            {cover ? (
              <img alt="" src={cover} className="size-6 rounded-md object-cover" />
            ) : company.profile?.accent ? (
              <span
                className="size-2.5 rounded-full"
                style={{ background: company.profile.accent }}
              />
            ) : null}
            <span className="max-w-44 truncate">{company.name}</span>
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="start" className="min-w-56">
            {companies.map((c) => (
              <MenuItem key={c.id} onClick={() => chooseCompany(c.id)}>
                <span className="max-w-64 flex-1 truncate">{c.name}</span>
                {company.id === c.id ? <CheckIcon /> : null}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem onClick={() => setKind("edit")}>
              <Settings2Icon />
              {gt`Company settings`}
            </MenuItem>
            <MenuItem onClick={begin}>
              <PlusIcon />
              {gt`New company`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : (
        <Button size="sm" variant="outline" disabled={opening} onClick={begin}>
          <PlusIcon />
          {gt`Set up company`}
        </Button>
      )}
      {newProject && company ? (
        <Button size="sm" variant="outline" disabled={opening} onClick={() => setKind("project")}>
          <PlusIcon />
          {gt`New project`}
        </Button>
      ) : null}
      <Dialog
        open={kind !== null}
        onOpenChange={(next) => {
          if (!next && !opening) setKind(null);
        }}
      >
        <DialogPopup data-studio-paper="" className="max-w-lg">
          {kind === "project" ? (
            <ProjectForm projects={projects} close={() => setKind(null)} />
          ) : kind === "edit" && company ? (
            <CompanySettings projects={projects} company={company} close={() => setKind(null)} />
          ) : null}
        </DialogPopup>
      </Dialog>
    </div>
  );
}
