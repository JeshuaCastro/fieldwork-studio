import {
  REVIEW_NOTE_MAX_LENGTH,
  type StudioReviewAnswer,
  type StudioReviewPage,
  type StudioReviewPageNote,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ClockIcon, MessageSquareIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { useDifferenceText } from "../studio/studioNames";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import {
  answerReview,
  loadReview,
  openReview,
  reviewVideoUrl,
  takeReviewEntry,
  type ReviewAnswered,
  type ReviewProblem,
} from "./reviewLink";

type Item = StudioReviewPage["items"][number];

const NAME_KEY = "fieldwork:reviewer-name";
const savedName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
};
const saveName = (name: string) => {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {}
};

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const statusOf = (item: Item) =>
  item.answers.some((answer) => answer.decision === "changes")
    ? "changes"
    : item.answers.length > 0
      ? "approved"
      : "waiting";

/** What an outside reviewer sees: the videos sent to them, and nothing else of the workspace. */
export function ReviewPage() {
  const gt = useGT();
  const [{ credential, linkId }] = useState(takeReviewEntry);
  const [page, setPage] = useState<StudioReviewPage | null>(null);
  const [problem, setProblem] = useState<ReviewProblem | null>(linkId ? null : "closed");
  const take = (result: ReviewAnswered) => {
    if ("page" in result) {
      setPage(result.page);
      setProblem(null);
      document.title = result.page.title;
      return true;
    }
    setProblem(result.problem);
    return false;
  };
  const load = useStableCallback(async () => {
    if (!linkId) return;
    const refused = credential && page === null ? await openReview(credential) : null;
    const result = refused ? { problem: refused } : await loadReview(linkId);
    // Losing the connection for a moment does not take away what is already on screen.
    if ("page" in result || result.problem === "closed" || page === null) take(result);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the review from the server, again when the reader comes back to the tab, and follows another link pasted into it
  useEffect(() => {
    void load();
    const onFocus = () => void load();
    const onHashChange = () => {
      if (window.location.hash !== "") window.location.reload();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [load]);

  if (problem === "closed" || linkId === null)
    return (
      <Notice>
        <p className="font-medium">{gt`This link is closed`}</p>
        <p className="text-muted-foreground">{gt`Ask whoever sent it for a new one.`}</p>
      </Notice>
    );
  if (page === null)
    return (
      <Notice>
        {problem ? (
          <>
            <p className="font-medium">{gt`The videos did not load`}</p>
            <Button variant="outline" onClick={() => void load()}>{gt`Try again`}</Button>
          </>
        ) : (
          <Spinner />
        )}
      </Notice>
    );
  return (
    <Review
      page={page}
      linkId={linkId}
      problem={problem}
      answer={async (answer) => {
        const result = await answerReview(linkId, answer);
        // The old video is gone from the page the moment a newer one is there.
        if ("problem" in result && result.problem === "stale") take(await loadReview(linkId));
        return take(result);
      }}
    />
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid h-dvh place-content-center justify-items-center gap-3 bg-background p-6 text-center text-sm text-foreground">
      {children}
    </div>
  );
}

function Review({
  page,
  linkId,
  problem,
  answer,
}: {
  page: StudioReviewPage;
  linkId: string;
  problem: ReviewProblem | null;
  answer: (answer: StudioReviewAnswer) => Promise<boolean>;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState<string | null>(
    () => page.items.find((item) => statusOf(item) === "waiting")?.id ?? null,
  );
  const item = page.items.find((candidate) => candidate.id === picked) ?? page.items[0];
  const done = page.items.filter((candidate) => statusOf(candidate) === "approved").length;
  const names = {
    approved: gt`Approved`,
    changes: gt`Changes asked for`,
    waiting: gt`Not answered`,
  };
  return (
    <div className="h-dvh overflow-y-auto scrollbar-gutter-both bg-background text-sm text-foreground">
      <main className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-5 px-4 py-6">
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-lg font-semibold">{page.title}</h1>
          <span className="text-muted-foreground">{page.clientName}</span>
          {page.canApprove && page.items.length > 1 ? (
            <span className="ms-auto text-muted-foreground tabular-nums">
              {gt`${done} of ${page.items.length} approved`}
            </span>
          ) : null}
        </header>
        {page.items.length > 1 ? (
          <nav aria-label={gt`Videos`} className="flex gap-2 overflow-x-auto pb-1">
            {page.items.map((candidate) => {
              const status = statusOf(candidate);
              return (
                <button
                  key={candidate.id}
                  type="button"
                  aria-pressed={candidate === item}
                  onClick={() => setPicked(candidate.id)}
                  className={cn(
                    "flex max-w-56 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    candidate === item ? "border-foreground" : "text-muted-foreground",
                  )}
                >
                  {status === "approved" ? (
                    <CheckIcon className="size-3.5 shrink-0 text-success" aria-hidden />
                  ) : status === "changes" ? (
                    <MessageSquareIcon className="size-3.5 shrink-0" aria-hidden />
                  ) : null}
                  <span className="truncate">{candidate.name}</span>
                  <span className="sr-only">{names[status]}</span>
                </button>
              );
            })}
          </nav>
        ) : null}
        {item ? (
          <ReviewItem
            key={item.id}
            item={item}
            linkId={linkId}
            canApprove={page.canApprove}
            problem={problem}
            answer={answer}
          />
        ) : (
          <p className="py-20 text-center text-muted-foreground">{gt`Nothing to watch yet.`}</p>
        )}
      </main>
    </div>
  );
}

function ReviewItem({
  item,
  linkId,
  canApprove,
  problem,
  answer,
}: {
  item: Item;
  linkId: string;
  canApprove: boolean;
  problem: ReviewProblem | null;
  answer: (answer: StudioReviewAnswer) => Promise<boolean>;
}) {
  const gt = useGT();
  const describe = useDifferenceText();
  const nameId = useId();
  const video = useRef<HTMLVideoElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [before, setBefore] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [name, setName] = useState(savedName);
  const [sending, setSending] = useState(false);
  const mine = item.answers.find((entry) => entry.mine);
  const shown = before && item.before ? item.before.id : item.id;
  const notes = before && item.before ? item.before.notes : item.notes;
  const seek = (seconds: number) => {
    const player = video.current;
    if (!player) return;
    player.pause();
    player.currentTime = seconds;
  };
  const send = async (decision: "approved" | "changes" | "withdrawn" | null) => {
    const person = name.trim();
    if (sending) return;
    if (!person) return nameInput.current?.focus();
    saveName(person);
    setSending(true);
    const base = { itemId: item.id, name: person };
    const written = text.trim();
    // The note goes first, so a request for changes never arrives without its reason.
    let sent = true;
    if (written && decision !== "withdrawn") {
      sent = await answer({ type: "note", ...base, atSeconds: at, text: written });
      if (sent) {
        setText("");
        setAt(null);
      }
    }
    if (sent && decision) await answer({ type: "decision", ...base, decision });
    setSending(false);
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="grid grid-cols-[minmax(0,1fr)] content-start gap-3">
        {item.before ? (
          <ToggleGroup
            aria-label={gt`Version`}
            value={[before ? "before" : "after"]}
            onValueChange={([value]) => {
              if (value) setBefore(value === "before");
            }}
          >
            <ToggleGroupItem value="before">{gt`Before`}</ToggleGroupItem>
            <ToggleGroupItem value="after">{gt`Now`}</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
        <video
          key={shown}
          ref={video}
          src={reviewVideoUrl(linkId, shown)}
          controls
          playsInline
          preload="metadata"
          aria-label={item.name}
          className="max-h-[70dvh] w-full rounded-xl bg-black"
          style={
            item.width && item.height
              ? { aspectRatio: `${item.width} / ${item.height}` }
              : undefined
          }
        />
        {item.changes.length > 0 ? (
          <div className="grid gap-1">
            <h2 className="font-medium">{gt`What changed`}</h2>
            <ul className="grid gap-1">
              {item.changes.map((change) => (
                <li
                  key={[change.field, change.shot, change.from, change.to].join("\n")}
                  className="flex items-baseline gap-2"
                >
                  {change.atSeconds === null ? null : (
                    <TimeButton seconds={change.atSeconds} seek={seek} />
                  )}
                  <span className="min-w-0 break-words" dir="auto">
                    {[change.shot, describe(change)].filter(Boolean).join(" · ")}
                    {change.reported ? (
                      <span className="text-muted-foreground">{" · " + gt`not checked`}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {item.caption || item.landingUrl ? (
          <div className="grid gap-1 rounded-lg bg-muted/50 p-3">
            <h2 className="text-xs text-muted-foreground">{gt`Posted with it`}</h2>
            {item.caption ? (
              <p className="break-words whitespace-pre-wrap" dir="auto">
                {item.caption}
              </p>
            ) : null}
            {item.landingUrl ? (
              <a
                href={item.landingUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="truncate underline underline-offset-2"
              >
                {item.landingUrl}
              </a>
            ) : null}
          </div>
        ) : null}
      </section>
      <section className="grid content-start gap-4">
        <ul className="grid gap-3" aria-label={gt`Notes`}>
          {notes.map((note) => (
            <Note key={note.id} note={note} seek={seek} />
          ))}
        </ul>
        {before ? null : (
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim()) void send(null);
            }}
          >
            <Textarea
              rows={3}
              maxLength={REVIEW_NOTE_MAX_LENGTH}
              aria-label={gt`Note`}
              placeholder={gt`Add a note`}
              value={text}
              onChange={(event) => {
                if (text === "" && at === null) setAt(video.current?.currentTime ?? null);
                setText(event.target.value);
              }}
            />
            {text && at !== null ? (
              <Button
                size="sm"
                variant="ghost-muted"
                className="justify-self-start"
                aria-label={gt`At ${clock(at)}. Make it about the whole video.`}
                onClick={() => setAt(null)}
              >
                <ClockIcon />
                {clock(at)}
              </Button>
            ) : null}
            <label htmlFor={nameId} className="sr-only">{gt`Your name`}</label>
            <Input
              ref={nameInput}
              id={nameId}
              required
              maxLength={40}
              autoComplete="name"
              placeholder={gt`Your name`}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            {problem === "stale" ? (
              <p role="alert">{gt`A newer video is here. Watch that one first.`}</p>
            ) : problem ? (
              <p role="alert" className="text-destructive-foreground">
                {gt`That did not send. Try again.`}
              </p>
            ) : null}
            {canApprove && mine ? (
              <div className="flex items-center gap-2">
                <span className="font-medium">
                  {mine.decision === "approved" ? gt`You approved this` : gt`You asked for changes`}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={sending}
                  onClick={() => void send("withdrawn")}
                >{gt`Undo`}</Button>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {text.trim() ? (
                <Button type="submit" variant="outline" disabled={sending}>{gt`Send note`}</Button>
              ) : null}
              {canApprove && mine?.decision !== "changes" ? (
                <Button variant="outline" disabled={sending} onClick={() => void send("changes")}>
                  {gt`Ask for changes`}
                </Button>
              ) : null}
              {canApprove && mine?.decision !== "approved" ? (
                <Button disabled={sending} onClick={() => void send("approved")}>
                  <CheckIcon />
                  {gt`Approve`}
                </Button>
              ) : null}
            </div>
            {canApprove ? (
              <p className="text-xs text-muted-foreground">
                {gt`Approving covers this video with the text and link shown here.`}
              </p>
            ) : null}
          </form>
        )}
        {item.answers
          .filter((entry) => !entry.mine)
          .map((entry) => (
            <p key={entry.name + entry.at} className="text-muted-foreground">
              {entry.decision === "approved"
                ? gt`${entry.name} approved this`
                : gt`${entry.name} asked for changes`}
            </p>
          ))}
      </section>
    </div>
  );
}

function TimeButton({ seconds, seek }: { seconds: number; seek: (seconds: number) => void }) {
  return (
    <button
      type="button"
      onClick={() => seek(seconds)}
      className="shrink-0 cursor-pointer rounded text-muted-foreground tabular-nums underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {clock(seconds)}
    </button>
  );
}

function Note({ note, seek }: { note: StudioReviewPageNote; seek: (seconds: number) => void }) {
  const gt = useGT();
  return (
    <li className="grid gap-1">
      <div className="flex items-baseline gap-2">
        <span className="font-medium">{note.name}</span>
        {note.atSeconds === null ? null : <TimeButton seconds={note.atSeconds} seek={seek} />}
        {note.state === "open" ? null : (
          <span className="text-muted-foreground">
            {note.state === "done" ? gt`Done` : gt`Not changing`}
          </span>
        )}
      </div>
      <p className="break-words whitespace-pre-wrap" dir="auto">
        {note.text}
      </p>
      {note.reply ? (
        <p
          className="border-s-2 ps-3 break-words whitespace-pre-wrap text-muted-foreground"
          dir="auto"
        >
          {note.reply}
        </p>
      ) : null}
    </li>
  );
}
