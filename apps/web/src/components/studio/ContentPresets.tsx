import { modelLabel } from "./creativeLabels";
import { GenerationPrice } from "./GenerationOptions";
import { creativeKey } from "./CreativeModelPicker";
import { defaultParams, paramProblem } from "@t3tools/shared/studio/models";
import { FieldMark } from "../FieldworkDetails";
import type { StudioPreset } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { LOOK_PARTS, LOOKS } from "@t3tools/shared/studio/looks";
import { LookPicture } from "./LookRow";
import { Activity } from "./StudioLoading";
import { Trash2Icon, MessageCircleIcon, ImageIcon, VideoIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import type { Projects } from "./companyCover";

function PresetPreview({ preset }: { preset: StudioPreset }) {
  const tiles = LOOK_PARTS.flatMap((part) => {
    const choice = preset.look?.[part];
    return choice && Object.hasOwn(LOOKS[part].choices, choice) ? [{ part, choice }] : [];
  }).slice(0, 2);
  const Icon =
    preset.mode === "video" ? VideoIcon : preset.mode === "image" ? ImageIcon : MessageCircleIcon;
  return (
    <span
      aria-hidden="true"
      className="row-span-2 flex h-11 w-14 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
    >
      {tiles.length ? (
        tiles.map(({ part, choice }) => (
          <span
            key={part}
            className="flex size-11 shrink-0 overflow-hidden rounded-lg border-2 border-card not-first:-ms-8"
          >
            <LookPicture part={part} choice={choice} />
          </span>
        ))
      ) : (
        <Icon className="size-5" />
      )}
    </span>
  );
}

export function ContentPresets({
  projects,
  current,
  apply,
}: {
  projects: Projects;
  current: Omit<StudioPreset, "name">;
  apply: (preset: StudioPreset) => void;
}) {
  const gt = useGT();
  const { company, run, opening, guard } = projects;
  const saved = company?.presets ?? [];
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const [remove, confirm] = useState<string | null>(null);
  const [replace, select] = useState<StudioPreset | null>(null);
  const [brand, rename] = useState("");
  const hasContent =
    !!current.params || !!current.prompt.trim() || Object.values(current.look ?? {}).some(Boolean);
  const preview = replace ?? current;
  const model = (
    preview.mode === "video" ? projects.data?.videoModels : projects.data?.imageModels
  )?.find((m) => creativeKey(m) === preview.model);
  const params = model ? { ...defaultParams(model), ...preview.params } : {};
  const duplicate = saved.some((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  const close = () => {
    setOpen(false);
    confirm(null);
    select(null);
    setName("");
  };
  const save = () =>
    guard(async () => {
      const clientId =
        company?.id ??
        (
          await run({
            type: "client.save",
            name: brand.trim(),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            currency: "USD",
          })
        )?.id;
      if (!clientId) return;
      if (await run({ type: "preset.save", clientId, preset: { ...current, name: name.trim() } })) {
        toastManager.add({ type: "success", title: gt`Preset saved` });
        close();
      }
    });
  const load = (preset: StudioPreset) => {
    apply(preset);
    close();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (value) setOpen(true);
        else if (!opening) close();
      }}
    >
      <Button size="sm" variant="ghost-muted" onClick={() => setOpen(true)}>
        <FieldMark name="presets" />
        {gt`Presets`}
      </Button>
      <DialogPopup className="max-w-lg" data-studio-paper="">
        <DialogHeader>
          <DialogTitle>{gt`Content presets`}</DialogTitle>
          <DialogDescription>
            {company
              ? gt`Reuse your prompts and settings in ${{ name: company.name }}. Files stay out of presets.`
              : gt`Save a prompt or look for your company. Files stay out of presets.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 text-sm" inert={opening}>
            {saved.length ? (
              <ul className="divide-y">
                {saved.map((p) => (
                  <li key={p.name} className="flex items-center gap-2 py-2">
                    <button
                      type="button"
                      className="grid min-w-0 flex-1 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-xl p-2 text-start hover:bg-accent"
                      onClick={() => {
                        confirm(null);
                        if (hasContent) select(p);
                        else load(p);
                      }}
                    >
                      <PresetPreview preset={p} />
                      <span className="truncate font-medium">{p.name}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {[
                          p.mode === "agent"
                            ? gt`Agent`
                            : p.mode === "image"
                              ? gt`Image`
                              : gt`Video`,
                          p.prompt || (p.params ? gt`Model settings` : gt`Look only`),
                        ].join(" · ")}
                      </span>
                    </button>
                    {remove === p.name && company ? (
                      <>
                        <Button
                          size="xs"
                          variant="destructive"
                          onClick={() =>
                            void guard(async () => {
                              if (
                                await run({
                                  type: "preset.remove",
                                  clientId: company.id,
                                  name: p.name,
                                })
                              )
                                confirm(null);
                            })
                          }
                        >{gt`Delete preset`}</Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => confirm(null)}
                        >{gt`Cancel`}</Button>
                      </>
                    ) : (
                      <Button
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={gt`Delete ${{ name: p.name }}`}
                        onClick={() => {
                          select(null);
                          confirm(p.name);
                        }}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
            {model && !paramProblem(model, params) ? (
              <div className="grid gap-1 rounded-lg bg-muted/60 p-3 text-center">
                <span className="truncate text-sm font-medium">{modelLabel(model)}</span>
                <GenerationPrice
                  model={model}
                  environmentId={projects.environmentId}
                  account={projects.data?.connections.find((a) => a.id === model.connectionId)}
                  params={params}
                  count={
                    preview.split
                      ? Math.max(1, preview.prompt.split(/\r?\n/u).filter((s) => s.trim()).length)
                      : 1
                  }
                  references={false}
                />
              </div>
            ) : null}
            {replace ? (
              <div className="grid gap-3">
                <p>{gt`Replace the current prompt and settings with ${{ name: replace.name }}?`}</p>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => select(null)}>{gt`Cancel`}</Button>
                  <Button variant="send" onClick={() => load(replace)}>{gt`Use preset`}</Button>
                </div>
              </div>
            ) : hasContent ? (
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                {!company ? (
                  <label className="grid gap-1.5">
                    {gt`Company name`}
                    <Input
                      required
                      maxLength={64}
                      value={brand}
                      onChange={(e) => rename(e.target.value)}
                    />
                  </label>
                ) : null}
                <label className="grid gap-1.5">
                  {gt`Preset name`}
                  <Input
                    required
                    maxLength={64}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                {duplicate ? <p role="alert">{gt`Choose another name.`}</p> : null}
                <Button
                  variant="send"
                  type="submit"
                  disabled={
                    opening ||
                    !name.trim() ||
                    duplicate ||
                    (!company && !brand.trim()) ||
                    current.prompt.length > 12000
                  }
                >
                  {opening ? <Activity /> : null}
                  {gt`Save preset`}
                </Button>
                {current.prompt.length > 12000 ? (
                  <p role="alert">{gt`Presets can hold up to 12,000 characters.`}</p>
                ) : null}
              </form>
            ) : !saved.length ? (
              <p className="text-muted-foreground">{gt`Write a prompt or choose a look in the composer, then come back here to save it.`}</p>
            ) : null}
            {projects.error ? <p role="alert">{projects.error}</p> : null}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
