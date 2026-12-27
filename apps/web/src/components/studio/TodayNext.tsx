import type {
  EnvironmentId,
  StudioConnection,
  StudioLaunch,
  StudioOverview,
  StudioPriority,
  StudioShop,
} from "@t3tools/contracts";
import { moneyOf, sizedImage } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import { ArrowRightIcon, CheckIcon, CircleAlertIcon, ImageIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useAdvice, useLaunchStep } from "../store/StoreLaunches";
import { Button } from "../ui/button";
import { approveRound, BatchApproval } from "./BatchApproval";
import { ProviderMark } from "./BrandLogo";
import { useConnect } from "./creativeAccounts";
import type { useNewProject } from "./newProject";
import { useOpenProject } from "./openStudio";
import { LoadedDesk } from "./PostDesk";
import { ProjectNext, useNextLabel } from "./ProjectNext";
import styles from "./studio.module.css";
import { Activity } from "./StudioLoading";
import { Poster } from "./StudioMedia";
import { SmallPoster, TaskClock } from "./TodayParts";
import { useStudio } from "./useStudio";

type Projects = ReturnType<typeof useNewProject>;
type Item = StudioOverview["schedule"][number];

/** One thing worth doing now, wherever in the studio or store it comes from. */
export type TodayStep = { id: string } & (
  | { kind: "account"; account: StudioConnection }
  | {
      kind: "need";
      need: StudioPriority;
      title: string;
      detail: string;
      poster: string | null;
      task: Item | undefined;
    }
  | { kind: "launch"; launch: StudioLaunch; shop: StudioShop }
  | { kind: "project"; project: StudioOverview["campaigns"][number] }
);

export interface StepActions {
  readonly projects: Projects;
  readonly busy: boolean;
  readonly finishTask: (item: Item) => void;
  readonly editTask: (id: string) => void;
  readonly editSeries: (id: string | null) => void;
  readonly measure: () => Promise<void>;
}

function Card({
  label,
  title,
  detail,
  blocked,
  media,
  children,
}: {
  label: string;
  title: string;
  detail: string;
  blocked?: boolean;
  media: ReactNode;
  children: ReactNode;
}) {
  return (
    <article
      aria-label={title}
      className={
        styles.feature +
        " flex min-h-60 min-w-0 items-stretch overflow-hidden rounded-3xl border bg-card"
      }
    >
      <div className="grid min-w-0 flex-1 content-center justify-items-start gap-2 p-6 sm:p-8">
        <span className="flex max-w-full items-center gap-1.5 text-sm text-muted-foreground">
          {blocked ? <CircleAlertIcon className="size-4 shrink-0 text-warning-foreground" /> : null}
          <span className="truncate" dir="auto">
            {label}
          </span>
        </span>
        <h3
          className="line-clamp-3 max-w-full text-2xl leading-tight font-semibold tracking-tight text-balance break-words sm:text-3xl"
          dir="auto"
        >
          {title}
        </h3>
        {detail ? (
          <p className="line-clamp-4 max-w-md text-sm leading-relaxed" dir="auto">
            {detail}
          </p>
        ) : null}
        <div className="mt-3 flex w-full flex-wrap items-center gap-2">{children}</div>
      </div>
      {media ? (
        <div className="relative w-[34%] shrink-0 bg-muted text-muted-foreground">
          <div className="absolute inset-0 grid *:size-full">{media}</div>
        </div>
      ) : null}
    </article>
  );
}

/** The versions waiting for a price to be approved, and the button that approves it. */
function Approve({
  environmentId,
  need,
}: {
  environmentId: EnvironmentId;
  need: Extract<TodayStep, { kind: "need" }>;
}) {
  const gt = useGT();
  const open = useOpenProject(environmentId);
  const { session } = useStudio(environmentId, { campaignId: need.need.campaignId });
  const round = session?.campaign.draft.rounds?.find((r) => r.id === need.need.refId);
  if (!session || !round) return <Activity />;
  const ref = { campaignId: session.campaign.id, roundId: round.id };
  return (
    <div className="grid w-full max-w-md gap-4">
      <ul className="grid gap-1 text-sm">
        {round.versions.slice(0, 5).map((version) => (
          <li key={version.nodeId} className="truncate" dir="auto">
            {version.value}
          </li>
        ))}
        {round.versions.length > 5 ? (
          <li className="text-muted-foreground">{gt`and ${{ count: round.versions.length - 5 }} more`}</li>
        ) : null}
      </ul>
      <BatchApproval
        session={session}
        round={round}
        pricing={false}
        price={() => void session.run({ type: "round.quote", ...ref })}
        approve={() => void approveRound(session, round)}
        cancel={() => open(ref.campaignId, { target: "round", refId: round.id })}
      />
      {session.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {session.error}
        </p>
      ) : null}
    </div>
  );
}

function LaunchCard({
  step: { launch, shop },
  projects,
  measure,
}: { step: Extract<TodayStep, { kind: "launch" }> } & StepActions) {
  const connect = useConnect(projects.environmentId);
  const { title, image, text, action, act, busy, dialog } = useLaunchStep({
    projects,
    shop,
    launch,
    measure,
    sites: projects.data?.sites ?? [],
    allowSales: () => connect("shopify", "sales"),
  });
  const { measured, currency } = launch;
  return (
    <>
      <Card
        label={[shop.name, measured?.netCents ? moneyOf(measured.netCents / 100, currency) : null]
          .filter(Boolean)
          .join(" · ")}
        title={title}
        detail={text}
        media={
          image ? (
            <img src={sizedImage(image.url, 640)} alt="" className="size-full object-cover" />
          ) : (
            <span className="grid place-content-center">
              <ImageIcon className="size-6" />
            </span>
          )
        }
      >
        <Button variant="send" disabled={busy} onClick={act}>
          {action}
          {busy ? <Activity /> : <ArrowRightIcon />}
        </Button>
        {projects.error && !busy ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {projects.error}
          </p>
        ) : null}
      </Card>
      {dialog}
    </>
  );
}

/** The step at hand, with everything it takes to finish it right there. */
export function NextStep(props: { step: TodayStep } & StepActions) {
  const gt = useGT();
  const { step, projects, busy, finishTask, editTask, editSeries } = props;
  const { environmentId } = projects;
  const connect = useConnect(environmentId);
  const open = useOpenProject(environmentId);
  if (step.kind === "launch") return <LaunchCard {...props} step={step} />;
  if (step.kind === "project")
    return <ProjectNext environmentId={environmentId} project={step.project} run={projects.run} />;
  if (step.kind === "account") {
    const { account } = step;
    return (
      <Card
        blocked
        label={account.label}
        title={gt`Sign in to ${{ name: account.label }}`}
        detail={account.statusDetail ?? gt`It cannot make anything until you do.`}
        media={
          <span className="grid place-content-center">
            <ProviderMark provider={account.provider} className="size-12" />
          </span>
        }
      >
        <Button variant="send" onClick={() => connect(account.provider)}>
          {gt`Sign in`}
          <ArrowRightIcon />
        </Button>
      </Card>
    );
  }
  const { need, title, detail, poster, task } = step;
  const project = projects.data?.campaigns.find((c) => c.id === need.campaignId)?.name ?? "";
  // The client's notes need the whole video page. Everything else about a post fits here.
  if (need.target === "release" && !need.id.startsWith("client-"))
    return (
      <article
        aria-label={title}
        className={styles.feature + " min-w-0 rounded-3xl border bg-card p-4 sm:p-6"}
      >
        <LoadedDesk environmentId={environmentId} campaignId={need.campaignId} refId={need.refId} />
      </article>
    );
  const paying = need.target === "round" && need.action === "See the cost";
  return (
    <Card
      blocked={need.tone === "blocked"}
      label={[project, task || !paying ? detail : null].filter(Boolean).join(" · ")}
      title={title}
      detail=""
      media={poster && !task ? <Poster environmentId={environmentId} assetId={poster} /> : null}
    >
      {task ? (
        <>
          <Button variant="send" disabled={busy} onClick={() => finishTask(task)}>
            <CheckIcon />
            {gt`Done`}
          </Button>
          <Button variant="outline" onClick={() => editTask(task.id)}>{gt`Change`}</Button>
        </>
      ) : paying ? (
        <Approve environmentId={environmentId} need={step} />
      ) : (
        <Button
          variant="send"
          onClick={() =>
            need.target === "series"
              ? editSeries(need.refId)
              : open(need.campaignId, { target: need.target, refId: need.refId })
          }
        >
          {need.action}
          <ArrowRightIcon />
        </Button>
      )}
    </Card>
  );
}

function Row({
  media,
  title,
  detail,
  action,
  onClick,
}: {
  media: ReactNode;
  title: string;
  detail: string;
  action?: ReactNode;
  onClick: () => void;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2 pe-3">
      <button
        type="button"
        onClick={onClick}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl p-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="grid w-12 shrink-0 place-items-center">{media}</span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium" dir="auto">
            {title}
          </span>
          <span className="truncate text-xs text-muted-foreground" dir="auto">
            {detail}
          </span>
        </span>
      </button>
      {action}
    </li>
  );
}

const Tile = ({ children }: { children: ReactNode }) => (
  <span className="grid size-12 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
    {children}
  </span>
);

function LaunchRow({
  step: { launch, shop },
  onClick,
}: {
  step: Extract<TodayStep, { kind: "launch" }>;
  onClick: () => void;
}) {
  const { text } = useAdvice(launch, shop);
  return (
    <Row
      media={
        <Tile>
          {launch.image ? (
            <img
              src={sizedImage(launch.image.url, 120)}
              alt=""
              className="size-full object-cover"
            />
          ) : (
            <ImageIcon className="size-4" />
          )}
        </Tile>
      }
      title={launch.title}
      detail={text}
      onClick={onClick}
    />
  );
}

/** A step waiting behind the first. Choosing it brings it to the front. */
export function QueuedStep({
  step,
  projects,
  busy,
  finishTask,
  choose,
}: { step: TodayStep; choose: () => void } & Pick<
  StepActions,
  "projects" | "busy" | "finishTask"
>) {
  const gt = useGT();
  const labelOf = useNextLabel();
  const { environmentId, data } = projects;
  if (step.kind === "launch") return <LaunchRow step={step} onClick={choose} />;
  if (step.kind === "account")
    return (
      <Row
        media={
          <Tile>
            <ProviderMark provider={step.account.provider} className="size-5" />
          </Tile>
        }
        title={gt`Sign in to ${{ name: step.account.label }}`}
        detail={step.account.statusDetail ?? gt`It cannot make anything until you do.`}
        onClick={choose}
      />
    );
  if (step.kind === "project")
    return (
      <Row
        media={
          <SmallPoster
            environmentId={environmentId}
            assetId={step.project.recentAssetIds?.[0] ?? step.project.posterAssetId}
          />
        }
        title={step.project.name}
        detail={labelOf(step.project)}
        onClick={choose}
      />
    );
  const { task, poster, title, detail, need } = step;
  return (
    <Row
      media={
        task ? (
          <TaskClock at={task.at} />
        ) : (
          <SmallPoster environmentId={environmentId} assetId={poster} />
        )
      }
      title={title}
      detail={[data?.campaigns.find((c) => c.id === need.campaignId)?.name, detail]
        .filter(Boolean)
        .join(" · ")}
      onClick={choose}
      action={
        task ? (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            disabled={busy}
            aria-label={gt`Mark ${{ name: task.title }} as done`}
            onClick={() => finishTask(task)}
          >
            <CheckIcon />
          </Button>
        ) : null
      }
    />
  );
}
