import { useGT } from "gt-react";
import type {
  AssetResource,
  StudioAsset,
  StudioCampaignView,
  EnvironmentId,
} from "@t3tools/contracts";
import { AudioLinesIcon, ImageIcon, UploadIcon } from "lucide-react";
import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { cn } from "../../lib/utils";
import { AttachmentImage } from "../media/AttachmentImage";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import type { ButtonSize, ButtonVariant } from "../ui/button";
import { IconAction } from "./IconAction";
import { Placeholder } from "./StudioLoading";
import styles from "./studio.module.css";
import artwork from "./takes.jpg";

/** The shape the finished video will have, or a file's own shape where one is shown whole. */
export const shapeOf = ({ draft }: StudioCampaignView, asset?: StudioAsset) => ({
  aspectRatio:
    asset?.width && asset.height
      ? `${asset.width} / ${asset.height}`
      : `${draft.format.width} / ${draft.format.height}`,
});

export function Frame({
  environmentId,
  asset,
  sample,
  thumbnail = false,
}: {
  environmentId: EnvironmentId;
  asset?: StudioAsset | undefined;
  sample?: number | undefined;
  /** A still preview with no controls, for use inside a button. */
  thumbnail?: boolean;
}) {
  const gt = useGT();
  const virtual = asset?.origin.type === "demo" && asset.simulated;
  const artworkIndex = virtual ? Number(asset.origin.detail) : sample;
  if (!asset || virtual) {
    if (artworkIndex === undefined)
      return (
        <div className="grid size-full place-content-center bg-muted/50 text-muted-foreground">
          <ImageIcon className="size-4" />
        </div>
      );
    return (
      <div
        aria-label={gt`Example storyboard frame`}
        role="img"
        className="relative size-full overflow-hidden [container-type:size]"
      >
        {/* Center one quadrant of the contact sheet without stretching it on portrait boards. */}
        <img
          src={artwork}
          alt=""
          draggable={false}
          className="absolute top-1/2 left-1/2 h-auto max-w-none"
          style={{
            width: "max(200cqw, calc(200cqh * 1672 / 941))",
            transform:
              "translate(" +
              (artworkIndex % 2 ? "-75%" : "-25%") +
              ", " +
              (artworkIndex % 4 > 1 ? "-75%" : "-25%") +
              ")",
          }}
        />
      </div>
    );
  }
  return <StoredFrame environmentId={environmentId} asset={asset} thumbnail={thumbnail} />;
}

function StoredFrame({
  environmentId,
  asset,
  thumbnail,
}: {
  environmentId: EnvironmentId;
  asset: StudioAsset;
  thumbnail: boolean;
}) {
  const poster = thumbnail && asset.kind === "video" ? asset.posterAssetId : null;
  const state = useAssetUrlState(environmentId, {
    _tag: "studio-media",
    assetId: poster ?? asset.id,
  });
  if (thumbnail && asset.kind === "audio")
    return (
      <div className="grid size-full place-content-center bg-muted text-muted-foreground">
        <AudioLinesIcon className="size-4" />
      </div>
    );

  if (state._tag !== "Success") return <MediaPending failed={state._tag === "Failure"} />;
  if (thumbnail)
    return (
      <Thumbnail
        key={state.url}
        url={state.url}
        kind={asset.kind === "video" && !poster ? "video" : "image"}
        seek={asset.origin.type === "component" ? 1 : 0.1}
      />
    );
  if (asset.kind === "audio")
    return (
      <audio
        controls
        src={state.url}
        preload="metadata"
        aria-label={asset.name}
        className="w-full"
      />
    );
  return asset.kind === "video" ? (
    <MediaVideoPlayer
      src={state.url}
      label={asset.name}
      className="size-full"
      videoClassName="size-full object-contain"
    />
  ) : (
    <AttachmentImage
      name={asset.name}
      alt={asset.name}
      src={state.url}
      className="size-full object-contain"
    />
  );
}

/** A small picture for a list that only knows the file's id. */
export function Poster({
  environmentId,
  assetId,
}: {
  environmentId: EnvironmentId;
  assetId: string;
}) {
  const state = useAssetUrlState(environmentId, { _tag: "studio-media", assetId });

  if (state._tag !== "Success") return <MediaPending failed={state._tag === "Failure"} />;
  return <Thumbnail key={state.url} url={state.url} />;
}

/** A still preview of any file the app can show, from the library or the chat. */
export function MediaThumb({
  environmentId,
  resource,
  kind,
  seek = 0.1,
}: {
  environmentId: EnvironmentId;
  resource: AssetResource;
  kind: "image" | "video";
  seek?: number;
}) {
  const state = useAssetUrlState(environmentId, resource);
  if (state._tag !== "Success") return <MediaPending failed={state._tag === "Failure"} />;
  return <Thumbnail key={state.url + ":" + seek} url={state.url} kind={kind} seek={seek} />;
}

export function MediaPending({ failed }: { failed: boolean }) {
  const gt = useGT();
  if (!failed) return <Placeholder className="block size-full" />;
  return (
    <span
      className="grid size-full place-items-center bg-muted text-muted-foreground"
      role="img"
      aria-label={gt`Preview unavailable`}
    >
      <ImageIcon className="size-4" />
    </span>
  );
}

/** Keep the placeholder up through decoding, including when a poster id points to a video. */
function Thumbnail({
  url,
  kind,
  seek = 0.1,
}: {
  url: string;
  kind?: "image" | "video";
  seek?: number;
}) {
  const [video, setVideo] = useState(kind === "video");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  if (status === "error") return <MediaPending failed />;
  const reveal = () => setStatus("ready");
  const media = cn("size-full object-cover", status === "ready" ? styles.reveal : "opacity-0");
  return (
    <span className="relative block size-full">
      {status === "loading" ? <Placeholder className="absolute inset-0" /> : null}
      {video ? (
        <video
          // A quick file can finish before React listens, and then no event ever reveals it.
          ref={(node) => {
            if (node && node.readyState >= 2) reveal();
          }}
          src={url + "#t=" + seek}
          muted
          playsInline
          preload="metadata"
          aria-hidden
          className={cn("pointer-events-none", media)}
          onLoadedData={reveal}
          onSeeked={reveal}
          onError={() => setStatus("error")}
        />
      ) : (
        <img
          ref={(node) => {
            if (node?.complete && node.naturalWidth > 0) reveal();
          }}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className={media}
          onLoad={reveal}
          onError={() => (kind ? setStatus("error") : setVideo(true))}
        />
      )}
    </span>
  );
}

/** One picture someone can pick. */
export function PictureButton({
  label,
  picked,
  onClick,
  disabled,
  className,
  children,
}: {
  label: string;
  picked: boolean;
  onClick: (event: MouseEvent) => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={picked}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "relative shrink-0 cursor-pointer overflow-hidden rounded-md bg-muted outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring disabled:cursor-default",
        picked
          ? "after:ring-2 after:ring-inset after:ring-foreground"
          : "opacity-75 hover:opacity-100",
        className,
      )}
    >
      {children}
    </button>
  );
}

export const MOVIES = "video/mp4,video/quicktime,video/webm";
export function ImportButton({
  accept,
  label,
  onFile,
  disabled,
  variant,
  size,
  children,
}: {
  label: string;
  accept?: string;
  onFile: (file: File) => void;
  disabled: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        type="file"
        ref={ref}
        hidden
        accept={
          accept ??
          "image/png,image/jpeg,image/gif,image/webp,video/mp4,video/quicktime,video/webm,audio/*"
        }
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
      <IconAction
        label={label}
        disabled={disabled}
        onClick={() => ref.current?.click()}
        {...(variant ? { variant } : {})}
        {...(size ? { size } : {})}
      >
        {children ?? <UploadIcon />}
      </IconAction>
    </>
  );
}
