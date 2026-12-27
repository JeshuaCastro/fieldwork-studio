import type { StudioToolCall, StudioToolProposal } from "@t3tools/contracts";
import { libraryIds, toolTitle, type ToolObject } from "@t3tools/shared/studio/toolCatalog";
import { useGT } from "gt-react";
import {
  CircleAlertIcon,
  CoinsIcon,
  ExternalLinkIcon,
  PencilIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { AssetActions } from "./AssetActions";
import { ProviderMark } from "./BrandLogo";
import { IconAction } from "./IconAction";
import { Frame, shapeOf } from "./StudioMedia";
import { ConfirmStrip, useToolRequest } from "./ToolRequest";
import { requestOf, useToolDeck } from "./useToolDeck";
import type { Session } from "./useStudio";

const HOSTS: Readonly<Record<string, string>> = {
  "elevenlabs.io": "ElevenLabs",
  "higgsfield.ai": "Higgsfield",
  "artlist.io": "Artlist",
  "fuser.studio": "Fuser",
};

/** The words of an answer without its markup, and without links that already have a button. */
const plainWords = (text: string, links: ReadonlyArray<string>) =>
  text
    .replace(/!?\[([^\]]*)\]\((\S+?)\)/gu, (_, name: string, url: string) =>
      links.includes(url) ? "" : name,
    )
    .replace(/(\*\*|__|`)(.+?)\1/gu, "$2")
    .replace(/^#{1,6}\s+/gmu, "")
    .split("\n")
    .filter((line) => !links.includes(line.trim()))
    .join("\n")
    .trim();

/** What a tool said, apart from the files it made. */
export function AnswerParts({
  facts,
  text,
  links,
}: Pick<StudioToolCall, "facts" | "text" | "links">) {
  const gt = useGT();
  const words = plainWords(text, links);
  return (
    <>
      {facts.length > 0 ? (
        <dl className="flex flex-wrap gap-x-5 gap-y-2">
          {facts.map(({ label, value }) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums" dir="auto">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {words ? (
        <p className="max-h-60 overflow-y-auto whitespace-pre-wrap select-text" dir="auto">
          {words}
        </p>
      ) : null}
      {links.length > 0 ? (
        <span className="flex flex-wrap gap-1">
          {links.map((link) => {
            const host = URL.parse(link)?.hostname.replace(/^(?:www|app)\./u, "") ?? "";
            const name = HOSTS[host] ?? host;
            return (
              <Button
                key={link}
                size="xs"
                variant="outline"
                onClick={() => void ensureLocalApi().shell.openExternal(link)}
              >
                <ExternalLinkIcon />
                {gt`Open in ${{ name }}`}
              </Button>
            );
          })}
        </span>
      ) : null}
    </>
  );
}

/** The words of a request, wherever the tool keeps them. */
const wordsOf = (args: ToolObject): string => {
  const found: Array<string> = [];
  const visit = (value: unknown, key: string) => {
    if (typeof value === "string") {
      if (/prompt|text|script|lyrics|query|description|message/iu.test(key)) found.push(value);
    } else if (typeof value === "object" && value !== null && !Array.isArray(value))
      for (const [name, child] of Object.entries(value)) visit(child, name);
  };
  visit(args, "");
  return found[0] ?? "";
};

function Inputs({ session, args }: { session: Session; args: ToolObject }) {
  const { campaign: c, environmentId } = session;
  const files = libraryIds(args).flatMap((id) => c.assets.find((asset) => asset.id === id) ?? []);
  return files.length === 0 ? null : (
    <span className="flex gap-1">
      {files.slice(0, 6).map((asset) => (
        <span
          key={asset.id}
          role="img"
          aria-label={asset.name}
          className="size-10 overflow-hidden rounded-md bg-muted"
        >
          <Frame environmentId={environmentId} asset={asset} thumbnail />
        </span>
      ))}
    </span>
  );
}

/** One request and what came of it. */
export function CallCard({ session, call }: { session: Session; call: StudioToolCall }) {
  const gt = useGT();
  const { campaign: c, environmentId, run, busy } = session;
  const { openTool } = useToolDeck(c.id);
  const working = call.state === "sending" || call.state === "working";
  const wrong = call.state === "failed" || call.state === "uncertain";
  const assets = call.assetIds.flatMap((id) => c.assets.find((asset) => asset.id === id) ?? []);
  const sounds = assets.filter((asset) => asset.kind === "audio");
  const pictures = assets.filter((asset) => asset.kind === "image" || asset.kind === "video");
  const known = c.connections.some((a) => a.id === call.accountId && a.status === "connected");
  const ref = { campaignId: c.id, callId: call.id };
  return (
    <section className="grid gap-2 text-sm" aria-label={call.title}>
      <div className="flex min-h-7 items-center gap-2" role={wrong ? "alert" : "status"}>
        {working ? (
          <Spinner size="sm" aria-label={gt`Working`} />
        ) : wrong ? (
          <CircleAlertIcon className="size-3.5 shrink-0 text-warning-foreground" />
        ) : null}
        <ProviderMark provider={call.provider} />
        <span className="min-w-0 truncate" dir="auto">
          {call.title}
        </span>
        {call.charged ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            <CoinsIcon className="size-3" />
            {call.charged.toLocaleString()}
          </span>
        ) : null}
        <span className="ms-auto flex shrink-0 items-center gap-1">
          {call.state === "uncertain" ? (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void run({ type: "tool.check", ...ref })}
              >{gt`Check`}</Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void run({ type: "tool.settle", ...ref })}
              >{gt`It never ran`}</Button>
            </>
          ) : working || !known ? null : (
            <IconAction
              label={gt`Change and do it again`}
              size="icon-xs"
              onClick={() => openTool(call.accountId, call.tool, requestOf(call))}
            >
              <RotateCcwIcon />
            </IconAction>
          )}
        </span>
      </div>
      {call.detail ? <p className="text-muted-foreground">{call.detail}</p> : null}
      {working ? <Inputs session={session} args={call.args} /> : null}
      {pictures.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          {pictures.map((asset) => (
            <div
              key={asset.id}
              className="relative max-h-80 min-w-0 max-w-full overflow-hidden rounded-xl bg-black"
              style={{
                ...shapeOf(c, asset),
                width: pictures.length > 1 ? "calc(50% - 0.375rem)" : "20rem",
              }}
            >
              <Frame environmentId={environmentId} asset={asset} />
              <span className="absolute end-2 top-2">
                <AssetActions session={session} asset={asset} variant="media-close" />
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {sounds.map((asset) => (
        <div key={asset.id} className="flex max-w-md items-center gap-1">
          <span className="min-w-0 flex-1">
            <Frame environmentId={environmentId} asset={asset} />
          </span>
          <AssetActions session={session} asset={asset} />
        </div>
      ))}
      {call.state === "done" ? (
        <AnswerParts facts={call.facts} text={call.text} links={call.links} />
      ) : null}
    </section>
  );
}

/** Something the agent would like to run. It waits here until a person says so. */
function ProposalCard({ session, proposal }: { session: Session; proposal: StudioToolProposal }) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const { openTool } = useToolDeck(c.id);
  const account = c.connections.find((item) => item.id === proposal.accountId);
  const request = useToolRequest(session, {
    accountId: proposal.accountId,
    tool: proposal.tool,
    ...requestOf(proposal),
    proposalId: proposal.id,
  });
  const words = wordsOf(proposal.args);
  if (!account) return null;
  return (
    <section
      className="grid max-w-xl gap-2 rounded-xl border p-3 text-sm"
      aria-label={toolTitle(proposal.tool)}
    >
      <div className="flex items-center gap-2">
        <ProviderMark provider={account.provider} />
        <span className="min-w-0 flex-1 truncate font-medium">{toolTitle(proposal.tool)}</span>
        <IconAction
          label={gt`Change`}
          size="icon-xs"
          onClick={() =>
            openTool(account.id, proposal.tool, {
              ...requestOf(proposal),
              proposalId: proposal.id,
            })
          }
        >
          <PencilIcon />
        </IconAction>
        <IconAction
          label={gt`Dismiss`}
          size="icon-xs"
          disabled={busy}
          onClick={() =>
            void run({ type: "tool.dismiss", campaignId: c.id, proposalId: proposal.id })
          }
        >
          <XIcon />
        </IconAction>
      </div>
      <Inputs session={session} args={proposal.args} />
      {words ? (
        <p className="line-clamp-4 whitespace-pre-wrap" dir="auto">
          {words}
        </p>
      ) : null}
      {request.problem ? (
        <p role="alert" className="text-destructive-foreground">
          {request.problem}
        </p>
      ) : null}
      {request.review ? (
        <ConfirmStrip session={session} account={account} request={request} />
      ) : (
        <span>
          <Button
            variant="send"
            size="sm"
            disabled={request.asking || account.status !== "connected"}
            onClick={() => void request.ask()}
          >
            {request.asking ? <Spinner size="sm" aria-hidden /> : null}
            {gt`Create`}
          </Button>
        </span>
      )}
    </section>
  );
}

/** Requests waiting for a decision, those under way, and the newest results. */
export function ToolActivity({ session, results }: { session: Session; results: number }) {
  const { campaign: c } = session;
  const calls = c.toolCalls ?? [];
  const open = calls.filter((call) => call.state !== "done" && call.state !== "failed");
  const shown = new Set([...open, ...calls.slice(-results)]);
  return (
    <>
      {calls
        .filter((call) => shown.has(call))
        .map((call) => (
          <CallCard key={call.id} session={session} call={call} />
        ))}
      {(c.toolProposals ?? []).map((proposal) => (
        <ProposalCard key={proposal.id} session={session} proposal={proposal} />
      ))}
    </>
  );
}
