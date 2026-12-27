import type { StudioReport, StudioRelease, StudioVersion } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { formatMoney, formatPercent } from "@t3tools/shared/studio/metrics";
import { timelineOf } from "@t3tools/shared/studio/versions";
import { parseRetention, retained, sceneRows } from "@t3tools/shared/studio/ugc";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import type { Session } from "./useStudio";
import { Choice } from "./Choice";
import { Frame } from "./StudioMedia";

function Retention({
  session,
  release,
  version,
  report,
}: {
  session: Session;
  release: StudioRelease;
  version: StudioVersion;
  report: StudioReport;
}) {
  const gt = useGT();
  const { from, to, match } = report.window;
  const [text, set] = useState("");
  const [editing, edit] = useState(false);
  const data = release.retention?.find(
    (x) => x.from === from && x.to === to && x.sha256 === release.frozen?.sha256,
  );
  const points = data?.points ?? [];
  const fps = version.format.fps;
  const checked = parseRetention(text, report.window, version.durationFrames / fps);
  const pct = (v: number | null) => (v === null ? "–" : v + "%");
  return (
    <div className="grid gap-2">
      {points.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {gt`Audience remaining at scene boundaries · imported`} · {from} – {to}
        </p>
      )}
      {timelineOf(version.clips).map((clip) => {
        const start = retained(points, clip.startFrame, fps);
        const end = retained(points, clip.startFrame + clip.durationFrames, fps);
        const scene = clip.scene;
        return (
          <div key={clip.shotId} className="flex items-center gap-2 text-xs">
            <div className="h-14 w-10 shrink-0 overflow-hidden rounded-md">
              <Frame
                environmentId={session.environmentId}
                thumbnail
                asset={session.campaign.assets.find((a) => a.id === clip.assetId)}
              />
            </div>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-medium">
                {Number((clip.startFrame / fps).toFixed(2))}s · {clip.name}
              </span>
              {scene && (
                <span className="truncate text-muted-foreground">
                  {[scene.creator, scene.product, scene.direction.setup, scene.direction.delivery]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
              {scene?.direction.line && <span>{scene.direction.line}</span>}
            </div>
            {points.length > 0 && (
              <span className="tabular-nums">
                {pct(start)} → {pct(end)}
              </span>
            )}
            {clip.assetId ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={session.busy}
                onClick={async () => {
                  if (
                    await session.run({
                      type: "library.reuse",
                      campaignId: session.campaign.id,
                      sourceCampaignId: session.campaign.id,
                      versionId: version.id,
                      shotId: clip.shotId,
                    })
                  )
                    edit(false);
                }}
              >{gt`Add draft shot`}</Button>
            ) : null}
          </div>
        );
      })}
      {match ? (
        <p className="text-xs text-muted-foreground">{gt`Choose a calendar range to add audience retention.`}</p>
      ) : !release.simulated && release.frozen && release.liveAt ? (
        <div className="grid gap-2">
          {!editing ? (
            <Button
              size="xs"
              className="justify-self-start"
              variant="outline"
              onClick={() => edit(true)}
            >
              {data ? gt`Replace retention CSV` : gt`Add retention CSV`}
            </Button>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                {gt`Paste elapsed seconds and audience remaining (0–100) for this exact cut and date range. Missing boundaries stay blank.`}{" "}
                {from} – {to}
              </p>
              <Textarea
                rows={4}
                aria-label={gt`Retention CSV`}
                // oxlint-disable-next-line t3code/no-untranslated-copy -- Literal CSV column names and sample rows.
                placeholder={"second,percent\n0,100\n3,72\n9,44"}
                value={text}
                onChange={(e) => set(e.target.value)}
              />
              {text && typeof checked === "string" && (
                <span className="text-xs text-warning">{checked}</span>
              )}
              <div className="flex items-center justify-end gap-2">
                <Button size="xs" variant="ghost" onClick={() => edit(false)}>{gt`Cancel`}</Button>
                <Button
                  variant="send"
                  size="xs"
                  disabled={session.busy || typeof checked === "string"}
                  onClick={async () => {
                    if (
                      release.frozen &&
                      (await session.run({
                        type: "results.retention",
                        campaignId: session.campaign.id,
                        releaseId: release.id,
                        window: report.window,
                        sha256: release.frozen.sha256,
                        text,
                      }))
                    ) {
                      set("");
                      edit(false);
                    }
                  }}
                >
                  {data ? gt`Replace samples` : gt`Save samples`}
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function SceneResults({ report, session }: { report: StudioReport; session: Session }) {
  const gt = useGT();
  const rows = sceneRows(session.campaign, report);
  const [chosen, pick] = useState("");
  const [beat, select] = useState("Opening");
  const options = Array.from(new Set(rows.map((r) => r.scene.direction.beat)));
  const entries = rows.filter((r) => r.scene.direction.beat === beat);
  const current = entries.find((r) => r.release.id === chosen) ?? entries[0];
  if (!rows.length) return null;
  return (
    <details className="border-t pt-3">
      <summary className="cursor-pointer font-medium">{gt`Scene performance`}</summary>
      <div className="mt-2 grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Choice
            label={gt`Scene`}
            value={beat}
            options={options.map((name) => ({ id: name, name }))}
            onChange={select}
          />
          <span className="text-xs text-muted-foreground">{gt`Hold and purchase cost describe the entire ad.`}</span>
        </div>
        <div className="grid gap-1">
          {entries.map(({ row, scene, release, clip }) => (
            <button
              key={release.id + clip.shotId}
              className="flex cursor-pointer items-center gap-2 rounded-lg p-2 text-start text-xs hover:bg-muted aria-pressed:bg-muted"
              aria-pressed={current?.release.id === release.id}
              onClick={() => pick(release.id)}
            >
              <span className="grid min-w-0 flex-1 gap-1">
                <span>
                  {release.name} · {scene.option}
                </span>
                <span>{scene.direction.line}</span>
                <span className="text-muted-foreground">
                  {[
                    scene.creator,
                    scene.product,
                    scene.direction.setup,
                    scene.direction.camera,
                    scene.direction.delivery,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="grid gap-1 text-end tabular-nums">
                <span>
                  {formatPercent(row.hold)} {gt`hold`}
                </span>
                <span>
                  {formatMoney(row.platformCpaCents, report.currency)} {gt`CPA`}
                </span>
              </span>
            </button>
          ))}
        </div>
        {current && (
          <Retention
            key={JSON.stringify([current.release.id, report.window])}
            release={current.release}
            report={report}
            session={session}
            version={current.version}
          />
        )}
      </div>
    </details>
  );
}
