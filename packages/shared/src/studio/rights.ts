import type { StudioAsset } from "@t3tools/contracts";

type Problem =
  | { readonly type: "uncleared"; readonly asset: StudioAsset }
  | { readonly type: "unverified" }
  | { readonly type: "missing"; readonly asset: StudioAsset };

/** A cleared rough cut still depends on every original, including nested cuts and sound. */
const problemsIn = (
  asset: StudioAsset,
  library: ReadonlyArray<StudioAsset>,
  at: number,
): ReadonlyArray<Problem> => {
  const byId = new Map(library.map((a) => [a.id, a]));
  const problems: Array<Problem> = [];
  const pending = [asset];
  const seen = new Set<string>();
  while (pending.length) {
    const file = pending.pop();
    if (!file || seen.has(file.id)) continue;
    seen.add(file.id);
    const { status, expiresAt } = file.rights;
    // A rough cut carries whatever its originals carry, until someone says otherwise.
    const inherits = status === "unknown" && file.origin.type === "render";
    if (
      !inherits &&
      (status !== "cleared" || (expiresAt !== null && !(Date.parse(expiresAt) > at)))
    )
      problems.push({ type: "uncleared", asset: file });
    if (file.origin.type === "render" && !file.sourceAssetIds?.length)
      problems.push({ type: "unverified" });
    for (const id of file.sourceAssetIds ?? []) {
      const source = byId.get(id);
      if (source) pending.push(source);
      else problems.push({ type: "missing", asset: file });
    }
  }
  return problems;
};

/** Whether a model drew any part of it, including clips inside a cut. */
export const isGenerated = (asset: StudioAsset, library: ReadonlyArray<StudioAsset>): boolean => {
  const pending = [asset];
  const seen = new Set<string>();
  while (pending.length) {
    const file = pending.pop();
    if (!file || seen.has(file.id)) continue;
    seen.add(file.id);
    if (file.origin.type === "generated") return true;
    pending.push(...library.filter(({ id }) => file.sourceAssetIds?.includes(id)));
  }
  return false;
};

export const clearanceProblem = (
  asset: StudioAsset,
  library: ReadonlyArray<StudioAsset>,
  at: number,
): string | null => {
  const [first] = problemsIn(asset, library, at);
  switch (first?.type) {
    case undefined:
      return null;
    case "uncleared":
      return "Clear usage rights for " + first.asset.name + " first.";
    case "unverified":
      return "Make this video again to check the original media.";
    case "missing":
      return "A source file for " + first.asset.name + " is missing.";
  }
};

/** The files someone still has to clear before this one can be posted. */
export const unclearedFiles = (
  asset: StudioAsset,
  library: ReadonlyArray<StudioAsset>,
  at: number,
): ReadonlyArray<StudioAsset> =>
  problemsIn(asset, library, at).flatMap((p) => (p.type === "uncleared" ? [p.asset] : []));
