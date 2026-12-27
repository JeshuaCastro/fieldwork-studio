import type { StudioFileAccount, StudioFileService } from "@t3tools/contracts";
import { serviceNames, type LinkedService } from "@t3tools/client-runtime/studio-files";
import { useGT } from "gt-react";
import {
  ApertureIcon,
  CloudIcon,
  ExternalLinkIcon,
  FileUpIcon,
  FilmIcon,
  LibraryIcon,
  ShirtIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { readAppKeys } from "./appKeys";
import { Choice } from "./Choice";
import { BrandLogo } from "./BrandLogo";
import { Activity } from "./StudioLoading";
import type { Session } from "./useStudio";

export function FileMark({ service }: { service: StudioFileService }) {
  if (service === "drive") return <BrandLogo brand="google" />;
  const Icon = {
    dropbox: CloudIcon,
    printful: ShirtIcon,
    commons: LibraryIcon,
    pexels: FilmIcon,
    pixabay: ApertureIcon,
  }[service];
  return <Icon className="size-4 shrink-0" />;
}
const links = {
  pexels: "https://www.pexels.com/api/",
  printful: "https://developers.printful.com/",
  pixabay: "https://pixabay.com/api/docs/",
  drive: "https://console.cloud.google.com/apis/library/drive.googleapis.com",
  dropbox: "https://www.dropbox.com/developers/apps/create",
};
export function FileConnect({
  clientId,
  service,
  account,
  run,
  error,
  configured = false,
  done,
  cancel,
}: {
  clientId: string;
  service: LinkedService;
  account?: StudioFileAccount | undefined;
  configured?: boolean | undefined;
  run: Session["run"];
  error: string | null;
  done: () => void;
  cancel: () => void;
}) {
  const gt = useGT();
  const name = serviceNames[service];
  const drive = service === "drive";
  const printful = service === "printful";
  const keyed = service === "pexels" || service === "pixabay" || printful;
  const [platform, setPlatform] = useState<"sync" | "store">(account?.printful?.platform ?? "sync");
  const [storeId, identify] = useState(account?.printful?.storeId ?? "");
  const [key, enter] = useState("");
  const [secret, setSecret] = useState("");
  const [personal, setPersonal] = useState(account?.personalDrive === true);
  const [ownApp, toggle] = useState(!configured);
  const [waiting, wait] = useState<{ id: string; url: string } | null>(null);
  const [answer, paste] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, report] = useState("");
  const [remove, confirm] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Ignore late browser callbacks after leaving this connection.
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const visit = async (url: string) => {
    try {
      await ensureLocalApi().shell.openExternal(url);
    } catch {
      report(gt`Could not open the browser.`);
    }
  };
  const finish = async () => {
    if (!waiting) return;
    setBusy(true);
    generation.current++;
    const result = await run({ type: "files.finish", attempt: waiting.id, answer: answer.trim() });
    setBusy(false);
    paste("");
    if (result?.id) done();
    else wait(null);
  };
  const submit = async () => {
    const current = ++generation.current;
    report("");
    setBusy(true);
    if (remove && account) {
      const result = await run({ type: "files.remove", clientId, accountId: account.id });
      setBusy(false);
      if (result) done();
      return;
    }
    if (keyed) {
      const result = printful
        ? await run({
            type: "files.printful",
            clientId,
            token: key.trim(),
            store: { platform, ...(storeId.trim() ? { storeId: storeId.trim() } : {}) },
          })
        : await run({ type: "files.key", service, clientId, key: key.trim() });
      if (result?.id) enter("");
      setBusy(false);
      if (result?.id) done();
      return;
    }
    const start = await run({
      type: "files.authorize",
      service,
      clientId,
      personalDrive: personal,
      ...(ownApp ? { app: { id: key.trim(), ...(drive ? { secret: secret.trim() } : {}) } } : {}),
    });
    setBusy(false);
    if (!start?.id || !start.url || current !== generation.current) return;
    wait({ id: start.id, url: start.url });
    setSecret("");
    await visit(start.url);
    if (!drive) return;
    while (generation.current === current) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (generation.current !== current) return;
      const completed = await run({ type: "files.finish", attempt: start.id });
      if (generation.current !== current) return;
      if (!completed) {
        wait(null);
        return;
      }
      if (completed.id) {
        done();
        return;
      }
    }
  };
  const fill = (text: string) => {
    const app = readAppKeys(text);
    if (!app) return false;
    enter(app.id);
    setSecret(app.secret);
    report("");
    return true;
  };
  const explanation = {
    printful: gt`Create a private token for this store with read access to Sync Products (sync_products/read).`,
    drive: gt`Enable the Drive API in Google Cloud and create a Desktop OAuth client. Add its JSON file here.`,
    dropbox: gt`Create a scoped Dropbox app with App folder access. Enable these permissions, then paste the app key.`,
    pixabay: gt`Sign in to Pixabay and copy your API key from the documentation.`,
    pexels: gt`Use your existing Pexels API key. If keys are unavailable, try Wikimedia Commons.`,
  };
  const disabled =
    busy ||
    (!remove && printful && !!storeId.trim() && !/^[1-9][0-9]{0,15}$/u.test(storeId.trim())) ||
    (!remove && (waiting ? !answer.trim() : ownApp && (!key.trim() || (drive && !secret.trim()))));
  const field = printful
    ? gt`Private token`
    : keyed
      ? gt`API key`
      : drive
        ? gt`Client ID`
        : gt`App key`;
  return (
    <form
      className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 text-sm"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!disabled) void (waiting ? finish() : submit());
      }}
    >
      <h3 className="flex min-w-0 items-center gap-2 font-medium">
        <FileMark service={service} />
        {name}
        {account && account.label !== name ? (
          <span dir="auto" className="truncate text-xs text-muted-foreground">
            {account.label}
          </span>
        ) : null}
      </h3>
      {remove ? (
        <p>{gt`Disconnect ${{ name }} from this company? Imported media and uploaded files stay where they are.`}</p>
      ) : waiting ? (
        <>
          <p role="status" className="flex items-center gap-2">
            {drive ? <Activity /> : null}
            {drive
              ? gt`Approve access in your browser. This updates by itself.`
              : gt`Approve access, then paste the code Dropbox shows you.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void visit(waiting.url)}
            >
              {gt`Open the page again`}
              <ExternalLinkIcon />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => copyToClipboard(waiting.url)}
            >
              {isCopied ? gt`Copied` : gt`Copy the link`}
            </Button>
          </div>
          {drive ? (
            <details>
              <summary className="cursor-pointer text-xs text-muted-foreground">{gt`The browser is on another computer`}</summary>
              <Input
                aria-label={gt`Address the browser ended on`}
                placeholder={gt`Address the browser ended on`}
                type="password"
                value={answer}
                onChange={(e) => paste(e.target.value)}
              />
            </details>
          ) : (
            <Input
              aria-label={gt`Dropbox code`}
              placeholder={gt`Dropbox code`}
              type="password"
              dir="ltr"
              value={answer}
              onChange={(e) => paste(e.target.value)}
            />
          )}
        </>
      ) : (
        <>
          {configured && !keyed ? (
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={ownApp} onCheckedChange={(value) => toggle(value)} />
              {gt`Use a different app`}
            </label>
          ) : null}
          {ownApp ? (
            <>
              <div className="grid gap-1 text-xs leading-relaxed text-muted-foreground">
                <p>{explanation[service]}</p>
                {service === "dropbox" ? (
                  <code className="break-words select-text" dir="ltr">
                    account_info.read files.metadata.read files.content.read files.content.write
                  </code>
                ) : null}
                <a
                  href={links[service]}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex w-fit items-center gap-1 font-medium text-foreground underline underline-offset-4"
                >
                  {gt`Open ${{ name }} setup`}
                  <ExternalLinkIcon className="size-3" />
                </a>
              </div>
              {drive ? (
                <>
                  <input
                    type="file"
                    hidden
                    ref={file}
                    accept=".json"
                    onChange={(e) => {
                      const selected = e.currentTarget.files?.[0];
                      e.currentTarget.value = "";
                      if (!selected) return;
                      const bad = () => report(gt`Choose the JSON file for a Google desktop app.`);
                      if (selected.size > 100_000) return bad();
                      void selected.text().then((body) => {
                        if (!fill(body)) bad();
                      }, bad);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => file.current?.click()}
                  >
                    <FileUpIcon />
                    {gt`Choose Google JSON`}
                  </Button>
                </>
              ) : null}
              {printful ? (
                <>
                  <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                    {gt`Store type`}
                    <Choice<"sync" | "store">
                      label={gt`Store type`}
                      value={platform}
                      onChange={setPlatform}
                      options={[
                        { id: "sync", name: gt`Connected store` },
                        { id: "store", name: gt`Manual / API` },
                      ]}
                    />
                  </div>
                  <Input
                    aria-label={gt`Store ID for account tokens`}
                    placeholder={gt`Store ID for account tokens`}
                    value={storeId}
                    dir="ltr"
                    inputMode="numeric"
                    maxLength={16}
                    onChange={(e) => identify(e.target.value)}
                  />
                </>
              ) : null}
              <Input
                aria-label={field}
                placeholder={field}
                type={keyed ? "password" : "text"}
                value={key}
                dir="ltr"
                autoComplete="off"
                onChange={(e) => enter(e.target.value)}
                onPaste={(e) => {
                  if (drive && fill(e.clipboardData.getData("text"))) e.preventDefault();
                }}
              />
              {drive ? (
                <Input
                  aria-label={gt`Client secret`}
                  placeholder={gt`Client secret`}
                  value={secret}
                  type="password"
                  onChange={(e) => setSecret(e.target.value)}
                  dir="ltr"
                />
              ) : null}
            </>
          ) : null}
          {drive ? (
            <div className="grid gap-1 text-xs">
              <label className="flex items-center gap-2">
                <Checkbox checked={personal} onCheckedChange={(value) => setPersonal(value)} />
                {gt`Also read my existing Drive files`}
              </label>
              <p className="text-muted-foreground">
                {personal
                  ? gt`Allows Fieldwork to view and download all your Drive files.`
                  : gt`Access is limited to files created with or shared with this app.`}
              </p>
            </div>
          ) : null}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {printful
              ? gt`Fieldwork reads your products and mockups. Orders, stock and prices stay unchanged.`
              : keyed
                ? gt`Fieldwork checks the key with a search for “city” and stores it on the host.`
                : gt`Files stay in your account until you choose what to import or upload.`}
          </p>
        </>
      )}
      {notice || error ? (
        <p role="alert" className="text-xs break-words text-destructive-foreground">
          {notice || error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {account && !remove && !waiting ? (
          <Button
            type="button"
            size="sm"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => confirm(true)}
          >{gt`Disconnect`}</Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            if (remove) return confirm(false);
            generation.current++;
            if (waiting) void run({ type: "files.cancel", attempt: waiting.id });
            cancel();
          }}
        >{gt`Cancel`}</Button>
        {!waiting || !drive || answer ? (
          <Button
            size="sm"
            type="submit"
            variant={remove ? "destructive" : "send"}
            disabled={disabled}
          >
            {busy ? <Activity /> : null}
            {remove
              ? gt`Disconnect`
              : waiting
                ? gt`Finish sign-in`
                : keyed
                  ? gt`Connect`
                  : gt`Sign in`}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
