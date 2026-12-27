import type { StudioAsset, StudioTake } from "@t3tools/contracts";
import type { StepProps } from "./StepControls";

export interface TakeOption {
  id: string;
  name: string;
  take: StudioTake;
  asset: StudioAsset;
}

/** Every file a step has produced, newest last. One run can return several, lettered A, B, C. */
export const takeOptionsOf = (
  { session, shot, step }: StepProps,
  label: (number: number) => string,
): ReadonlyArray<TakeOption> => {
  const { takes, assets } = session.campaign;
  return takes
    .filter((take) => take.shotId === shot.id && take.nodeId === step.id)
    .flatMap((take, index) =>
      take.assetIds.flatMap((assetId, i) => {
        const asset = assets.find((a) => a.id === assetId);
        return asset === undefined
          ? []
          : [
              {
                id: assetId,
                take,
                asset,
                name:
                  label(index + 1) +
                  (take.assetIds.length > 1 ? " " + String.fromCharCode(65 + i) : ""),
              },
            ];
      }),
    );
};

export const chooseTake = ({ session, shot, step }: StepProps, option: TakeOption) =>
  session.edit({
    type: "node.select",
    shotId: shot.id,
    nodeId: step.id,
    takeId: option.take.id,
    assetId: option.id,
  });

/** Carries the chosen still into the shot's video step. Nothing runs. */
export const animate = async (
  { session, shot, step }: StepProps,
  option?: TakeOption,
  video = shot.nodes.find((n) => n.kind === "video"),
) => {
  const { campaign: c, edit, run } = session;
  if (!video) return;
  const linked = await edit(
    ...(option && step.selected?.assetId !== option.id
      ? [
          {
            type: "node.select" as const,
            shotId: shot.id,
            nodeId: step.id,
            takeId: option.take.id,
            assetId: option.id,
          },
        ]
      : []),
    {
      type: "node.input",
      shotId: shot.id,
      nodeId: video.id,
      port: "startFrame",
      inputs: [{ type: "follow", nodeId: step.id }],
    },
  );
  if (linked)
    return run({
      type: "view",
      campaignId: c.id,
      shotId: shot.id,
      nodeId: video.id,
      task: "video",
    });
};
