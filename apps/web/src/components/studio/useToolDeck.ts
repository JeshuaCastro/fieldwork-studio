import type {
  EnvironmentId,
  StudioCommand,
  StudioConnection,
  StudioToolCall,
  StudioToolEntry,
  StudioToolItem,
  StudioToolProposal,
} from "@t3tools/contracts";
import type { ToolObject } from "@t3tools/shared/studio/toolCatalog";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import { randomUUID } from "../../lib/utils";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import type { Session } from "./useStudio";

export type ToolGroup = StudioToolEntry["group"];

/** A tool someone is filling in. It outlives the panel, so looking elsewhere loses nothing. */
export interface ToolDraft {
  readonly key: string;
  readonly accountId: string;
  readonly tool: string;
  readonly args: ToolObject;
  /** The names of things picked by id. */
  readonly names: Readonly<Record<string, string>>;
  readonly proposalId: string | null;
  readonly shotId: string | null;
  readonly nodeId: string | null;
  /** Placed once the tool says where it takes such a thing. */
  readonly assetId: string | null;
  readonly item: { readonly from: string; readonly item: StudioToolItem } | null;
}
interface Deck {
  readonly open: boolean;
  /** The account whose tools are shown, or null for all of them. */
  readonly accountId: string | null;
  readonly group: ToolGroup | "recent" | null;
  /** The file a tool is being looked for. */
  readonly assetId: string | null;
  readonly draft: ToolDraft | null;
}

const CLOSED: Deck = { open: false, accountId: null, group: null, assetId: null, draft: null };
const decksAtom = Atom.keepAlive(
  Atom.make<Readonly<Record<string, Deck>>>({}).pipe(Atom.withLabel("studio-tool-decks")),
);

export function useToolDeck(campaignId: string) {
  const [decks, setDecks] = useAtom(decksAtom);
  const deck = decks[campaignId] ?? CLOSED;
  const changeFor = (id: string, patch: Partial<Deck>) =>
    setDecks((now) => ({ ...now, [id]: { ...(now[id] ?? CLOSED), ...patch } }));
  return {
    deck,
    change: (patch: Partial<Deck>) => changeFor(campaignId, patch),
    /** Opens one tool with whatever is already known about the request. */
    openTool: (
      accountId: string,
      tool: string,
      known: Partial<Omit<ToolDraft, "key" | "accountId" | "tool">> = {},
      destination = campaignId,
    ) =>
      changeFor(destination, {
        open: true,
        assetId: null,
        draft: {
          key: randomUUID(),
          accountId,
          tool,
          args: {},
          names: {},
          proposalId: null,
          shotId: null,
          nodeId: null,
          assetId: null,
          item: null,
          ...known,
        },
      }),
    edit: (key: string, patch: (draft: ToolDraft) => Partial<ToolDraft>) =>
      setDecks((now) => {
        const current = now[campaignId];
        return current?.draft?.key !== key
          ? now
          : {
              ...now,
              [campaignId]: { ...current, draft: { ...current.draft, ...patch(current.draft) } },
            };
      }),
  };
}

export const requestOf = (from: StudioToolProposal | StudioToolCall) => ({
  args: from.args,
  shotId: from.shotId ?? null,
  nodeId: from.nodeId ?? null,
});

const readyAccounts = ({ campaign: c }: Session) =>
  c.connections.filter((a) => a.mode === "live" && a.status === "connected");

type Ask = Extract<StudioCommand, { type: "tool.catalog" }>;

/** Several accounts read as one, whatever their number. Keyed by what is asked, so it is shared. */
const catalogsAtom = Atom.family((key: string) => {
  const { environmentId, asks } = JSON.parse(key) as {
    environmentId: EnvironmentId;
    asks: ReadonlyArray<Ask>;
  };
  return Atom.make((get) =>
    asks.map((input) => get(serverEnvironment.studioLook({ environmentId, input }))),
  ).pipe(Atom.withLabel("studio-tool-catalogs"));
});

/** The tools of every account that is ready, as they arrive. */
export function useCatalogs(session: Session) {
  const resolve = useMessages();
  const accounts = readyAccounts(session);
  const asks = accounts.map((account): Ask => ({
    type: "tool.catalog",
    campaignId: session.campaign.id,
    accountId: account.id,
    // What an account offers changes only with its revision.
    capabilityRevision: account.capabilityRevision,
  }));
  const found = useAtomValue(
    catalogsAtom(JSON.stringify({ environmentId: session.environmentId, asks })),
  );
  return accounts.map((account, index) => {
    const answer = found[index];
    return {
      account,
      value: answer?._tag === "Success" ? (answer.value.catalog ?? null) : null,
      problem:
        answer?._tag === "Failure" ? formatEnvironmentQueryError(answer.cause, resolve) : null,
    };
  });
}

export function useSpec(session: Session, account: StudioConnection, tool: string) {
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId: session.environmentId,
      input: {
        type: "tool.describe",
        campaignId: session.campaign.id,
        accountId: account.id,
        tool,
        capabilityRevision: account.capabilityRevision,
      },
    }),
  );
  return { value: data?.spec ?? null, problem: error };
}

/** Two accounts at one provider offer the same tools, so the first stands for both. */
export const onePerProvider = <Entry extends { readonly account: StudioConnection }>(
  entries: ReadonlyArray<Entry>,
) =>
  entries.filter(
    ({ account }, index) =>
      entries.findIndex((other) => other.account.provider === account.provider) === index,
  );
