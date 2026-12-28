import type {
  EnvironmentId,
  StudioChannelAccount,
  StudioCommand,
  StudioCommandResult,
  StudioPostingChannel,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CopyIcon, ExternalLinkIcon, FileUpIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { useEnvironmentQuery, useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { BrandLogo } from "./BrandLogo";
import { readAppKeys } from "./appKeys";
import { ImportButton } from "./StudioMedia";
import { useFileDrop } from "./useFileDrop";
import { cn } from "../../lib/utils";
import { Activity } from "./StudioLoading";
import { useChannels } from "./studioNames";

const LINK =
  "inline-flex items-center gap-1 text-foreground underline decoration-border underline-offset-4 hover:decoration-current";

function CopyLine({ text }: { text: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <span className="flex min-w-0 items-center gap-1">
      <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1 text-xs" dir="ltr">
        {text}
      </code>
      <Button type="button" size="sm" variant="ghost" onClick={() => copyToClipboard(text)}>
        <CopyIcon />
        {isCopied ? gt`Copied` : gt`Copy`}
      </Button>
    </span>
  );
}

/** What each platform's developer page needs, in the order it asks. */
function AppSteps({ channel }: { channel: StudioPostingChannel }) {
  const gt = useGT();
  const guide = {
    tiktok: {
      url: "https://developers.tiktok.com/apps/",
      name: "TikTok for Developers",
      steps: [
        gt`Create an app and add Login Kit for Desktop and Content Posting API with Direct Post on.`,
        gt`Add this redirect address.`,
        gt`Add these scopes.`,
      ],
      lines: ["", "http://127.0.0.1:*/callback/", "user.info.basic,video.publish,video.list"],
      note: gt`Until TikTok has reviewed your app, it only posts videos that you alone can see.`,
    },
    youtube: {
      url: "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
      name: "Google Cloud",
      steps: [
        gt`Create a project and turn on YouTube Data API v3.`,
        gt`Set up the consent screen and add yourself as a test user.`,
        gt`Under Credentials, create an OAuth client of the type Desktop app.`,
      ],
      lines: ["", "", ""],
      note: gt`While your Google app is in testing, you sign in again every 7 days, and YouTube can keep uploads private.`,
    },
    instagram: {
      url: "https://business.facebook.com/latest/settings/system_users",
      name: "Meta Business settings",
      steps: [
        gt`Use a professional profile that is linked to a Facebook page.`,
        gt`Add a system user and give it that page and profile.`,
        gt`Make a token for it with these permissions.`,
      ],
      lines: [
        "",
        "",
        "instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list,pages_read_engagement",
      ],
      note: gt`Add ads_read as well and the same token can read your Meta ad results.`,
    },
    facebook: {
      url: "https://business.facebook.com/latest/settings/system_users",
      name: "Meta Business settings",
      steps: [
        gt`Add a system user and let it create content on your Page.`,
        gt`Make a token for it with these permissions.`,
      ],
      lines: [
        "",
        "pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement,read_insights",
      ],
      note: gt`Videos go out as reels of 3 to 90 seconds.`,
    },
  }[channel];
  return (
    <div className="grid gap-2">
      <a
        className={LINK + " justify-self-start"}
        href={guide.url}
        target="_blank"
        rel="noreferrer noopener"
      >
        {gt`Open ${{ site: guide.name }}`}
        <ExternalLinkIcon className="size-3" />
      </a>
      <ol className="grid list-decimal gap-2 ps-4">
        {guide.steps.map((step, index) => (
          <li key={step}>
            <span className="grid gap-1">
              {step}
              {guide.lines[index] ? <CopyLine text={guide.lines[index]} /> : null}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">{guide.note}</p>
    </div>
  );
}

/** Signs in to the profile a company posts from, through the person's own app or token. */
export function ChannelConnect({
  environmentId,
  clientId,
  channel,
  account,
  run,
  error,
  close,
}: {
  environmentId: EnvironmentId;
  clientId: string;
  channel: StudioPostingChannel;
  /** Already connected, to sign in again or leave. */
  account?: StudioChannelAccount | undefined;
  run: (input: StudioCommand) => Promise<StudioCommandResult | null>;
  error: string | null;
  /** With the profile that was connected, if one was. */
  close: (connected?: string) => void;
}) {
  const gt = useGT();
  const name = useChannels().find((item) => item.id === channel)?.name ?? "";
  const token = channel === "instagram" || channel === "facebook";
  const instagram = useEnvironmentQueryData(
    channel === "facebook" ? serverEnvironment.studioOverview({ environmentId, input: {} }) : null,
  )?.channels?.find((item) => item.clientId === clientId && item.channel === "instagram");
  const apps = useEnvironmentQuery(
    token
      ? null
      : serverEnvironment.studioFreshLook({ environmentId, input: { type: "channel.apps" } }),
  );
  const saved = apps.data?.channelApps?.includes(channel) ?? false;
  const [replacing, replace] = useState(false);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [choices, choose] = useState<StudioCommandResult["channelChoices"]>();
  const [waiting, wait] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [address, paste] = useState("");
  const [problem, report] = useState("");
  const attempt = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop checking the browser sign-in when this form closes.
  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );
  const asksForApp = !token && (!saved || replacing);
  /** Fills both boxes when a paste or a file holds both. */
  const fill = (text: string) => {
    const keys = readAppKeys(text);
    if (!keys) return false;
    setId(keys.id);
    setSecret(keys.secret);
    return true;
  };
  const visit = async (url: string) => {
    report("");
    try {
      await ensureLocalApi().shell.openExternal(url);
    } catch {
      report(gt`Could not open the browser.`);
    }
  };
  const signIn = async () => {
    if (channel === "instagram" || channel === "facebook") return;
    const current = ++attempt.current;
    const started = await run({
      type: "channel.authorize",
      clientId,
      channel,
      ...(asksForApp ? { app: { id: id.trim(), secret: secret.trim() } } : {}),
    });
    if (!started?.id || !started.url || current !== attempt.current) return;
    setSecret("");
    wait({ id: started.id, url: started.url });
    await visit(started.url);
    while (current === attempt.current) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      if (current !== attempt.current) return;
      const result = await run({ type: "channel.finish", attempt: started.id });
      if (current !== attempt.current) return;
      if (!result) break;
      if (result.id) return close(result.id);
    }
    if (current === attempt.current) wait(null);
  };
  const connectToken = async (accountId?: string) => {
    if (channel !== "instagram" && channel !== "facebook") return;
    const result = await run({
      type: "channel.token",
      clientId,
      channel,
      ...(secret.trim() ? { token: secret.trim() } : {}),
      ...(accountId ? { accountId } : {}),
    });
    if (result?.id) return close(result.id);
    choose(result?.channelChoices);
  };
  const submit = async () => {
    report("");
    setBusy(true);
    await (token ? connectToken() : signIn());
    setBusy(false);
  };
  const finishByHand = async () => {
    if (!waiting) return;
    attempt.current++;
    const result = await run({
      type: "channel.finish",
      attempt: waiting.id,
      callbackUrl: address.trim(),
    });
    if (result?.id) close(result.id);
    else wait(null);
  };
  const drop = useFileDrop(([file]) => {
    if (asksForApp && file && file.size < 100_000) void file.text().then(fill);
  });
  const shown = problem || error || apps.error;
  return (
    <form
      {...drop.handlers}
      className={cn("grid gap-3 rounded-xl border p-4 text-sm", drop.over && "bg-accent")}
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        void (waiting ? finishByHand() : submit());
      }}
    >
      <span className="flex items-center gap-2 font-medium">
        <BrandLogo brand={channel} />
        {account
          ? gt`${{ channel: name }} · ${{ name: account.name }}`
          : gt`Connect ${{ channel: name }}`}
      </span>
      {account?.statusDetail ? <p role="alert">{account.statusDetail}</p> : null}
      {waiting ? (
        <>
          <p role="status" className="flex items-center gap-2">
            <Activity />
            {gt`Approve access in your browser. This updates by itself.`}
          </p>
          <details>
            <summary className="cursor-pointer text-muted-foreground">{gt`The browser is on another computer`}</summary>
            <div className="mt-2 flex gap-2">
              <Input
                aria-label={gt`Address the browser ended on`}
                placeholder={gt`Address the browser ended on`}
                dir="ltr"
                value={address}
                onChange={(event) => paste(event.target.value)}
              />
              <Button
                type="submit"
                variant="outline"
                disabled={!address.trim()}
              >{gt`Finish`}</Button>
            </div>
          </details>
        </>
      ) : token ? (
        <>
          {instagram ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 py-2 ps-3 pe-2">
              <span className="min-w-0 flex-1">{gt`${{ name: instagram.name }} is already connected with a Meta token.`}</span>
              <Button
                type="button"
                size="sm"
                variant="send"
                disabled={busy || !!secret.trim()}
                onClick={() => void submit()}
              >{gt`Use it for Facebook`}</Button>
            </div>
          ) : null}
          <AppSteps channel={channel} />
          <Input
            type="password"
            autoComplete="new-password"
            required
            aria-label={gt`Access token`}
            placeholder={instagram ? gt`Or paste another access token` : gt`Access token`}
            value={secret}
            onChange={(event) => {
              setSecret(event.target.value);
              choose(undefined);
            }}
          />
          {choices ? (
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label={gt`Profile`}
            >
              {choices.map((item) => (
                <Button
                  key={item.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void connectToken(item.id)}
                >
                  {item.name}
                </Button>
              ))}
            </div>
          ) : null}
        </>
      ) : asksForApp ? (
        <>
          <AppSteps channel={channel} />
          {channel === "youtube" ? (
            <ImportButton
              size="default"
              variant="outline"
              label={gt`Choose the client file you downloaded`}
              accept=".json,application/json"
              disabled={busy}
              onFile={(file) => void file.text().then(fill)}
            >
              <FileUpIcon />
              {gt`Choose the client file you downloaded`}
            </ImportButton>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <span className="min-w-40 flex-1">
              <Input
                required
                onPaste={(event) => {
                  if (fill(event.clipboardData.getData("text"))) event.preventDefault();
                }}
                dir="ltr"
                spellCheck={false}
                aria-label={channel === "tiktok" ? gt`Client key` : gt`Client ID`}
                placeholder={channel === "tiktok" ? gt`Client key` : gt`Client ID`}
                value={id}
                onChange={(event) => setId(event.target.value)}
              />
            </span>
            <span className="min-w-40 flex-1">
              <Input
                required
                type="password"
                autoComplete="new-password"
                aria-label={gt`Client secret`}
                placeholder={gt`Client secret`}
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
              />
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {gt`Pasting both at once fills both. You only do this once.`}
          </p>
        </>
      ) : (
        <p className="text-muted-foreground">
          {gt`Uses the app you already added.`}{" "}
          <button type="button" className={LINK} onClick={() => replace(true)}>
            {gt`Change it`}
          </button>
        </p>
      )}
      {shown ? (
        <p role="alert" className="text-destructive-foreground">
          {shown}
        </p>
      ) : null}
      <div className="flex justify-end gap-1">
        {account ? (
          <span className="me-auto">
            <Button
              type="button"
              variant="ghost-destructive"
              onClick={() =>
                void run({ type: "channel.remove", channelId: account.id }).then((result) => {
                  if (result) close();
                })
              }
            >{gt`Disconnect`}</Button>
          </span>
        ) : null}
        <Button type="button" variant="ghost" onClick={() => close()}>{gt`Cancel`}</Button>
        {waiting ? (
          <Button type="button" variant="outline" onClick={() => void visit(waiting.url)}>
            {gt`Open the browser again`}
          </Button>
        ) : (
          <Button
            variant="send"
            type="submit"
            disabled={
              busy ||
              (!token && !apps.data) ||
              ((token || asksForApp) && !secret.trim()) ||
              (asksForApp && !id.trim())
            }
          >
            {busy ? <Activity /> : null}
            {token ? gt`Connect` : gt`Continue with ${{ channel: name }}`}
          </Button>
        )}
      </div>
    </form>
  );
}
