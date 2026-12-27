import type { StudioAsset, StudioVersion } from "@t3tools/contracts";
import { timecode, toSrt, toWebVtt } from "@t3tools/shared/studio/interchange";
import { clearanceProblem, unclearedFiles } from "@t3tools/shared/studio/rights";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ImagePlusIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { formatBytes } from "../../lib/formatBytes";
import { downloadMedia } from "../media/mediaContent";
import { Button } from "../ui/button";
import { IconAction } from "./IconAction";
import { UploadCut } from "./RemoteMedia";
import { ClearRights } from "./PostVideo";
import { Frame, MediaPending } from "./StudioMedia";
import type { Session } from "./useStudio";

function save(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
}

// Let same-origin downloads stream directly from the host. Cross-origin clients need
// a local blob URL for the browser to honor the download filename.
function Download({ url, name, label }: { url: string; name: string; label: string }) {
  const gt = useGT();
  const [progress, report] = useState<"idle" | "reading" | "failed">("idle");
  const start = async () => {
    report("reading");
    try {
      if (new URL(url, window.location.href).origin === window.location.origin) save(url, name);
      else await downloadMedia(url, name);
      report("idle");
    } catch {
      report("failed");
    }
  };
  return (
    <div className="grid gap-1">
      <Button variant="outline" disabled={progress === "reading"} onClick={() => void start()}>
        <DownloadIcon />
        {progress === "reading" ? gt`Preparing file download…` : label}
      </Button>
      {progress === "failed" ? <p role="alert">{gt`Could not download file`}</p> : null}
    </div>
  );
}

export function VideoFiles({
  session,
  file,
  version,
  close,
}: {
  session: Session;
  file: StudioAsset;
  version: StudioVersion;
  close: () => void;
}) {
  const gt = useGT();
  const { campaign, environmentId, busy, run } = session;
  const [frame, position] = useState(0);
  const [problem, fail] = useState(false);
  const [now] = useState(() => Date.now());
  const video = useRef<HTMLVideoElement>(null);
  const { fps } = version.format;
  const last = Math.max(0, Math.ceil((file.durationSeconds ?? 0) * fps - 0.001) - 1);
  const status = useAssetUrlState(environmentId, { _tag: "studio-media", assetId: file.id });
  const poster = campaign.assets.find((asset) => asset.id === file.posterAssetId);
  const cover = useAssetUrlState(
    environmentId,
    poster ? { _tag: "studio-media", assetId: poster.id } : null,
  );
  const move = (at: number) => {
    const next = Math.min(last, Math.max(0, at));
    position(next);
    if (video.current) {
      video.current.pause();
      video.current.currentTime = next / fps;
    }
  };
  const blocked = clearanceProblem(file, campaign.assets, now);
  const files = unclearedFiles(file, campaign.assets, now);
  if (files.length) return <ClearRights session={session} files={files} cancel={close} />;
  const extension =
    file.mimeType === "video/quicktime"
      ? ".mov"
      : file.mimeType === "video/webm"
        ? ".webm"
        : ".mp4";
  const base =
    "FW" +
    version.number +
    " " +
    Array.from(version.name.replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, "-"))
      .slice(0, 54)
      .join("");
  const subtitles = version.captions;
  return (
    <div className="grid min-w-0 gap-3 text-xs">
      <div className="flex min-w-0 items-center gap-1">
        <IconAction label={gt`Back`} onClick={close}>
          <ArrowLeftIcon />
        </IconAction>
        <span className="truncate text-sm font-medium" dir="auto">
          {version.name}
        </span>
      </div>
      {blocked ? (
        <p role="alert">{blocked}</p>
      ) : status._tag !== "Success" ? (
        <MediaPending failed={status._tag === "Failure"} />
      ) : (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[42rem]/preview:grid-cols-[minmax(0,1fr)_clamp(18rem,42%,24rem)] @min-[42rem]/preview:gap-6">
          <video
            ref={video}
            src={status.url}
            className="mx-auto max-h-[42vh] max-w-full rounded-xl bg-black object-contain @max-[40rem]/cut:max-h-[29vh] @min-[42rem]/preview:max-h-[78vh]"
            muted
            playsInline
            preload="auto"
            aria-label={gt`Cover preview`}
            onError={() => fail(true)}
            onLoadedData={() => {
              fail(false);
              move(frame);
            }}
          />
          <div className="mx-auto grid w-full min-w-0 max-w-[26rem] gap-3">
            <div className="flex flex-wrap items-center justify-center gap-x-2 text-2xs text-muted-foreground">
              <span dir="ltr">
                {file.width} × {file.height}
              </span>
              <span>{(file.durationSeconds ?? 0).toFixed(1)}s</span>
              <span>{formatBytes(file.sizeBytes)}</span>
            </div>
            <Download url={status.url} name={base + extension} label={gt`Download video`} />
            {subtitles?.length && version.shotMapping !== "unverified" ? (
              <div className="grid grid-cols-2 gap-2">
                {(["srt", "vtt"] as const).map((ext) => (
                  <Button
                    key={ext}
                    variant="outline"
                    onClick={() => {
                      const web = ext === "vtt";
                      const url = URL.createObjectURL(
                        new Blob([web ? toWebVtt(subtitles, fps) : toSrt(subtitles, fps)], {
                          type: web
                            ? "text/vtt;charset=utf-8"
                            : "application/x-subrip;charset=utf-8",
                        }),
                      );
                      save(url, base + "." + ext);
                      setTimeout(() => URL.revokeObjectURL(url), 30000);
                    }}
                  >
                    <DownloadIcon />
                    {ext === "vtt" ? gt`WebVTT` : gt`Subtitles (.srt)`}
                  </Button>
                ))}
              </div>
            ) : null}
            <UploadCut session={session} version={version} />
            <div className="grid min-w-0 gap-2 border-t pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{gt`Cover frame`}</span>
                <span className="font-mono text-2xs" dir="ltr">
                  {timecode(frame, fps)}
                </span>
              </div>
              {problem ? (
                <p role="status">{gt`Preview unavailable`}</p>
              ) : (
                <div className="flex items-center gap-2">
                  <IconAction
                    label={gt`Previous frame`}
                    disabled={busy || !frame}
                    onClick={() => move(frame - 1)}
                  >
                    <ChevronLeftIcon />
                  </IconAction>
                  <input
                    type="range"
                    className="min-w-0 flex-1 cursor-pointer accent-foreground"
                    aria-label={gt`Cover frame`}
                    value={frame}
                    min={0}
                    max={last}
                    step={1}
                    disabled={busy}
                    onChange={(event) => move(Number(event.target.value))}
                  />
                  <IconAction
                    label={gt`Next frame`}
                    disabled={busy || frame >= last}
                    onClick={() => move(frame + 1)}
                  >
                    <ChevronRightIcon />
                  </IconAction>
                </div>
              )}
              <Button
                variant="outline"
                disabled={busy || problem || !file.durationSeconds}
                onClick={() =>
                  void run({
                    type: "version.cover",
                    campaignId: campaign.id,
                    versionId: version.id,
                    assetId: file.id,
                    frame,
                  })
                }
              >
                <ImagePlusIcon />
                {gt`Save cover to Media`}
              </Button>
              <p className="leading-relaxed text-muted-foreground">{gt`Choose a still from the finished movie. This changes the library thumbnail and leaves posts and approvals alone.`}</p>
              {poster &&
              cover._tag === "Success" &&
              !clearanceProblem(poster, campaign.assets, now) ? (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="size-14 overflow-hidden rounded-md bg-muted">
                    <Frame environmentId={environmentId} asset={poster} thumbnail />
                  </div>
                  <Download
                    url={cover.url}
                    name={base + " - cover.png"}
                    label={gt`Download cover (.png)`}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
