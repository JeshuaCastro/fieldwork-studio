import type { StudioVideoTools } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, CircleAlertIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import type { Session } from "./useStudio";

export function VideoTools({
  session,
  disabled = false,
}: {
  session: Session;
  disabled?: boolean;
}) {
  const gt = useGT();
  const [checking, start] = useState(false);
  const [status, setStatus] = useState<StudioVideoTools>();
  const check = async () => {
    if (checking || session.busy || disabled) return;
    start(true);
    try {
      const result = await session.run({ type: "footage.check", campaignId: session.campaign.id });
      setStatus(result?.videoTools);
    } finally {
      start(false);
    }
  };
  const row = (name: string, ok: boolean | null, hint: string) =>
    ok === null ? null : (
      <div className="grid gap-0.5">
        <div className="flex items-center gap-2 text-foreground">
          {ok ? (
            <CheckIcon className="size-3.5 shrink-0" aria-label={gt`Ready`} />
          ) : (
            <CircleAlertIcon
              className="size-3.5 shrink-0 text-warning"
              aria-label={gt`Check setup`}
            />
          )}
          <span className="font-medium">{name}</span>
        </div>
        {!ok ? <p className="ps-5 text-muted-foreground">{hint}</p> : null}
      </div>
    );
  return (
    <div className="grid min-w-0 gap-1 text-xs">
      <Button
        variant="ghost"
        size="sm"
        className="max-w-full justify-start"
        disabled={checking || session.busy || disabled}
        onClick={() => void check()}
      >
        {checking ? <Spinner size="sm" /> : <WrenchIcon />}
        {checking ? gt`Checking video tools…` : status ? gt`Check again` : gt`Check video tools`}
      </Button>
      {checking ? (
        <p
          role="status"
          className="text-muted-foreground"
        >{gt`Testing a temporary clip on the Fieldwork host.`}</p>
      ) : status ? (
        <div
          role="status"
          className="grid min-w-0 gap-2 rounded-lg border p-2.5 text-pretty break-words"
        >
          {row(
            "FFmpeg + FFprobe",
            status.video,
            gt`Install FFmpeg with libx264, AAC and FFprobe on the host. On a Mac, run brew install ffmpeg. Restart Fieldwork.`,
          )}
          {row(
            "Whisper",
            status.speech === "ready",
            status.speech === "cli"
              ? gt`Install whisper-cli on the Fieldwork host. On a Mac, run brew install whisper-cpp. You can also import an SRT.`
              : status.speech === "configuration"
                ? gt`Check FIELDWORK_WHISPER_MODEL on the Fieldwork host, then retry.`
                : gt`In Captions, choose Transcribe to download the model.`,
          )}
          {row(
            "Blender",
            status.blender,
            gt`Install Blender 4.4 or newer on the host or set FIELDWORK_BLENDER to its executable.`,
          )}
          {row(
            "Bloodshot",
            status.motion,
            gt`Check the bundled renderer or set FIELDWORK_BLOODSHOT_DIR to the folder with project and project_render.`,
          )}
          {row(
            "Editor.zip",
            status.zip,
            gt`Check the host’s zip utility or tar.exe on Windows, and available storage.`,
          )}
          <Button
            size="sm"
            variant="ghost"
            className="justify-self-end"
            onClick={() => setStatus(undefined)}
          >{gt`Dismiss`}</Button>
        </div>
      ) : null}
    </div>
  );
}
