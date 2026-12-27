import type { StudioToolEntry } from "@t3tools/contracts";
import {
  AudioLinesIcon,
  BoxIcon,
  ChartNoAxesColumnIcon,
  ClapperboardIcon,
  CropIcon,
  EraserIcon,
  ExpandIcon,
  FolderIcon,
  HistoryIcon,
  ImageIcon,
  ImageUpscaleIcon,
  LanguagesIcon,
  LayoutGridIcon,
  MegaphoneIcon,
  MicIcon,
  MusicIcon,
  PaletteIcon,
  PersonStandingIcon,
  ScissorsIcon,
  SpeechIcon,
  Trash2Icon,
  TrendingUpIcon,
  UserRoundIcon,
  VideoIcon,
  WandIcon,
  type LucideIcon,
} from "lucide-react";

const ICONS: ReadonlyArray<readonly [RegExp, LucideIcon]> = [
  [/delete|remove (?:project|folder|asset)/iu, Trash2Icon],
  [/upscale|enhance/iu, ImageUpscaleIcon],
  [/background|erase/iu, EraserIcon],
  [/outpaint|expand/iu, ExpandIcon],
  [/reframe|crop|resize/iu, CropIcon],
  [/motion/iu, PersonStandingIcon],
  [/clip(?:per)?\b|trim|stems?/iu, ScissorsIcon],
  [/dub|translat/iu, LanguagesIcon],
  [/lip ?sync|speech|speak/iu, SpeechIcon],
  [/music|song/iu, MusicIcon],
  [/voice|narrat/iu, MicIcon],
  [/sound|sfx|audio/iu, AudioLinesIcon],
  [/virality|predict/iu, TrendingUpIcon],
  [/preset|style|template/iu, PaletteIcon],
  [/\b3d\b|scene/iu, BoxIcon],
  [/video|reel|drama|explainer/iu, VideoIcon],
  [/image|photo|poster/iu, ImageIcon],
];

export const GROUP_ICONS: Record<StudioToolEntry["group"], LucideIcon> = {
  create: ClapperboardIcon,
  edit: WandIcon,
  sound: AudioLinesIcon,
  cast: UserRoundIcon,
  ads: MegaphoneIcon,
  insights: ChartNoAxesColumnIcon,
  projects: FolderIcon,
  history: HistoryIcon,
  more: LayoutGridIcon,
};

export function ToolIcon({
  title,
  group,
  className,
}: {
  title: string;
  group?: StudioToolEntry["group"] | undefined;
  className?: string;
}) {
  const Icon =
    (group === "cast" || group === "projects" || group === "history"
      ? undefined
      : ICONS.find(([pattern]) => pattern.test(title))?.[1]) ??
    (group ? GROUP_ICONS[group] : WandIcon);
  return <Icon aria-hidden {...(className ? { className } : {})} />;
}
