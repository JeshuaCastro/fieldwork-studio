import { kitTheme } from "./BrandKit";
import { companyCover } from "./companyCover";
import styles from "./studio.module.css";
import { StudioLoading } from "./StudioLoading";

import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { Button } from "../ui/button";
import { Count } from "../FieldworkDetails";
import { StudioSearch } from "./StudioSearch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Grid2X2Icon, ListIcon, PlugIcon } from "lucide-react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useConnect } from "./creativeAccounts";
import { IconAction } from "./IconAction";
import { accountsNeedingSignIn } from "./needs";
import { Choice } from "./Choice";

import { ScheduleTask } from "./ScheduleTask";
import { CompanySetup } from "./CompanySetup";

import { IdeaBox } from "./IdeaBox";
import { useNewProject } from "./newProject";
import { useOpenProject } from "./openStudio";
import { ProjectCard } from "./ProjectCard";
import { WorkflowGallery } from "./WorkflowGallery";

type PlaceLayout = (body: ReactNode, actions?: ReactNode) => ReactNode;

/** A page of its own beside the sidebar, for whichever computer holds the work. */
export function StudioPlace({
  area,
  title,
  children,
}: {
  area: string;
  title: string;
  children: (environmentId: EnvironmentId, layout: PlaceLayout) => ReactNode;
}) {
  const gt = useGT();
  const primary = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const [chosen, choose] = useState<EnvironmentId | null>(null);
  const environmentId = [chosen, primary, ...connected].find(
    (id) => id !== null && connected.includes(id),
  );
  const options = connected.map((id) => ({
    id,
    name: environments.find((e) => e.environmentId === id)?.label ?? id,
  }));
  const layout: PlaceLayout = (body, actions) => (
    <SidebarInset
      {...workspaceAreaProps(area, 1)}
      data-studio-paper=""
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none @container/studio-place"
    >
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight">{title}</h1>
        {actions}
        {environmentId ? <ConnectionsButton environmentId={environmentId} /> : null}
        {environmentId && options.length > 1 ? (
          <Choice
            size="xs"
            label={gt`Computer`}
            value={environmentId}
            options={options}
            onChange={choose}
          />
        ) : null}
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 scrollbar-gutter-both flex-col overflow-x-clip overflow-y-auto bg-background">
        {body}
      </div>
    </SidebarInset>
  );
  return environmentId
    ? children(environmentId, layout)
    : layout(<StudioStatus today={area === "home"} />);
}

/** Every account, from every studio page. A dot says one of them needs signing in again. */
function ConnectionsButton({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const connect = useConnect(environmentId);
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId, input: {} }),
  );
  const asleep =
    data &&
    (accountsNeedingSignIn(data).length > 0 ||
      data.shops?.some((shop) => shop.statusDetail) ||
      data.channels?.some((profile) => profile.status === "needs_attention"));
  return (
    <span className="relative flex">
      <IconAction
        label={asleep ? gt`Connections, one needs you` : gt`Connections`}
        onClick={() => connect()}
      >
        <PlugIcon />
      </IconAction>
      {asleep ? (
        <span
          aria-hidden
          className="pointer-events-none absolute end-1 top-1 size-1.5 rounded-full bg-warning"
        />
      ) : null}
    </span>
  );
}

export function StudioStatus({
  error,
  retry,
  today,
}: {
  error?: string | null;
  retry?: () => void;
  today?: boolean;
}) {
  const gt = useGT();
  if (!error)
    return (
      <StudioLoading view={today ? "today" : "studio"} label={gt`Connecting to Studio…`}>
        <Button
          size="sm"
          variant="ghost"
          onClick={retry ?? (() => window.location.reload())}
        >{gt`Retry`}</Button>
      </StudioLoading>
    );
  return (
    <div
      role={error ? "alert" : "status"}
      className="m-auto grid justify-items-center gap-3 p-6 text-sm text-muted-foreground"
    >
      {error}
      <Button
        size="sm"
        variant="outline"
        onClick={retry ?? (() => window.location.reload())}
      >{gt`Retry`}</Button>
    </div>
  );
}

function Projects({
  environmentId,
  layout,
}: {
  environmentId: EnvironmentId;
  layout: PlaceLayout;
}) {
  const projects = useNewProject(environmentId);
  if (!projects.data)
    return layout(<StudioStatus error={projects.loadError} retry={projects.refresh} />);
  return layout(
    <CompanyStudio projects={projects} />,
    <div className="flex min-w-0 items-center gap-2">
      <CompanySetup projects={projects} newProject />
      <ScheduleTask projects={projects} />
    </div>,
  );
}

function CompanyStudio({ projects }: { projects: ReturnType<typeof useNewProject> }) {
  const gt = useGT();
  const { environmentId } = projects;
  const open = useOpenProject(environmentId);
  const [compact, setCompact] = useLocalStorage("fieldwork:studio-list", false, Schema.Boolean);
  const [search, setSearch] = useState("");
  const [apps, setApps] = useState(false);
  const [owner, setOwner] = useState(projects.company?.id);
  if (owner !== projects.company?.id) {
    if (owner !== undefined) setApps(false);
    setOwner(projects.company?.id);
    setSearch("");
  }
  const { data } = projects;
  if (!data) return <StudioStatus error={projects.loadError} retry={projects.refresh} />;
  const brands = new Map(data.clients.map((b) => [b.id, b]));
  const wanted = search.trim().toLowerCase();
  const all = data.campaigns.toSorted(
    (a, b) =>
      Number(!!brands.get(a.clientId)?.demo) - Number(!!brands.get(b.clientId)?.demo) ||
      b.updatedAt.localeCompare(a.updatedAt),
  );
  const listed = all.filter(
    (c) =>
      !wanted ||
      [c.name, brands.get(c.clientId)?.name].some((text) => text?.toLowerCase().includes(wanted)),
  );
  return (
    <div
      className={
        styles.workspace + " draft-composer-placement flex h-full w-full shrink-0 flex-col"
      }
      style={kitTheme(projects.company?.profile)}
    >
      <div className="chat-composer-lane w-[100cqi] shrink-0 self-center">
        <IdeaBox
          key={projects.company?.id}
          apps={apps}
          setApps={setApps}
          projects={projects}
          cover={projects.company && companyCover(projects, projects.company.id)}
        />
      </div>
      {all.length ? (
        <section
          aria-label={gt`Projects`}
          className="mx-auto mt-9 grid w-full max-w-5xl shrink-0 grid-cols-[minmax(0,1fr)] gap-4 px-6 pb-8"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h2 className="text-2xl font-semibold leading-tight tracking-tight text-balance">{gt`Projects`}</h2>
              <Count>{listed.length}</Count>
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <WorkflowGallery projects={projects} />
              <span className="w-52 min-w-0">
                <StudioSearch label={gt`Search projects`} value={search} change={setSearch} />
              </span>
              <ToggleGroup
                aria-label={gt`Project layout`}
                value={[compact ? "list" : "grid"]}
                onValueChange={([view]) => {
                  if (view) setCompact(view === "list");
                }}
              >
                <ToggleGroupItem aria-label={gt`Grid view`} value="grid">
                  <Grid2X2Icon />
                </ToggleGroupItem>
                <ToggleGroupItem aria-label={gt`List view`} value="list">
                  <ListIcon />
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
          {!listed.length ? (
            <div className="grid justify-items-center gap-2 py-6 text-sm text-muted-foreground">
              {gt`No matching projects`}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSearch("")}
              >{gt`Show all projects`}</Button>
            </div>
          ) : null}
          <div
            className={
              compact
                ? "grid divide-y rounded-2xl border bg-card p-1.5"
                : "grid grid-cols-[repeat(auto-fill,minmax(min(45%,13rem),1fr))] gap-x-4 gap-y-6"
            }
          >
            {listed.map((project) => (
              <ProjectCard
                key={project.id}
                environmentId={environmentId}
                project={project}
                compact={compact}
                brand={brands.get(project.clientId)?.name ?? null}
                sample={brands.get(project.clientId)?.demo === true}
                onClick={() =>
                  open(project.id, project.versions && !project.shots ? { target: "versions" } : {})
                }
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function StudioPage() {
  const gt = useGT();
  return (
    <StudioPlace area="studio" title={gt`Studio`}>
      {(environmentId, layout) => (
        <Projects layout={layout} key={environmentId} environmentId={environmentId} />
      )}
    </StudioPlace>
  );
}
