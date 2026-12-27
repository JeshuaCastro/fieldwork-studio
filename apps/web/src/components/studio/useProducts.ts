import type { StudioShopProductRow, StudioSize } from "@t3tools/contracts";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useShopPhotos } from "../store/useShopPhotos";
import type { Session } from "./useStudio";

/** Products as the company keeps them, from photos or from what a store already has. */
export function useProducts({ environmentId, campaign, run, upload }: Session) {
  const copy = useShopPhotos(environmentId);
  const look = useAtomCommand(serverEnvironment.studioPrice, {
    label: "store product",
    reportFailure: false,
  });
  /** What a store says about a product, or why its pictures could not be read. */
  const read = async (shopId: string, row: StudioShopProductRow) => {
    const answer = await look({
      environmentId,
      input: { type: "shop.product", shopId, productId: row.id },
    });
    const product = answer._tag === "Success" ? answer.value.shopProduct : undefined;
    const files = await copy(
      shopId,
      (product?.images ?? (row.image ? [row.image] : [])).slice(0, 5).map(({ url }) => url),
    );
    return typeof files === "string"
      ? files
      : { files, description: product?.description.slice(0, 400) ?? "" };
  };
  const save = async (product: {
    name: string;
    description: string;
    files: ReadonlyArray<File>;
    size: StudioSize | null;
  }) => {
    const ids: string[] = [];
    for (const file of product.files) {
      const id = (await upload(file))?.id;
      if (!id) return null;
      if (!ids.includes(id)) ids.push(id);
    }
    const saved = await run({
      type: "character.save",
      campaignId: campaign.id,
      name: product.name,
      kind: "product",
      description: product.description,
      references: ids.map((assetId, index) => ({
        assetId,
        role: index === 0 ? "Front" : "Reference",
        approval: "approved",
      })),
      primaryAssetId: ids[0] ?? null,
      rights: { status: "unknown", note: "", expiresAt: null },
      ...(product.size ? { profile: { size: product.size } } : {}),
    });
    return saved?.id ?? null;
  };
  return { read, save };
}
