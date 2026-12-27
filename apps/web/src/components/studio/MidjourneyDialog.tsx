import type { DesktopMidjourneyPage } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { IconAction } from "./IconAction";
import { useMidjourneyStore, type MidjourneyVisit } from "./midjourneyStore";
import { Activity } from "./StudioLoading";

const MIDJOURNEY = "Midjourney";

interface Page extends HTMLElement {
  goBack: () => void;
  reload: () => void;
}

function Visit({ visit }: { visit: MidjourneyVisit }) {
  const gt = useGT();
  const bridge = window.desktopBridge?.midjourney;
  const { pictures, add, remove, use, close } = useMidjourneyStore();
  const [current, choose] = useState(visit.first ?? visit.asks[0]?.id ?? "");
  const ask = visit.asks.find(({ id }) => id === current);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [page, setPage] = useState<DesktopMidjourneyPage | null>(null);
  const [host, setHost] = useState("");
  const [failed, setFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const webview = useRef<Page | null>(null);

  const arrive = useEffectEvent((file: File) => add(file, current));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opens the desktop app's Midjourney page and listens for what is downloaded in it.
  useEffect(() => {
    if (!bridge) return;
    let gone = false;
    void bridge.open().then(
      (opened) => {
        if (!gone) setPage(opened);
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    const stop = bridge.onPicture(({ name, type, data }) =>
      arrive(new File([new Uint8Array(data)], name, { type })),
    );
    return () => {
      gone = true;
      stop();
    };
  }, [bridge]);
  // The first prompt is what someone came with, so it is ready to paste when the page is.
  const copyFirst = useEffectEvent(() => {
    if (ask) copyToClipboard(ask.prompt);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Puts the prompt on the clipboard once, for the page that just opened.
  useEffect(() => copyFirst(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The embedded page reports a failed load only as an event on its element.
  useEffect(() => {
    const element = webview.current;
    if (!page || !element) return;
    const fail = (event: Event) => {
      const { errorCode, isMainFrame } = event as Event & {
        errorCode?: number;
        isMainFrame?: boolean;
      };
      // -3 is a load that another one replaced.
      if (isMainFrame && errorCode !== -3) setFailed(true);
    };
    const start = (event: Event) => {
      setFailed(false);
      setHost(URL.parse((event as Event & { url?: string }).url ?? "")?.host ?? "");
    };
    element.addEventListener("did-fail-load", fail);
    element.addEventListener("did-navigate", start);
    return () => {
      element.removeEventListener("did-fail-load", fail);
      element.removeEventListener("did-navigate", start);
    };
  }, [page]);

  return (
    <div className="grid h-[72vh] min-h-96 gap-4 text-sm md:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border bg-muted">
        <div className="flex shrink-0 items-center gap-0.5 border-b bg-background p-1">
          <IconAction label={gt`Back`} size="icon-xs" onClick={() => webview.current?.goBack()}>
            <ArrowLeftIcon />
          </IconAction>
          <IconAction label={gt`Reload`} size="icon-xs" onClick={() => webview.current?.reload()}>
            <RotateCwIcon />
          </IconAction>
          <span className="truncate px-1 text-xs text-muted-foreground">{host}</span>
          <span className="ms-auto">
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={leaving || !page}
              onClick={() => {
                setLeaving(true);
                void bridge
                  ?.signOut()
                  .then(() => webview.current?.reload())
                  .finally(() => setLeaving(false));
              }}
            >
              {gt`Sign out`}
            </Button>
          </span>
        </div>
        {page ? (
          <webview
            ref={(element) => {
              webview.current = element as Page | null;
            }}
            // Signing in opens a window. React drops boolean values for unknown attributes.
            {...({ allowpopups: "true" } as unknown as { readonly allowpopups?: boolean })}
            src={page.url}
            partition={page.partition}
            className="flex min-h-0 flex-1 bg-white"
          />
        ) : failed ? null : (
          <span className="m-auto">
            <Activity />
          </span>
        )}
        {failed ? (
          <p
            role="alert"
            className="absolute inset-x-0 top-1/2 px-6 text-center text-muted-foreground"
          >
            {gt`Midjourney did not load. Check your connection and reload.`}
          </p>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
        {ask ? (
          <div className="grid gap-2">
            {visit.asks.length > 1 ? (
              <ToggleGroup
                aria-label={gt`Sheet`}
                size="sm"
                value={[ask.id]}
                onValueChange={([next]) => {
                  const chosen = visit.asks.find(({ id }) => id === next);
                  if (!chosen) return;
                  choose(chosen.id);
                  copyToClipboard(chosen.prompt);
                }}
              >
                {visit.asks.map(({ id, name }) => (
                  <ToggleGroupItem key={id} value={id}>
                    {name}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            ) : null}
            <p className="max-h-36 overflow-y-auto rounded-xl border bg-card p-3 text-xs leading-relaxed select-text">
              {ask.prompt}
            </p>
            <Button size="sm" variant="outline" onClick={() => copyToClipboard(ask.prompt)}>
              {isCopied ? <CheckIcon /> : <CopyIcon />}
              {isCopied ? gt`Copied, now paste it` : gt`Copy the prompt`}
            </Button>
          </div>
        ) : null}
        {ask ? (
          <ol className="grid list-decimal gap-1.5 ps-4 text-xs text-muted-foreground">
            <li>{gt`Paste the prompt into Midjourney and press Enter.`}</li>
            {current !== visit.asks[0]?.id ? (
              <li>{gt`Add your full length picture there as a reference, so the face stays the same.`}</li>
            ) : null}
            <li>{gt`Open the picture you like and download it. It appears here.`}</li>
          </ol>
        ) : (
          <p className="text-muted-foreground">
            {gt`Sign in, or look for something you made before. What you download waits here until you use it for a person, a product or an image.`}
          </p>
        )}
        {pictures.length > 0 ? (
          <ul className="grid grid-cols-2 gap-2" aria-label={gt`Downloaded`}>
            {pictures.map((picture) => (
              <li key={picture.url} className="group/picture relative">
                <img
                  src={picture.url}
                  alt={picture.file.name}
                  className="aspect-[3/2] w-full rounded-lg border object-cover"
                />
                <span className="absolute end-1 top-1 rounded-full bg-background shadow-sm">
                  <IconAction
                    label={gt`Remove`}
                    size="icon-xs-pill"
                    onClick={() => remove(picture)}
                  >
                    <XIcon />
                  </IconAction>
                </span>
                {visit.take ? null : (
                  <Button
                    size="xs"
                    variant="ghost"
                    render={<a href={picture.url} download={picture.file.name} />}
                  >
                    <DownloadIcon />
                    {gt`Save`}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-auto grid gap-2">
          {visit.take ? (
            <Button variant="send" disabled={pictures.length === 0} onClick={use}>
              <CheckIcon />
              {pictures.length > 1
                ? gt`Use ${{ count: pictures.length }} pictures`
                : gt`Use the picture`}
            </Button>
          ) : (
            <Button variant="outline" onClick={close}>{gt`Done`}</Button>
          )}
          <p className="text-xs text-muted-foreground">
            {gt`You generate here with your own account. Midjourney does not allow apps to do it for you, so Fieldwork and its agents never touch this page.`}
          </p>
        </div>
      </div>
    </div>
  );
}

/** Midjourney beside what it is needed for. Downloads land in the app instead of a folder. */
export default function MidjourneyDialog() {
  const gt = useGT();
  const { visit, close } = useMidjourneyStore();
  return (
    <Dialog
      open={visit !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-7xl">
        <DialogHeader>
          <DialogTitle>{MIDJOURNEY}</DialogTitle>
          <DialogDescription>
            {gt`Sign in once. The sign-in stays on this computer.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>{visit ? <Visit visit={visit} /> : null}</DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
