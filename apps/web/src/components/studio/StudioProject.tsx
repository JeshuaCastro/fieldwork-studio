import { CampaignBrief, OpeningTest } from "./CampaignBrief";
import { kitTheme } from "./BrandKit";
import { StudioLoading } from "./StudioLoading";
import type { EnvironmentId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  BookmarkIcon,
  EllipsisIcon,
  ChartNoAxesCombinedIcon,
  FilmIcon,
  ApertureIcon,
  LayoutPanelTopIcon,
  LibraryIcon,
  MessageCircleIcon,
  Redo2Icon,
  ScissorsIcon,
  Undo2Icon,
  UsersRoundIcon,
  WandIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { lazy, Suspense, useEffect, useState } from "react";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { IdeaBoard } from "./IdeaBoard";
import { useChatMedia } from "./useChatMedia";
import { castingModel, emptyShot } from "./newProject";
import { useVideoPreference, videoDefault } from "./videoPreferences";
import { STUDIO_VIEWS, useOpenProject, type StudioView, type StudioWrites } from "./openStudio";
import { StudioChat } from "./StudioChat";
import type { LibraryStart } from "./StudioLibrary";
import { StudioMake } from "./StudioMake";
import { CallCard } from "./ToolCards";
import { ToolDeck } from "./ToolDeck";
import { useStudio, type Session } from "./useStudio";
import { useStudioAgent } from "./useStudioAgent";
import { useToolDeck } from "./useToolDeck";

const StudioCut = lazy(() => import("./StudioCut").then((m) => ({ default: m.StudioCut })));
const StudioResults = lazy(() =>
  import("./StudioResults").then((m) => ({ default: m.StudioResults })),
);
const StudioLibrary = lazy(() => import("./StudioLibrary"));
const StudioEditor = lazy(() => import("./StudioEditor"));
// Preserve the original keyboard assignments when adding a new view.
const shortcuts = ["board", "ugc", "make", "cut", "results", "edit"] as const;

function ProjectSwitcher({
  environmentId,
  session,
}: {
  environmentId: EnvironmentId;
  session: Session;
}) {
  const gt = useGT();
  const { campaign: c } = session;
  const navigate = useNavigate();
  const open = useOpenProject(environmentId);
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId, input: {} }),
  );
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Studio campaign client is the company record.
  const { client: company } = c;
  const others = (data?.campaigns ?? [])
    .filter((item) => item.id !== c.id && item.clientId === company.id)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const brands = new Map(data?.clients.map((b) => [b.id, b.name]));
  return (
    <Choice
      label={gt`Project`}
      value={c.id}
      search={gt`Search projects`}
      size="sm"
      options={[
        { id: "", name: gt`All projects` },
        { id: c.id, name: c.draft.name },
        ...others.map((item) => ({
          id: item.id,
          name: [item.name, brands.get(item.clientId)].filter(Boolean).join(" · "),
        })),
      ]}
      onChange={(id) => {
        if (!id) return void navigate({ to: "/studio" });
        const item = others.find((item) => item.id === id);
        if (item) open(id, item.versions && !item.shots ? { target: "versions" } : {});
      }}
    />
  );
}

function Tools({ session }: { session: Session }) {
  const gt = useGT();
  const { deck, change } = useToolDeck(session.campaign.id);
  const { draft } = deck;
  if (!deck.open) return null;
  // What the open tool made last stays in view while its settings are being changed.
  const latest =
    draft &&
    session.campaign.toolCalls?.findLast(
      (call) => call.accountId === draft.accountId && call.tool === draft.tool,
    );
  return (
    <section
      aria-label={gt`Tools`}
      className="absolute inset-x-3 bottom-3 z-20 mx-auto grid max-h-[calc(100%-2rem)] max-w-2xl gap-3 overflow-y-auto dropdown-glass rounded-2xl border p-3 text-sm text-popover-foreground shadow-lg"
    >
      <span className="-mb-10 justify-self-end">
        <IconAction label={gt`Close`} size="icon-xs" onClick={() => change({ open: false })}>
          <XIcon />
        </IconAction>
      </span>
      {latest ? <CallCard session={session} call={latest} /> : null}
      <ToolDeck session={session} />
    </section>
  );
}

/** One project: make clips, finish videos from them, see how they did. */
export function StudioProject({
  environmentId,
  campaignId,
  view: chosen,
  refId,
  write,
}: {
  environmentId: EnvironmentId;
  campaignId: string;
  /** Null until someone picks one, which leaves it to what the project holds. */
  view: StudioView | null;
  refId: string | null;
  write: StudioWrites | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const studio = useStudio(environmentId, { campaignId });
  const agent = useStudioAgent(environmentId, studio.session?.campaign ?? null, studio.run);
  const session: Session | null = studio.session && { ...studio.session, ...agent.capabilities };
  const c = session?.campaign;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the current company.
  const theme = kitTheme(c?.client.profile);
  const chat = useChatMedia(environmentId, c, agent.working);
  const [start, setStart] = useState<StudioView | null>(null);
  // Decided once, so adding a second shot in Make does not move someone to another page.
  if (c && start === null)
    setStart(
      refId || (c.draft.shots.length === 1 && !c.draft.directions?.length) ? "make" : "board",
    );
  const view = chosen ?? start ?? "board";
  const { deck, change } = useToolDeck(campaignId);
  const [library, setLibrary] = useState<LibraryStart | null>(null);
  const control = c?.releases.find((r) => r.id === c.draft.test?.controlReleaseId);
  const details = [control?.offer, control?.landingUrl].filter(Boolean).join(" · ");
  const [requestedTest, requestTest] = useState<string | null>(null);
  const post =
    view === "ugc" && write === "lines" && refId
      ? c?.releases.find((item) => item.id === refId && !item.simulated)
      : undefined;
  const [nodes, setNodes] = useState(false);
  const [chatting, setChatting] = useLocalStorage("t3code:studio-chat", false, Schema.Boolean);
  // Below this the clips and the chat would both be too narrow to use, so the chat is its own page.
  const beside = useMediaQuery({ min: 1100 });
  const docked = chatting && beside ? (c?.threadId ?? null) : null;
  const toggleChat = async () => {
    if (docked) return setChatting(false);
    const threadId = await agent.ensureChat?.();
    if (!threadId) return;
    if (beside) setChatting(true);
    else agent.openPage(threadId);
  };
  const showChat = () => {
    if (beside) setChatting(true);
  };
  const names = {
    board: gt`Board`,
    ugc: gt`UGC`,
    make: gt`Make`,
    edit: gt`Edit`,
    cut: gt`Videos`,
    results: gt`Results`,
  } as const;
  const [preferred] = useVideoPreference(environmentId);
  const go = (next: StudioView, ref?: string, write?: StudioWrites) => {
    // There is something to work on the moment the page opens.
    if (next === "ugc" && !(ref && write === "lines") && session && c?.draft.shots.length === 0)
      void session.edit(
        ...emptyShot(
          gt`Shot 1`,
          castingModel(videoDefault(preferred, c.connections, c.models), c.models),
        ),
      );
    // Clearing the one-shot writer request must not remount the composer while it
    // restores a recipe. A different destination starts a fresh confirmation.
    if (!(post && ref === post.id && next === "ugc" && !write)) requestTest(null);
    void navigate({
      to: "/studio/$environmentId/$campaignId",
      params: { environmentId, campaignId },
      search: { view: next, ...(ref ? { ref } : {}), ...(write ? { write } : {}) },
      replace: true,
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Number keys change the view from anywhere on the page.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          "input, textarea, select, [contenteditable], [role=textbox], [role=dialog], [role=menu], [data-studio-chat]",
        )
      )
        return;
      const next = shortcuts[Number(event.key) - 1];
      if (next) go(next);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });

  const views = (
    <ToggleGroup
      aria-label={gt`View`}
      value={[view]}
      onValueChange={([next]) => {
        const chosen = STUDIO_VIEWS.find((item) => item === next);
        if (chosen) go(chosen);
      }}
    >
      {STUDIO_VIEWS.map((item) => (
        <ToggleGroupItem key={item} value={item}>
          {item === "board" ? (
            <LayoutPanelTopIcon />
          ) : item === "ugc" ? (
            <UsersRoundIcon />
          ) : item === "make" ? (
            <ApertureIcon />
          ) : item === "edit" ? (
            <ScissorsIcon />
          ) : item === "cut" ? (
            <FilmIcon />
          ) : (
            <ChartNoAxesCombinedIcon />
          )}
          {names[item]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
  return (
    <SidebarInset
      {...workspaceAreaProps("studio", 1)}
      className="@container/project h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <nav aria-label={gt`Studio`} className="flex min-w-0 flex-1 basis-0 items-center text-sm">
          <Button
            size="sm"
            variant="ghost-muted"
            className="@max-[64rem]/project:hidden"
            render={<Link to="/studio" />}
          >{gt`Studio`}</Button>
          <span aria-hidden className="text-icon-muted @max-[64rem]/project:hidden">
            /
          </span>
          {session ? <ProjectSwitcher environmentId={environmentId} session={session} /> : null}
        </nav>
        <span className="@max-[62rem]/project:hidden">{views}</span>
        <div className="flex min-w-0 flex-1 basis-0 items-center justify-end gap-0.5">
          {session && c ? (
            <>
              <CampaignBrief key={campaignId} session={session} />
              <IconAction label={gt`Open library`} onClick={() => setLibrary("media")}>
                <LibraryIcon />
              </IconAction>
              {agent.ensureChat ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-pressed={docked !== null}
                  onClick={() => void toggleChat()}
                >
                  {agent.working ? <Spinner size="sm" aria-hidden /> : <MessageCircleIcon />}
                  <span className="max-xl:sr-only">{gt`Chat`}</span>
                </Button>
              ) : null}
              <Menu>
                <MenuTrigger
                  render={<Button size="icon-sm" variant="ghost-muted" aria-label={gt`More`} />}
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem onClick={() => setLibrary("workflows")}>
                    <BookmarkIcon />
                    {gt`Workflows`}
                  </MenuItem>
                  <MenuItem onClick={() => change({ open: !deck.open })}>
                    <WandIcon />
                    {gt`More tools`}
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      setNodes(!nodes);
                      if (view !== "make" && view !== "ugc") go("make");
                    }}
                  >
                    <WorkflowIcon />
                    {nodes ? gt`Show clips` : gt`Show as nodes`}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    disabled={!c.undo || session.busy}
                    onClick={() => void session.run({ type: "undo", campaignId })}
                  >
                    <Undo2Icon />
                    {gt`Undo`}
                  </MenuItem>
                  <MenuItem
                    disabled={!c.redo || session.busy}
                    onClick={() => void session.run({ type: "redo", campaignId })}
                  >
                    <Redo2Icon />
                    {gt`Redo`}
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </>
          ) : null}
        </div>
      </WorkspacePageHeader>
      <div className="flex shrink-0 justify-center-safe overflow-x-auto border-b p-1 @min-[62rem]/project:hidden">
        {views}
      </div>
      {session && c?.draft.test ? (
        <div className="flex min-w-0 items-center gap-3 border-b bg-muted/40 px-4 py-1.5 text-xs">
          <span className="min-w-0 flex-1 truncate" dir="auto">
            {gt`Testing against ${{ post: control?.name || c.draft.test.variable }}`} ·{" "}
            {c.draft.test.hypothesis}
            {details ? (
              <Tooltip>
                <TooltipTrigger render={<span className="block truncate text-muted-foreground" />}>
                  {details}
                </TooltipTrigger>
                <TooltipPopup>{details}</TooltipPopup>
              </Tooltip>
            ) : null}
          </span>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={session.busy}
            onClick={() =>
              void session
                .edit(
                  { type: "campaign.update", patch: { test: null } },
                  ...c.draft.shots
                    .filter((s) => s.locked)
                    .map((s) => ({ type: "shot.lock" as const, shotId: s.id, locked: false })),
                )
                .then((saved) => {
                  if (saved && post) go("ugc");
                })
            }
          >{gt`End test and unlock`}</Button>
        </div>
      ) : null}
      {studio.error ? (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-1.5 text-sm text-destructive-foreground"
        >
          {studio.error}
          <Button
            size="xs"
            variant="ghost"
            onClick={studio.loading ? studio.refresh : studio.dismiss}
          >
            {studio.loading ? gt`Retry` : gt`Dismiss`}
          </Button>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div
          data-studio-paper=""
          style={theme}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {session && c ? (
            <Suspense fallback={<StudioLoading view="project" label={gt`Opening project…`} />}>
              {post && (requestedTest !== post.id || c.draft.test?.controlReleaseId !== post.id) ? (
                <OpeningTest
                  key={post.id}
                  session={session}
                  releaseId={post.id}
                  back={() => go("cut", post.id)}
                  start={() => requestTest(post.id)}
                />
              ) : view === "board" ? (
                <IdeaBoard
                  session={session}
                  chat={chat}
                  working={agent.working}
                  showChat={showChat}
                  go={go}
                />
              ) : view === "make" || view === "ugc" ? (
                <StudioMake
                  ugc={view === "ugc"}
                  key={campaignId + (refId ?? "")}
                  session={session}
                  initialRef={refId}
                  asked={write}
                  chatting={docked !== null}
                  nodes={nodes}
                  setNodes={setNodes}
                  openLibrary={setLibrary}
                  go={go}
                />
              ) : view === "edit" ? (
                <StudioEditor
                  key={
                    environmentId +
                    ":" +
                    campaignId +
                    ":" +
                    (refId ?? "") +
                    (refId && session.campaign.versions.some((v) => v.id === refId)
                      ? ":loaded"
                      : "")
                  }
                  session={session}
                  reference={refId}
                  openVideo={(id) => go("cut", id)}
                  openEdit={(id) => go("edit", id)}
                />
              ) : view === "cut" ? (
                <StudioCut
                  openEdit={(id) => go("edit", id)}
                  key={campaignId + (refId ?? "")}
                  session={session}
                  initialRef={refId}
                  openBoard={() => go("board")}
                  openShot={(shot) => {
                    void session.run({ type: "view", campaignId, shotId: shot.id });
                    go("make", shot.id);
                  }}
                />
              ) : (
                <div className="min-h-0 flex-1 scrollbar-gutter-both overflow-y-auto">
                  <div className="mx-auto max-w-4xl p-6 text-sm">
                    <StudioResults
                      key={campaignId + (refId ?? "")}
                      session={session}
                      initialRef={refId}
                      openMake={(shotId) => go("make", shotId)}
                      makeMore={(releaseId) => go("ugc", releaseId, "lines")}
                      openVideos={(ref) => go("cut", ref)}
                    />
                  </div>
                </div>
              )}
              {library ? (
                <StudioLibrary session={session} start={library} close={() => setLibrary(null)} />
              ) : null}
            </Suspense>
          ) : studio.loading && !studio.error ? (
            <StudioLoading view="project" label={gt`Opening project…`}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void navigate({ to: "/studio" })}
              >{gt`Back to Studio`}</Button>
            </StudioLoading>
          ) : (
            <div className="m-auto grid justify-items-center gap-3 p-6 text-sm text-muted-foreground">
              {gt`This project is unavailable.`}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void navigate({ to: "/studio" })}
              >{gt`Back to Studio`}</Button>
            </div>
          )}
          {session ? <Tools session={session} /> : null}
        </div>
        {docked ? (
          <StudioChat
            key={docked}
            environmentId={environmentId}
            threadId={docked}
            expand={() => agent.openPage(docked)}
            close={() => setChatting(false)}
          />
        ) : null}
      </div>
    </SidebarInset>
  );
}
