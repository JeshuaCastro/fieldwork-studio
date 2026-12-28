import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { isElectron } from "../../env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { INTRO_STEPS, type IntroStep } from "../../onboarding/introState";
import { FieldworkMark } from "../FieldworkMark";
import { IconAction } from "../studio/IconAction";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { inspiration, production, location, type CampaignExample } from "./campaignExamples";
import styles from "./onboarding.module.css";

type Scene = IntroStep | "signIn";

const positions = [
  "left",
  "left-bottom",
  "left-top",
  "left-edge",
  "right",
  "right-bottom",
  "right-top",
  "right-edge",
] as const;

// Hold each frame in place across steps. Only its image and position change.
function Wall({ photos }: { readonly photos: readonly string[] }) {
  return (
    <div className={styles.wall} aria-hidden>
      <svg viewBox="0 0 1000 700" preserveAspectRatio="none" className={styles.wires}>
        <path d="M 126 290 C126 443 190 390 190 568 M 862 282 C862 465 808 385 808 568" />
      </svg>
      {positions.map((position, i) => (
        <div
          key={position}
          className={styles.print}
          style={{ "--delay": ((i * 73) % 317) + "ms" } as CSSProperties}
        >
          <span style={{ backgroundImage: 'url("' + photos[i] + '")' }} />
        </div>
      ))}
    </div>
  );
}

export function OnboardingStage({
  scene,
  example,
  back,
  action,
  children,
}: {
  readonly scene: Scene;
  readonly example: CampaignExample;
  readonly back?: (() => void) | undefined;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const step = scene === "signIn" ? "agents" : scene;
  const index = INTRO_STEPS.indexOf(step);
  const photos = {
    welcome: example.welcome ?? example.wall,
    studio: example.wall,
    agents: production,
    signIn: production,
    accounts: location,
    start: inspiration,
  }[scene];
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Welcome`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div
        data-scene={scene}
        className={styles.stage + " dark flex min-h-0 min-w-0 flex-1 flex-col"}
      >
        <WorkspacePageHeader electron={isElectron} className={styles.header}>
          {back ? (
            <IconAction label={gt`Back`} onClick={back}>
              <ArrowLeftIcon className="rtl:rotate-180" />
            </IconAction>
          ) : null}
          <span className={styles.brand}>
            <FieldworkMark aria-hidden />
            Fieldwork
          </span>
          <div
            className={styles.steps}
            aria-label={gt`Step ${{ current: index + 1 }} of ${{ count: INTRO_STEPS.length }}`}
            role="img"
          >
            {INTRO_STEPS.map((item, i) => (
              <span key={item} data-lit={i <= index} />
            ))}
          </div>
          <span className="ms-auto">{action}</span>
        </WorkspacePageHeader>
        <div className={styles.scroll} key={step}>
          <div className={styles.copy} key={scene}>
            {children}
          </div>
        </div>
        <Wall photos={photos} />
      </div>
    </SidebarInset>
  );
}

/** Progress tracks actual installation and sign-in milestones. */
export function ConnectionProgress({
  progress,
  children,
}: {
  readonly progress: number;
  readonly children: ReactNode;
}) {
  return (
    <div className={styles.connection}>
      <div aria-hidden className={styles.meter}>
        <span style={{ transform: "scaleX(" + progress + ")" }} />
      </div>
      {children}
    </div>
  );
}
