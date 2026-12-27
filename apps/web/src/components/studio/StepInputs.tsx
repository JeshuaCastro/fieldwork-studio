import type { StudioInput, StudioNodeKind, StudioPort } from "@t3tools/contracts";
import { inputsOf, resolveInput } from "@t3tools/shared/studio/graph";
import { useGT } from "gt-react";
import {
  ArrowRightToLineIcon,
  ImageIcon,
  ImagePlusIcon,
  LibraryIcon,
  UserRoundIcon,
} from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ComposerControl } from "../chat/ComposerControl";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { IconAction } from "./IconAction";
import type { StepProps } from "./StepControls";
import { Frame, MOVIES, PictureButton } from "./StudioMedia";

const StudioLibrary = lazy(() => import("./StudioLibrary"));

export const usePortNames = (kind: StudioNodeKind): Record<StudioPort, string> => {
  const gt = useGT();
  return {
    source: kind === "video" ? gt`Clip to follow` : gt`Source`,
    startFrame: kind === "graphic" ? gt`Background` : gt`Start frame`,
    endFrame: gt`End frame`,
    references: gt`References`,
  };
};

const same = (a: StudioInput, b: StudioInput) => JSON.stringify(a) === JSON.stringify(b);

/** Everything a step can look at, as pictures. Tapping one uses it, tapping again lets it go. */
export function InputPicker({
  port,
  done,
  openLibrary,
  cast = true,
  ...props
}: StepProps & {
  port: StudioPort;
  done: () => void;
  openLibrary: () => void;
  /** Lists saved people and products among the pictures. */
  cast?: boolean;
}) {
  const gt = useGT();
  const { session, shot, step } = props;
  const { campaign: c, environmentId } = session;
  const selected = inputsOf(step)
    .filter((item) => item.port === port)
    .map((item) => item.input);
  const many = port === "references";
  const clip = port === "source" && step.kind === "video";
  const footage = step.kind === "graphic" || (step.kind === "reference" && port === "source");
  const files = useRef<HTMLInputElement>(null);
  const toggle = (input: StudioInput) => {
    const had = selected.some((item) => same(item, input));
    const others = many ? selected.filter((item) => !same(item, input)) : [];
    void session.edit({
      type: "node.input",
      shotId: shot.id,
      nodeId: step.id,
      port,
      inputs: had ? others : [...others, input],
    });
    if (!many) done();
  };
  const options: ReadonlyArray<{ input: StudioInput; name: string; person?: boolean }> = [
    ...(port === "source"
      ? []
      : shot.nodes
          .filter((n) => n.id !== step.id && (n.kind !== "video" || step.kind === "graphic"))
          .map((n) => ({ input: { type: "follow" as const, nodeId: n.id }, name: n.name }))),
    ...(cast && !clip ? c.characters : []).map((ch) => ({
      input: { type: "character" as const, characterId: ch.id },
      name: ch.name,
      person: true,
    })),
    ...c.assets
      .filter(
        (a) =>
          !a.simulated &&
          (clip ? a.kind === "video" : a.kind === "image" || (a.kind === "video" && footage)),
      )
      .toReversed()
      .map((a) => ({ input: { type: "asset" as const, assetId: a.id }, name: a.name })),
  ];
  return (
    <div className="grid gap-2">
      <div className="grid max-h-64 grid-cols-4 gap-2 overflow-auto">
        {options.map(({ input, name, person }) => {
          const found = resolveInput(shot, input, c);
          const asset = found.ok ? c.assets.find((a) => a.id === found.assetId) : undefined;
          return (
            <div key={JSON.stringify(input)} className="grid min-w-0 gap-0.5 text-center">
              <PictureButton
                label={name}
                picked={selected.some((item) => same(item, input))}
                onClick={() => toggle(input)}
                className={person ? "aspect-square rounded-full" : "aspect-square"}
              >
                <Frame environmentId={environmentId} asset={asset} thumbnail />
              </PictureButton>
              {input.type === "asset" ? null : (
                <span className="truncate text-xs" dir="auto">
                  {name}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between">
        <input
          ref={files}
          type="file"
          hidden
          multiple={many}
          accept={
            clip
              ? MOVIES
              : "image/png,image/jpeg,image/gif,image/webp" + (footage ? "," + MOVIES : "")
          }
          onChange={(event) => {
            const added = [...(event.target.files ?? [])];
            event.target.value = "";
            if (added.length === 0) return;
            done();
            for (const file of added)
              void session.upload(file, { shotId: shot.id, nodeId: step.id, as: port });
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          disabled={session.busy}
          onClick={() => files.current?.click()}
        >
          <ImagePlusIcon />
          {gt`Add from this computer`}
        </Button>
        <IconAction label={gt`Library`} onClick={openLibrary}>
          <LibraryIcon />
        </IconAction>
      </div>
    </div>
  );
}

/** The files behind one of a step's inputs, as far as they exist yet. */
const assetsAt = ({ session: { campaign: c }, shot, step }: StepProps, port: StudioPort) =>
  inputsOf(step)
    .filter((item) => item.port === port)
    .flatMap(({ input }) => {
      const found = resolveInput(shot, input, c);
      const asset = found.ok ? c.assets.find((a) => a.id === found.assetId) : undefined;
      return asset ? [asset] : [];
    });

function PortPopover({
  port,
  trigger,
  choices,
  children,
  ...props
}: StepProps & {
  port: StudioPort;
  choices?: readonly StudioPort[];
  trigger: ReactElement;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState(false);
  const [selected, select] = useState(port);
  const active = choices?.includes(selected) ? selected : port;
  const names = usePortNames(props.step.kind);
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
        <PopoverPopup width="sm" padding="compact" align="start">
          {choices && choices.length > 1 ? (
            <div className="mb-2 flex flex-wrap items-center gap-0.5">
              {choices.map((choice) => (
                <ComposerControl
                  key={choice}
                  size="xs"
                  aria-pressed={active === choice}
                  onClick={() => select(choice)}
                >
                  {names[choice]}
                </ComposerControl>
              ))}
            </div>
          ) : null}
          <InputPicker
            key={active}
            {...props}
            port={active}
            done={() => setOpen(false)}
            openLibrary={() => {
              setOpen(false);
              setLibrary(true);
            }}
          />
        </PopoverPopup>
      </Popover>
      {library ? (
        <Suspense fallback={null}>
          <StudioLibrary session={props.session} close={() => setLibrary(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

const PORT_ICONS = {
  source: ImageIcon,
  startFrame: ImageIcon,
  endFrame: ArrowRightToLineIcon,
  references: UserRoundIcon,
} satisfies Record<StudioPort, unknown>;

/** What a step looks at: its picture, or an empty slot to fill. */
export function PortChip({ port, ...props }: StepProps & { port: StudioPort }) {
  const name = usePortNames(props.step.kind)[port];
  const assets = assetsAt(props, port);
  const Icon = PORT_ICONS[port];
  return (
    <PortPopover
      {...props}
      port={port}
      trigger={
        <ComposerControl size="xs" disabled={props.shot.locked} aria-label={name} title={name} />
      }
    >
      {assets.length === 0 ? <Icon /> : null}
      {assets.slice(0, 3).map((asset) => (
        <span key={asset.id} className="size-5 overflow-hidden rounded bg-black">
          <Frame environmentId={props.session.environmentId} asset={asset} thumbnail />
        </span>
      ))}
    </PortPopover>
  );
}
