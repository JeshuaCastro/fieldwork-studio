import type { ComponentProps, ReactNode } from "react";
import styles from "./studio.module.css";
import studio from "./photos/set.webp";
import still from "./photos/glass.webp";
import motion from "./photos/coast.webp";
import today from "./photos/dive.webp";
import chat from "./photos/camera.webp";
import track from "./photos/track.webp";
import apricot from "./photos/apricot.webp";
import tide from "./photos/tide.webp";

const scenes = { studio, still, motion, today, chat, tide };

/** Editorial artwork only. A project cover always comes from the project's own media. */
export function StudioPhoto({
  scene,
  className,
}: {
  scene: keyof typeof scenes;
  className: string;
}) {
  return (
    <img src={scenes[scene]} alt="" draggable={false} className={"object-cover " + className} />
  );
}

/** Printed proofs are decoration. No files are attached to the draft. */
export function PhotoStack({
  cover,
  scene = "motion",
  artwork,
  small = false,
}: {
  cover?: string | null | undefined;
  artwork?: readonly string[] | undefined;
  scene?: "motion" | "chat" | "store";
  small?: boolean;
}) {
  const proofs =
    scene === "chat"
      ? [motion, still, chat]
      : scene === "store"
        ? [artwork?.[1] ?? tide, artwork?.[2] ?? track, artwork?.[0] ?? apricot]
        : [today, studio, scenes[scene]];
  return (
    <span aria-hidden="true" className={styles.proofs} data-small={small}>
      {proofs.map((src, index) => (
        <span key={src} data-crop={cover && index < 2 ? index : undefined}>
          <img alt="" draggable={false} src={cover || src} />
          {index === 2 && !cover && scene === "motion" ? (
            <>
              <img data-front="image" alt="" draggable={false} src={still} />
              <img data-front="agent" alt="" draggable={false} src={chat} />
            </>
          ) : null}
        </span>
      ))}
    </span>
  );
}

/** A single photographic study split at the two frame boundaries. */
export function FrameStudy({ image }: { image: boolean }) {
  return (
    <span key={image ? "still" : "motion"} aria-hidden="true" className={styles.study}>
      {["first", "center", "last"].map((part) => (
        <span key={part}>
          <img src={image ? apricot : track} draggable={false} alt="" />
        </span>
      ))}
    </span>
  );
}

/** Keep creation modes, artwork and the prompt on the same baseline across workspaces. */
export function CreationDesk({
  cover,
  scene,
  artwork,
  modes,
  busy,
  children,
  ...props
}: Omit<ComponentProps<"div">, "className"> & {
  cover?: string | null | undefined;
  artwork?: readonly string[] | undefined;
  scene?: "motion" | "store";
  modes: ReactNode;
  busy: boolean;
}) {
  return (
    <div
      {...props}
      className={
        styles.desk +
        " mx-auto grid w-full max-w-(--chat-content-max-width) min-w-0 grid-cols-[minmax(0,1fr)] gap-2"
      }
    >
      <div
        inert={busy}
        className={
          styles.modes + " absolute inset-x-0 bottom-full flex flex-col items-center gap-6 pb-4"
        }
      >
        <div className="flex [@media(max-height:40rem)]:hidden">
          <PhotoStack artwork={artwork} cover={cover} scene={scene ?? "motion"} />
        </div>
        {modes}
      </div>
      {children}
    </div>
  );
}
