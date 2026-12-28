import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ArrowRightIcon, ArrowUpIcon, CheckIcon, LockIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { completeOnboarding } from "../../onboarding/firstRun";
import { INTRO_STEPS, useIntroStep, type IntroStep } from "../../onboarding/introState";
import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { openSetupAgent } from "../../onboarding/welcomeSetup.logic";
import { isProviderInstancePickerReady } from "../../providerInstances";
import { useEnvironmentScope } from "../../state/session";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { useStartCompanyThread } from "../studio/companyThread";
import { shortName, useNewProject } from "../studio/newProject";
import { useOpenProject } from "../studio/openStudio";
import camera from "../studio/photos/camera.webp";
import coast from "../studio/photos/coast.webp";
import glass from "../studio/photos/glass.webp";
import { MOVIES } from "../studio/StudioMedia";
import { useStudioAgent } from "../studio/useStudioAgent";
import { AccountDialogs } from "../studio/AccountDialogs";
import { ProviderMark } from "../studio/BrandLogo";
import {
  CREATIVE_PROVIDERS,
  useConnect,
  useCreativeAccounts,
  type CreativeAccounts,
} from "../studio/creativeAccounts";
import { useMidjourney } from "../studio/useMidjourney";
import { useStatusText } from "../settings/CreativeProviderRow";
import { Button, InlineButton } from "../ui/button";
import { useCampaignExamples } from "./campaignExamples";
import { StudioPreview } from "./StudioPreview";
import { OnboardingStage, ConnectionProgress } from "./OnboardingStage";
import styles from "./onboarding.module.css";
import { useAgentSetup } from "./useAgentSetup";
import { AgentSetupStage } from "./WelcomeAgentSetup";

const focusHeading = (node: HTMLHeadingElement | null) => node?.focus({ preventScroll: true });

function Heading({ title, detail }: { readonly title: string; readonly detail?: string }) {
  return (
    <div className="grid gap-3 text-center">
      <h1 ref={focusHeading} tabIndex={-1} className={styles.headline}>
        {title}
      </h1>
      {detail ? <p className={styles.intro}>{detail}</p> : null}
    </div>
  );
}

/** The one main action of a step, with a quiet way past it. */
function Actions({ children }: { readonly children: ReactNode }) {
  return <div className={styles.actions}>{children}</div>;
}

const cardLook = cn(
  styles.panel,
  "relative flex w-full items-center gap-4 rounded-2xl px-4 py-2.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
);

/** What one agent or account is and where it stands. The check only ever means ready to use. */
function CardBody({
  icon,
  name,
  status,
  ready,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly status: string;
  readonly ready: boolean;
}) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "order-last ms-auto grid size-5 shrink-0 place-items-center rounded-full",
          ready && "bg-white text-black",
        )}
      >
        {ready ? (
          <CheckIcon className="size-3.5" />
        ) : (
          <ArrowRightIcon className="size-4 text-muted-foreground rtl:rotate-180" />
        )}
      </span>
      {icon}
      <span className="grid min-w-0 gap-0.5">
        <span className="text-base font-medium">{name}</span>
        <span aria-live="polite" className="line-clamp-2 text-sm text-muted-foreground">
          {status}
        </span>
      </span>
    </>
  );
}

function AgentCard({
  provider,
  environmentId,
  ready,
  status,
  canSetUp,
  start,
}: {
  readonly provider: ServerProvider;
  readonly environmentId: EnvironmentId;
  readonly ready: boolean;
  readonly status: string;
  readonly canSetUp: boolean;
  // Null when only Settings can fix what this agent reports.
  readonly start: (() => void) | null;
}) {
  const gt = useGT();
  const name = agentName(provider);
  const body = (
    <CardBody
      icon={
        <ProviderInstanceIcon
          driverKind={provider.driver}
          displayName={name}
          iconClassName="size-8"
        />
      }
      name={name}
      status={status}
      ready={ready}
    />
  );
  if (ready) return <div className={cardLook}>{body}</div>;
  if (start === null)
    return (
      <Link
        className={cardLook}
        to="/settings/providers"
        search={{ environmentId, instanceId: provider.instanceId }}
      >
        {body}
      </Link>
    );
  return (
    <button
      type="button"
      className={cn(cardLook, "cursor-pointer disabled:cursor-default disabled:opacity-60")}
      disabled={!canSetUp}
      aria-label={gt`Set up ${{ agent: name }}`}
      onClick={start}
    >
      {body}
    </button>
  );
}

function AccountCard({
  provider,
  makes,
  creative,
  connect,
}: {
  readonly provider: (typeof CREATIVE_PROVIDERS)[number];
  readonly makes: string;
  readonly creative: CreativeAccounts;
  readonly connect: () => void;
}) {
  const mine = creative.accounts.filter((account) => account.provider === provider.id);
  const account = mine.find((item) => item.status === "connected") ?? mine[0];
  const status = useStatusText(account);
  return (
    <button
      type="button"
      className={cn(cardLook, "cursor-pointer disabled:cursor-default disabled:opacity-60")}
      disabled={!creative.ready || !creative.canManage}
      onClick={connect}
    >
      <CardBody
        icon={<ProviderMark provider={provider.id} className="size-8" />}
        name={provider.name}
        status={account ? status : makes}
        ready={account?.status === "connected"}
      />
    </button>
  );
}

/** The accounts that make things, apart from the agent that plans them. */
function AccountsStep({
  environmentId,
  next,
}: {
  readonly environmentId: EnvironmentId;
  readonly next: () => void;
}) {
  const gt = useGT();
  const creative = useCreativeAccounts(environmentId, false);
  const connect = useConnect(environmentId);
  const midjourney = useMidjourney();
  const makes = {
    higgsfield: gt`Images and video`,
    fuser: gt`Images and video`,
    elevenlabs: gt`Voice and sound`,
    artlist: gt`Stock and music`,
  };
  const connected = creative.accounts.some((account) => account.status === "connected");
  return (
    <>
      <Heading
        title={gt`Connect your creative tools`}
        detail={gt`Use your existing accounts for images, video, voiceovers and music.`}
      />
      <div className="mt-5 grid gap-2">
        {CREATIVE_PROVIDERS.map((provider) => (
          <AccountCard
            key={provider.id}
            provider={provider}
            makes={makes[provider.id]}
            creative={creative}
            connect={() => connect(provider.id)}
          />
        ))}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        {creative.ready && !creative.canManage
          ? gt`This connection cannot change accounts.`
          : gt`Connecting an account uses no credits.`}
      </p>
      <Actions>
        <Button size="xl" variant="glass" onClick={next}>
          {connected ? gt`Continue` : gt`Skip for now`}
        </Button>
        <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
          {gt`Import your own images from Midjourney.`}
          <InlineButton tone="muted" onClick={() => void midjourney({ asks: [] })}>
            {gt`Open Midjourney`}
          </InlineButton>
        </span>
      </Actions>
    </>
  );
}

function StartCard({
  image,
  title,
  detail,
  disabled,
  onClick,
}: {
  readonly image: string;
  readonly title: string;
  readonly detail: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        styles.panel,
        "flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl p-2.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-60",
      )}
    >
      <img
        src={image}
        alt=""
        draggable={false}
        className="size-12 shrink-0 rounded-lg object-cover"
      />
      <span className="grid min-w-0 gap-0.5">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

/** The last step does something real: every choice opens a working project or chat. */
function StartStep({
  environmentId,
  finish,
  connect,
}: {
  readonly environmentId: EnvironmentId;
  readonly finish: () => Promise<void>;
  readonly connect: () => void;
}) {
  const gt = useGT();
  const projects = useNewProject(environmentId);
  const open = useOpenProject(environmentId);
  const { setup } = useStudioAgent(environmentId, null, projects.run);
  const setUpCompany = useStartCompanyThread(projects);
  const [, setChatOpen] = useLocalStorage("t3code:studio-chat", false, Schema.Boolean);
  const canEdit = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const { chat } = setup;
  const agent = chat && setup.entries.find((entry) => entry.instanceId === chat.instanceId);
  const ready = !!agent && setup.canStart && isProviderInstancePickerReady(agent);
  const busy = sending || projects.opening || !projects.data || !canEdit;
  const brandId = projects.company?.id ?? null;
  const brief = text.trim();

  const show = async (campaignId: string | null, view: "board" | "edit" | "results") => {
    if (!campaignId) return;
    await finish();
    open(campaignId, { view });
  };
  const begin = async () => {
    if (busy) return;
    if (!brief) return box.current?.focus();
    setSending(true);
    try {
      if (!ready || !chat) {
        const id = await projects.create({
          kind: "video",
          brief,
          brandId,
          brandName: "",
          files: [],
        });
        return await show(id, "board");
      }
      const name = shortName(brief);
      const id = await projects.startWith({
        key: "intro:" + brief,
        name,
        brief,
        brandId,
        brandName: "",
        files: [],
        work: async () => true,
      });
      if (!id) return;
      // A failed send says so itself, and the project still opens with the idea saved.
      const request = gt`Plan this as a short list of shots on the Studio board. Do not make any pictures or video yet.`;
      if (await setup.send(chat, brief + "\n\n" + request, { id, title: name })) setChatOpen(true);
      await show(id, "board");
    } finally {
      setSending(false);
    }
  };
  const editFootage = async (files: File[]) => {
    const date = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const name = gt`Edit · ${{ date }}`;
    await show(await projects.startEdit({ name, brief: "", brandId, files }), "edit");
  };
  const ideas = [
    gt`A 15-second ad filmed on a phone`,
    gt`Three openings for one video`,
    gt`A launch film in six shots`,
  ];
  const problem = projects.error ?? projects.loadError;

  return (
    <div className="mx-auto w-full max-w-2xl">
      <Heading title={gt`What are we making first?`} />
      <form
        className={cn(styles.panel, "mt-8 rounded-3xl p-3")}
        onSubmit={(event) => {
          event.preventDefault();
          void begin();
        }}
      >
        <textarea
          ref={box}
          rows={2}
          maxLength={2000}
          value={text}
          aria-label={gt`Your idea`}
          placeholder={gt`Describe a video, a scene or a product…`}
          className="block w-full resize-none bg-transparent px-2 pt-1 text-base outline-none placeholder:text-muted-foreground"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void begin();
          }}
        />
        <div className="mt-2 flex items-center gap-3 ps-2">
          <span className="min-w-0 flex-1 text-xs text-pretty text-muted-foreground">
            {ready
              ? gt`${{ agent: agent.displayName }} plans the shots only.`
              : gt`Opens a board with your first shot.`}
          </span>
          <Button type="submit" variant="send" disabled={busy || !brief}>
            {sending ? gt`Opening…` : ready ? gt`Plan it` : gt`Open board`}
            <ArrowUpIcon />
          </Button>
        </div>
      </form>
      <div className={styles.ideas}>
        {ideas.map((idea) => (
          <Button
            key={idea}
            size="sm"
            variant="glass"
            onClick={() => {
              setText(idea);
              box.current?.focus();
            }}
          >
            {idea}
          </Button>
        ))}
      </div>
      {problem ? (
        <p role="alert" className="mt-4 text-center text-sm text-destructive-foreground">
          {problem}
          {projects.data ? null : (
            <Button size="xs" variant="ghost" onClick={projects.refresh}>{gt`Retry`}</Button>
          )}
        </p>
      ) : !canEdit ? (
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {gt`This connection can look around but cannot make changes.`}
        </p>
      ) : null}
      <input
        ref={picker}
        hidden
        multiple
        type="file"
        accept={MOVIES + ",image/png,image/jpeg,image/webp"}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) void editFootage(files);
        }}
      />
      <div className="mt-6 grid gap-2">
        <StartCard
          image={camera}
          title={gt`Set up my company`}
          detail={ready ? gt`Start with your site` : gt`Needs an agent`}
          disabled={busy}
          onClick={() => {
            if (!ready) return connect();
            void finish().then(setUpCompany);
          }}
        />
        <StartCard
          image={coast}
          title={gt`Edit my footage`}
          detail={gt`No account needed`}
          disabled={busy}
          onClick={() => picker.current?.click()}
        />
        <StartCard
          image={glass}
          title={gt`Open a sample`}
          detail={gt`An example project`}
          disabled={busy}
          onClick={() => void projects.example().then((id) => show(id, "board"))}
        />
      </div>
    </div>
  );
}

/** First run: what the studio is, an agent if someone wants one, then straight into work. */
export function StudioIntro({
  environmentId,
  initialStep,
}: {
  readonly environmentId: EnvironmentId;
  readonly initialStep: IntroStep | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const examples = useCampaignExamples();
  const [sample, setSample] = useState(0);
  const example = examples[sample] ?? examples[0];
  const returning = useClientSettings((settings) => settings.onboardingCompletedAt) !== null;
  const [saved, save] = useIntroStep(environmentId);
  const [step, setStep] = useState<IntroStep>(initialStep ?? saved ?? "welcome");
  // The agent someone chose here, so the status stays visible after sign-in.
  const [chosen, choose] = useState<ProviderInstanceId | null>(null);
  const agents = useAgentSetup({ environmentId, onCancel: () => choose(null) });
  const { firstClass, found, settings, setup, stepOf } = agents;
  const openId = openSetupAgent(setup.queue, (id) =>
    firstClass.some((provider) => provider.instanceId === id && stepOf(provider) !== "done"),
  );
  const target = firstClass.find((provider) => provider.instanceId === (openId ?? chosen));
  const isReady = (provider: ServerProvider) => welcomeAgentState(provider, settings) === "ready";
  const connected = openId === null && target !== undefined && isReady(target);
  const signingIn = step === "agents" && target !== undefined && (openId !== null || connected);
  const readyCount = agents.readyCount;

  // A replay that is closed early has nothing to come back for.
  const [resumable] = useState(!returning || saved !== null);
  const go = (next: IntroStep) => {
    choose(null);
    if (resumable) save(next);
    setStep(next);
  };
  const stopSetup = () => {
    if (openId !== null) setup.cancel(openId);
  };
  // Work goes on when settings cannot be saved; the introduction would then only offer itself again.
  const finish = async () => {
    await completeOnboarding().catch(() => undefined);
    save(null);
  };
  const leave = async () => {
    stopSetup();
    // Kept, so Today can offer to pick up here.
    if (resumable) save(step);
    await completeOnboarding().catch(() => undefined);
    await navigate({ to: "/home", replace: true });
  };
  const statusOf = (provider: ServerProvider) => {
    if (isReady(provider)) return provider.auth.label ?? gt({ context: "agent status" })`Ready`;
    switch (stepOf(provider)) {
      case "wait":
        return gt`Checking…`;
      case "turnOn":
        return gt`Turn on`;
      case "install":
      case "terminalInstall":
        return gt`Install and sign in`;
      case "signIn":
      case "terminalSignIn":
        return gt`Sign in`;
      case "done":
        return provider.unavailableReason ?? provider.message ?? gt`Open settings`;
    }
  };
  const index = INTRO_STEPS.indexOf(step);
  const previous = INTRO_STEPS[index - 1];
  const otherReady = found.filter(isReady).map(agentName);

  return (
    <OnboardingStage
      example={example}
      scene={signingIn ? "signIn" : step}
      back={
        signingIn
          ? () => (openId === null ? choose(null) : setup.cancel(openId))
          : previous
            ? () => go(previous)
            : undefined
      }
      action={
        <Button size="sm" variant="ghost-muted" onClick={() => void leave()}>
          {returning ? gt`Close` : gt`Skip setup`}
        </Button>
      }
    >
      {step === "welcome" ? (
        <>
          <h1 ref={focusHeading} tabIndex={-1} className={styles.headline}>
            {gt`Creative studio for marketers.`}
          </h1>
          <button
            type="button"
            className={styles.prompt}
            onClick={() => go("studio")}
            aria-label={gt`Preview campaign: ${{ brief: example.brief }}`}
          >
            <span key={example.brand} aria-live="polite">
              {example.brief}
            </span>
            <span aria-hidden>
              <ArrowUpIcon />
            </span>
          </button>
          <div className={styles.alternatives}>
            <button
              type="button"
              onClick={() => setSample((sample + 1) % examples.length)}
            >{gt`Try another brief`}</button>
            <button type="button" onClick={() => go("agents")}>
              {gt`Set up my tools`} <ArrowRightIcon className="size-4 rtl:rotate-180" />
            </button>
          </div>
        </>
      ) : step === "studio" ? (
        <>
          <h1 ref={focusHeading} tabIndex={-1} className={styles.headline}>
            {example.brand}
          </h1>
          <StudioPreview example={example} />
          <Actions>
            <Button size="xl" variant="glass" onClick={() => go("agents")}>
              {gt`Continue`} <ArrowRightIcon className="rtl:rotate-180" />
            </Button>
          </Actions>
        </>
      ) : signingIn && target ? (
        connected ? (
          <ConnectionProgress progress={1}>
            <h1 ref={focusHeading} tabIndex={-1} className={styles.headline}>
              {gt`${{ agent: agentName(target) }} is ready`}
            </h1>
            <p className="mt-2 text-base text-muted-foreground">
              {target.auth.label ?? gt`Signed in on this computer.`}
            </p>
            <Actions>
              <Button size="xl" variant="glass" onClick={() => go("accounts")}>
                {gt`Continue`}
              </Button>
              <InlineButton tone="muted" onClick={() => choose(null)}>
                {gt`Add another agent`}
              </InlineButton>
            </Actions>
          </ConnectionProgress>
        ) : (
          <AgentSetupStage
            environmentId={environmentId}
            provider={target}
            settings={settings}
            phase={stepOf(target)}
            canSetUp={agents.canSetUp}
            terminalAvailable
            platform={agents.serverConfig?.environment.platform.os ?? "unknown"}
            setup={setup}
            // The full agents page has the terminal.
            onOpenTerminal={() =>
              void navigate({
                to: "/welcome",
                search: { setup: target.instanceId },
                hash: `agents:${environmentId}`,
              })
            }
          />
        )
      ) : step === "agents" ? (
        <>
          <Heading
            title={gt`Connect your AI assistant`}
            detail={gt`Use your Claude or ChatGPT subscription to write scripts and plan shots on your board.`}
          />
          <div className="mt-7 grid gap-2">
            {firstClass.map((provider) => (
              <AgentCard
                key={provider.instanceId}
                provider={provider}
                environmentId={environmentId}
                ready={isReady(provider)}
                status={statusOf(provider)}
                canSetUp={agents.canSetUp && stepOf(provider) !== "wait"}
                start={
                  stepOf(provider) === "done"
                    ? null
                    : () => {
                        choose(provider.instanceId);
                        setup.start([provider.instanceId]);
                      }
                }
              />
            ))}
            {firstClass.length === 0 ? (
              <p className="py-14 text-sm text-muted-foreground">
                {agents.checking ? gt`Checking this computer…` : gt`No agents found here yet.`}
              </p>
            ) : null}
          </div>
          <p className="mt-4 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <LockIcon aria-hidden className="size-3.5 shrink-0" />
            {gt`Fieldwork only checks that each is installed and signed in. Nothing is imported.`}
          </p>
          <Actions>
            {readyCount > 0 ? (
              <Button size="xl" variant="glass" onClick={() => go("accounts")}>
                {gt`Continue`}
              </Button>
            ) : (
              <Button size="xl" variant="glass" onClick={() => go("accounts")}>
                {gt`Continue without one`}
              </Button>
            )}
            <span className="flex items-center gap-2 text-muted-foreground">
              {otherReady.length ? gt`Also ready: ${{ agents: otherReady.join(", ") }}` : null}
              <InlineButton
                tone="muted"
                render={<Link to="/welcome" hash={`agents:${environmentId}`} />}
              >
                {gt`Other agents`}
              </InlineButton>
            </span>
          </Actions>
        </>
      ) : step === "accounts" ? (
        <AccountsStep environmentId={environmentId} next={() => go("start")} />
      ) : (
        <StartStep environmentId={environmentId} finish={finish} connect={() => go("agents")} />
      )}
      <AccountDialogs />
    </OnboardingStage>
  );
}
