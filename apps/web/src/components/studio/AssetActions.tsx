import type { StudioAsset, StudioToolEntry } from "@t3tools/contracts";
import { voiceEdit } from "@t3tools/shared/studio/sound";
import { useGT } from "gt-react";
import { ClapperboardIcon, LayoutGridIcon, MicIcon, MusicIcon, WandIcon } from "lucide-react";
import type { ButtonSize, ButtonVariant } from "../ui/button";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { BrandLogo } from "./BrandLogo";
import { ToolIcon } from "./ToolIcon";
import { onePerProvider, useCatalogs, useToolDeck } from "./useToolDeck";
import type { Session } from "./useStudio";

/** The step a file came from, so what is made out of it can go back there. */
export const homeOf = ({ campaign: c }: Session, assetId: string) => {
  const take = c.takes.findLast((item) => item.assetIds.includes(assetId));
  return { shotId: take?.shotId ?? null, nodeId: take?.nodeId ?? null };
};

const NEXT: ReadonlyArray<StudioToolEntry["group"]> = ["edit", "sound", "insights", "create"];

/** Where a finished file can go next: onto a shot, or into one of the accounts' tools. */
export function AssetActions({
  session,
  asset,
  onOpen,
  variant = "ghost-muted",
  size = "icon-sm",
  named = false,
}: {
  session: Session;
  asset: StudioAsset;
  /** Makes way for the tool that was opened. */
  onOpen?: (() => void) | undefined;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Says what the button is, where there is room for a word. */
  named?: boolean;
}) {
  const gt = useGT();
  const { campaign: c, busy, run, edit } = session;
  const { openTool, change } = useToolDeck(c.id);
  const catalogs = onePerProvider(useCatalogs(session));
  const { kind } = asset;
  if (kind === "file" || asset.simulated) return null;
  const tools = catalogs
    .flatMap(({ account, value }) =>
      (value?.tools ?? [])
        .filter(
          (tool) =>
            NEXT.includes(tool.group) &&
            !tool.looks &&
            tool.effect === "none" &&
            tool.editor === null &&
            tool.accepts.includes(kind),
        )
        .map((tool) => ({ account, tool })),
    )
    .toSorted(
      (a, b) =>
        a.tool.rank - b.tool.rank || NEXT.indexOf(a.tool.group) - NEXT.indexOf(b.tool.group),
    );
  const shots = c.draft.shots.filter((shot) => !shot.locked);
  const targets =
    kind === "audio"
      ? shots.map((shot) => ({
          shot,
          use: () => edit(voiceEdit(c.draft, c, shot.id, asset)),
        }))
      : shots.flatMap((shot) => {
          const node = shot.nodes.findLast((item) => item.kind === kind);
          return node
            ? [
                {
                  shot,
                  use: () =>
                    run({
                      type: "take.add",
                      campaignId: c.id,
                      shotId: shot.id,
                      nodeId: node.id,
                      assetId: asset.id,
                    }),
                },
              ]
            : [];
        });
  if (tools.length === 0 && targets.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size={size}
            variant={variant}
            aria-label={gt`What next for ${{ name: asset.name }}`}
          >
            <WandIcon />
            {named ? gt`Remix` : null}
          </Button>
        }
      />
      <MenuPopup align="end">
        {targets.length > 0 ? (
          <MenuSub>
            <MenuSubTrigger disabled={busy}>
              {kind === "audio" ? <MicIcon /> : <ClapperboardIcon />}
              {kind === "audio" ? gt`Voice for a shot` : gt`Put on a shot`}
            </MenuSubTrigger>
            <MenuSubPopup>
              {targets.map(({ shot, use }) => (
                <MenuItem key={shot.id} onClick={() => void use()}>
                  {shot.name}
                </MenuItem>
              ))}
            </MenuSubPopup>
          </MenuSub>
        ) : null}
        {kind === "audio" ? (
          <MenuItem
            disabled={busy || c.draft.audioAssetId === asset.id}
            onClick={() =>
              void edit({ type: "campaign.update", patch: { audioAssetId: asset.id } })
            }
          >
            <MusicIcon />
            {gt`Use as music`}
          </MenuItem>
        ) : null}
        {targets.length > 0 && tools.length > 0 ? <MenuSeparator /> : null}
        {tools.slice(0, 7).map(({ account, tool }) => (
          <MenuItem
            key={account.id + tool.name}
            onClick={() => {
              openTool(account.id, tool.name, { assetId: asset.id, ...homeOf(session, asset.id) });
              onOpen?.();
            }}
          >
            <ToolIcon title={tool.title} group={tool.group} />
            {tool.title}
            {catalogs.length > 1 ? (
              <BrandLogo brand={account.provider} className="ms-auto size-3.5" />
            ) : null}
          </MenuItem>
        ))}
        {tools.length > 7 ? (
          <MenuItem
            onClick={() => {
              change({ open: true, assetId: asset.id, draft: null, group: null, accountId: null });
              onOpen?.();
            }}
          >
            <LayoutGridIcon />
            {gt`All tools`}
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
