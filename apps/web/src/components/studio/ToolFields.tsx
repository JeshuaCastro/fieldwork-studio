import { displayChoice, modelLabel } from "./creativeLabels";
import type { StudioAsset, StudioConnection } from "@t3tools/contracts";
import { asObject, refId, toolTitle, type ToolObject } from "@t3tools/shared/studio/toolCatalog";
import {
  promptOf,
  rowsIn,
  valueAt,
  withFirstChoices,
  withMedia,
  withMediaLink,
  withPick,
  withValue,
  type ToolField,
} from "@t3tools/shared/studio/toolForm";
import { useGT } from "gt-react";
import {
  AudioLinesIcon,
  CheckIcon,
  ChevronDownIcon,
  ImageIcon,
  ImagePlusIcon,
  LibraryIcon,
  LinkIcon,
  PlusIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import { useState, type ReactElement } from "react";
import { ComposerControl } from "../chat/ComposerControl";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { RatioShape } from "./StepControls";
import { Frame, ImportButton, PictureButton } from "./StudioMedia";
import { ItemPicker } from "./ToolItems";
import type { Session } from "./useStudio";

export interface ToolFormProps {
  session: Session;
  account: StudioConnection;
  /** The names of the account's tools, which say where its ids come from. */
  tools: ReadonlyArray<string>;
  fields: ReadonlyArray<ToolField>;
  args: ToolObject;
  names: Readonly<Record<string, string>>;
  /** Changes build on the latest inputs, because an upload can finish while someone types. */
  onChange: (
    change: (args: ToolObject) => ToolObject,
    names?: Readonly<Record<string, string>>,
  ) => void;
}
type Of<Kind extends ToolField["kind"]> = ToolField & { readonly kind: Kind };

/** A question with one possible answer has nothing to ask. */
export const isSettled = (field: ToolField) =>
  field.kind === "choice" && field.required && field.options.length === 1;

const said = (option: string | number | boolean) =>
  typeof option === "string" && /^[a-z][a-z_ -]*$/u.test(option)
    ? toolTitle(option)
    : displayChoice(String(option), "Option");

const MEDIA_ICONS = { image: ImageIcon, video: VideoIcon, audio: AudioLinesIcon };

/** A field in an answer's `medias` list, or the plain file it stands for. */
const heldValue = (entry: unknown) =>
  typeof entry === "string" ? entry : String(asObject(entry).value ?? "");

function MediaPicker({
  session,
  field,
  held,
  add,
  link,
}: {
  session: Session;
  field: Of<"media">;
  held: ReadonlyArray<string>;
  add: (asset: Pick<StudioAsset, "id" | "kind">) => void;
  link: (url: string) => void;
}) {
  const gt = useGT();
  const { campaign: c, environmentId } = session;
  const [url, setUrl] = useState("");
  const fits = (asset: StudioAsset | undefined): asset is StudioAsset =>
    asset !== undefined &&
    !asset.simulated &&
    asset.kind !== "file" &&
    field.accepts.includes(asset.kind);
  const people = c.characters.flatMap((record) => {
    const asset = c.assets.find((a) => a.id === record.primaryAssetId);
    return fits(asset) ? [{ record, asset }] : [];
  });
  return (
    <div className="grid gap-2">
      <div className="grid max-h-64 grid-cols-4 gap-2 overflow-auto">
        {people.map(({ record, asset }) => (
          <PictureButton
            key={record.id}
            label={record.name}
            picked={held.includes(asset.id)}
            onClick={() => add(asset)}
            className="aspect-square rounded-full"
          >
            <Frame environmentId={environmentId} asset={asset} thumbnail />
          </PictureButton>
        ))}
        {c.assets
          .filter(fits)
          .toReversed()
          .map((asset) => (
            <PictureButton
              key={asset.id}
              label={asset.name}
              picked={held.includes(asset.id)}
              onClick={() => add(asset)}
              className="aspect-square"
            >
              <Frame environmentId={environmentId} asset={asset} thumbnail />
              {asset.kind === "audio" ? (
                <span className="absolute inset-x-1 bottom-1 truncate text-2xs" dir="auto">
                  {asset.name}
                </span>
              ) : null}
            </PictureButton>
          ))}
      </div>
      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (URL.canParse(url.trim())) link(url.trim());
        }}
      >
        <ImportButton
          disabled={session.busy}
          label={gt`Add from this computer`}
          accept={field.accepts.map((kind) => kind + "/*").join(",")}
          onFile={(file) =>
            void session.upload(file).then((result) => {
              const kind = field.accepts.find((name) => file.type.startsWith(name + "/"));
              if (result?.id && kind) add({ id: result.id, kind });
            })
          }
        >
          <ImagePlusIcon />
        </ImportButton>
        <Input
          size="sm"
          type="url"
          aria-label={gt`Link to a file`}
          placeholder={gt`Paste a link`}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
      </form>
    </div>
  );
}

/** The files a tool works on: each one as a picture, and a place for the next. */
export function MediaSlots({
  field,
  ...props
}: Pick<ToolFormProps, "session" | "args" | "fields" | "onChange"> & { field: Of<"media"> }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { session, args, fields, onChange } = props;
  const { campaign: c, environmentId } = session;
  const now = valueAt(args, field.path);
  const entries: ReadonlyArray<unknown> = Array.isArray(now) ? now : now ? [now] : [];
  const kinds = field.accepts.length === 1 ? field.accepts[0] : undefined;
  const Icon = kinds ? MEDIA_ICONS[kinds] : LibraryIcon;
  const replace = (next: ReadonlyArray<unknown>) =>
    onChange((latest) =>
      withValue(
        latest,
        field.path,
        next.length === 0 ? undefined : field.many ? next : next.at(-1),
      ),
    );
  return (
    <>
      {entries.map((entry, index) => {
        const value = heldValue(entry);
        const id = refId(value);
        const asset = c.assets.find((a) => a.id === id);
        const role = asObject(entry).role;
        const roles = field.roles?.filter(
          (name) =>
            asset === undefined || name.includes(asset.kind) || !/image|video|audio/u.test(name),
        );
        return (
          <span key={value} className="grid justify-items-center gap-0.5">
            <span className="relative">
              <span
                role="img"
                aria-label={asset?.name ?? value}
                className="block size-14 overflow-hidden rounded-lg bg-muted"
              >
                {asset ? (
                  <Frame environmentId={environmentId} asset={asset} thumbnail />
                ) : (
                  <span className="grid size-full place-content-center text-muted-foreground">
                    <LinkIcon className="size-4" />
                  </span>
                )}
              </span>
              <span className="absolute -end-1 -top-1">
                <IconAction
                  label={gt`Remove`}
                  size="icon-micro"
                  variant="media-close"
                  onClick={() => replace(entries.filter((_, place) => place !== index))}
                >
                  <XIcon />
                </IconAction>
              </span>
            </span>
            {roles && roles.length > 1 && typeof role === "string" ? (
              <Choice
                size="xs"
                label={gt`Use as`}
                value={role}
                options={roles.map((id) => ({ id, name: said(id) }))}
                onChange={(next) =>
                  replace(
                    entries.map((item, place) =>
                      place === index ? { ...asObject(item), role: next } : item,
                    ),
                  )
                }
              />
            ) : null}
          </span>
        );
      })}
      {entries.length < field.most ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={field.label}
                className="grid size-14 shrink-0 cursor-pointer place-content-center justify-items-center gap-1 rounded-lg border border-dashed text-2xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              />
            }
          >
            <Icon className="size-4" />
            <span className="max-w-12 truncate">
              {field.path.at(-1) === "medias" ? gt`Add file` : field.label}
            </span>
          </PopoverTrigger>
          <PopoverPopup width="sm" padding="compact" align="start">
            <MediaPicker
              session={session}
              field={field}
              held={entries.flatMap((entry) => refId(heldValue(entry)) ?? [])}
              add={(asset) => {
                onChange((latest) => withMedia(latest, field, asset, fields));
                if (!field.many) setOpen(false);
              }}
              link={(url) => {
                onChange((latest) => withMediaLink(latest, field, url));
                setOpen(false);
              }}
            />
          </PopoverPopup>
        </Popover>
      ) : null}
    </>
  );
}

function Pick({ field, ...props }: ToolFormProps & { field: Of<"pick"> }) {
  const [open, setOpen] = useState(false);
  const { session, account, tools, args, names, fields, onChange } = props;
  const now = valueAt(args, field.path);
  const picked = (Array.isArray(now) ? now : now ? [now] : []).map(String);
  const name = picked.map((id) => names[id] ?? id).join(", ");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <ComposerControl
            size="xs"
            aria-label={name ? `${field.label}: ${name}` : field.label}
            title={field.about || undefined}
          />
        }
      >
        <span className="max-w-40 truncate" dir="auto">
          {name || field.label}
        </span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup width="md" padding="compact" align="start">
        <ItemPicker
          session={session}
          account={account}
          tool={field.from}
          tools={tools}
          picked={picked}
          onPick={(item) => {
            onChange((latest) => withPick(latest, field, item, fields), { [item.id]: item.title });
            if (!field.many) setOpen(false);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

function Options({
  field,
  args,
  onChange,
  session,
  account,
}: ToolFormProps & { field: Of<"choice"> }) {
  const [open, setOpen] = useState(false);
  const now = valueAt(args, field.path);
  const picked = Array.isArray(now) ? now : now === undefined ? [] : [now];
  const shown = picked.length > 0 ? picked : field.initial === null ? [] : [field.initial];
  const labelFor = (option: string | number | boolean) => {
    if (field.path.at(-1) === "model") {
      const m = session.campaign.models.find(
        (m) =>
          m.connectionId === account.id &&
          (m.id === option || m.id.replace(/^(video|image):/u, "") === option),
      );
      if (m) return modelLabel(m);
    }
    if (field.path.at(-1) === "mode") return displayChoice(String(option), field.label);
    return said(option);
  };
  const name = shown.map((option) => labelFor(option as string)).join(", ");
  const toggle = (option: string | number | boolean) => {
    const has = picked.includes(option);
    onChange((latest) =>
      withValue(
        latest,
        field.path,
        field.many
          ? has
            ? picked.length === 1
              ? undefined
              : picked.filter((item) => item !== option)
            : [...picked, option]
          : has && !field.required
            ? undefined
            : option,
      ),
    );
    if (!field.many) setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <ComposerControl
            size="xs"
            aria-label={name ? `${field.label}: ${name}` : field.label}
            title={field.about || field.label}
          />
        }
      >
        {shown.length === 1 ? <RatioShape ratio={String(shown[0])} /> : null}
        <span className="max-w-40 truncate">{name || field.label}</span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup padding="compact" align="start">
        <div className="grid max-h-72 min-w-32 overflow-auto">
          {field.options.map((option) => (
            <Button
              key={String(option)}
              size="sm"
              variant="ghost"
              className="justify-start"
              onClick={() => toggle(option)}
            >
              <RatioShape ratio={String(option)} />
              {labelFor(option)}
              {shown.includes(option) ? <CheckIcon className="ms-auto" /> : null}
            </Button>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Lines of the same kind, written one under another. */
export function Rows({ field, ...props }: ToolFormProps & { field: Of<"rows"> }) {
  const gt = useGT();
  const { args, onChange } = props;
  const saved = rowsIn(valueAt(args, field.path));
  const rows = saved.length > 0 ? saved : [{}];
  const change = (next: (rows: ReadonlyArray<ToolObject>) => ReadonlyArray<ToolObject>) =>
    onChange((latest) => {
      const now = rowsIn(valueAt(latest, field.path));
      const kept = next(now.length > 0 ? now : [{}]);
      return withValue(latest, field.path, kept.length > 0 ? kept : undefined);
    });
  return (
    <div role="group" aria-label={field.label} className="grid min-w-0 gap-1.5">
      {rows.map((saved, index) => {
        const row = withFirstChoices(field.fieldsOf(saved), saved);
        const fields = field.fieldsOf(row);
        const prompt = promptOf(fields);
        const form: ToolFormProps = {
          ...props,
          fields,
          args: row,
          onChange: (next, names) => {
            change((now) =>
              now.map((item, place) =>
                place === index ? next(withFirstChoices(field.fieldsOf(item), item)) : item,
              ),
            );
            if (names) onChange((latest) => latest, names);
          },
        };
        return (
          // Lines have no identity of their own: moving one is editing two.
          // oxlint-disable-next-line react/no-array-index-key
          <div key={index} className="flex items-start gap-1.5 rounded-lg bg-muted/60 p-2">
            <div className="grid min-w-0 flex-1 gap-1">
              {prompt ? (
                <Textarea
                  unstyled
                  className="block **:[textarea]:resize-none"
                  rows={1}
                  aria-label={`${prompt.label} ${index + 1}`}
                  placeholder={prompt.label + "…"}
                  value={String(valueAt(row, prompt.path) ?? "")}
                  onChange={(event) => {
                    const { value } = event.target;
                    form.onChange((now) => withValue(now, prompt.path, value || undefined));
                  }}
                />
              ) : null}
              <div className="flex flex-wrap items-center gap-1">
                {fields.map((item) =>
                  item === prompt || isSettled(item) ? null : item.kind === "media" ? (
                    <MediaSlots key={item.path.join("/")} {...form} field={item} />
                  ) : (
                    <SettingChip key={item.path.join("/")} {...form} field={item} />
                  ),
                )}
              </div>
            </div>
            {saved === rows[0] && rows.length === 1 ? null : (
              <IconAction
                label={gt`Remove`}
                size="icon-micro"
                onClick={() => change((now) => now.filter((_, place) => place !== index))}
              >
                <XIcon />
              </IconAction>
            )}
          </div>
        );
      })}
      {rows.length < field.most ? (
        <span>
          <IconAction
            label={gt`Add another`}
            size="icon-xs"
            onClick={() => change((now) => [...now, {}])}
          >
            <PlusIcon />
          </IconAction>
        </span>
      ) : null}
    </div>
  );
}

/** Extra fields without a declared schema still use typed inputs. */
function ExtraField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: unknown;
  onCommit: (value: unknown) => void;
}) {
  const gt = useGT();
  const [name, setName] = useState("");
  const list = Array.isArray(value);
  const nested = value !== null && typeof value === "object";
  const entries = nested ? Object.entries(value) : [];
  const add = (child: unknown) => {
    if (list) onCommit([...value, child]);
    else if (nested) {
      const key = name.trim();
      if (!key || Object.hasOwn(value, key)) return;
      onCommit({ ...value, [key]: child });
      setName("");
    } else onCommit(child);
  };
  return (
    <div className="grid min-w-0 flex-1 gap-1.5">
      {nested ? (
        entries.map(([key, item]) => {
          const title = list ? String(Number(key) + 1) : toolTitle(key);
          return (
            <div key={key} className="grid min-w-0 gap-1 rounded-lg border p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs">{title}</span>
                <IconAction
                  size="icon-xs"
                  label={gt`Remove ${{ title }}`}
                  onClick={() =>
                    onCommit(
                      list
                        ? value.filter((_, i) => i !== Number(key))
                        : Object.fromEntries(entries.filter(([k]) => k !== key)),
                    )
                  }
                >
                  <XIcon />
                </IconAction>
              </div>
              <ExtraField
                label={title}
                value={item}
                onCommit={(next) =>
                  onCommit(
                    list
                      ? value.map((v, i) => (i === Number(key) ? next : v))
                      : { ...value, [key]: next },
                  )
                }
              />
            </div>
          );
        })
      ) : typeof value === "boolean" ? (
        <Switch checked={value} aria-label={label} onCheckedChange={onCommit} />
      ) : value !== undefined ? (
        <Input
          size="sm"
          aria-label={label}
          type={typeof value === "number" ? "number" : "text"}
          value={String(value ?? "")}
          onChange={(e) =>
            onCommit(typeof value === "number" ? Number(e.target.value) : e.target.value)
          }
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-1">
        {nested && !list ? (
          <Input
            size="sm"
            aria-label={gt`Field name`}
            placeholder={gt`Field name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        ) : null}
        {nested || value === undefined ? (
          <Choice
            label={gt`Add value`}
            value=""
            options={[
              { id: "", name: gt`Add value` },
              { id: "text", name: gt`Text` },
              { id: "number", name: gt`Number` },
              { id: "toggle", name: gt`Switch` },
              { id: "group", name: gt`Group` },
              { id: "list", name: gt`List` },
            ]}
            onChange={(kind) => {
              if (kind)
                add(
                  kind === "list"
                    ? []
                    : kind === "group"
                      ? {}
                      : kind === "number"
                        ? 0
                        : kind === "toggle"
                          ? false
                          : "",
                );
            }}
          />
        ) : null}
        {value !== undefined ? (
          <Button
            variant="ghost-muted"
            size="xs"
            onClick={() => onCommit(undefined)}
          >{gt`Clear`}</Button>
        ) : null}
      </div>
    </div>
  );
}

/** One setting as the control people expect for it. */
function Control({ field, ...props }: ToolFormProps & { field: ToolField }) {
  const { args, onChange } = props;
  const value = valueAt(args, field.path);
  const set = (next: unknown) => onChange((latest) => withValue(latest, field.path, next));
  switch (field.kind) {
    case "choice":
      return <Options {...props} field={field} />;
    case "pick":
      return <Pick {...props} field={field} />;
    case "media":
      return (
        <span className="flex flex-wrap gap-2">
          <MediaSlots {...props} field={field} />
        </span>
      );
    case "toggle":
      return (
        <Switch
          size="sm"
          aria-label={field.label}
          checked={typeof value === "boolean" ? value : field.initial}
          onCheckedChange={set}
        />
      );
    case "number":
      return (
        <span className="w-20">
          <DraftInput
            type="number"
            size="sm"
            aria-label={field.label}
            min={field.min}
            max={field.max}
            step={field.whole ? 1 : "any"}
            value={typeof value === "number" ? String(value) : ""}
            placeholder={field.initial === null ? "" : String(field.initial)}
            onCommit={(next) => {
              if (next.trim() === "") set(undefined);
              else if (Number.isFinite(Number(next)))
                set(
                  Math.min(
                    field.max ?? Infinity,
                    Math.max(
                      field.min ?? -Infinity,
                      field.whole ? Math.round(Number(next)) : Number(next),
                    ),
                  ),
                );
            }}
          />
        </span>
      );
    case "list":
      return (
        <Textarea
          size="sm"
          rows={2}
          aria-label={field.label}
          value={Array.isArray(value) ? value.join("\n") : ""}
          onChange={(event) =>
            set(event.target.value === "" ? undefined : event.target.value.split("\n"))
          }
        />
      );
    case "rows":
      return <Rows {...props} field={field} />;
    case "json":
      return <ExtraField label={field.label} value={value} onCommit={set} />;
    case "text":
      return field.long ? (
        <Textarea
          size="sm"
          rows={2}
          aria-label={field.label}
          placeholder={field.initial}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => set(event.target.value || undefined)}
        />
      ) : (
        <Input
          size="sm"
          aria-label={field.label}
          placeholder={field.initial}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => set(event.target.value || undefined)}
        />
      );
  }
}

/** The provider's own words for something, for whoever hovers to ask. */
export function About({ text, children }: { text: string | undefined; children: ReactElement }) {
  return text ? (
    <Tooltip>
      <TooltipTrigger delay={600} render={children} />
      <TooltipPopup className="max-w-72">{text}</TooltipPopup>
    </Tooltip>
  ) : (
    children
  );
}

/** A setting with its name beside it, for the settings popover. */
export function SettingRow({ field, ...props }: ToolFormProps & { field: ToolField }) {
  const wide = ["json", "list", "rows", "text"].includes(field.kind);
  return (
    <div
      className={
        wide ? "grid gap-1" : "flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1"
      }
    >
      <About text={field.about}>
        <span>{field.label}</span>
      </About>
      <Control {...props} field={field} />
    </div>
  );
}

/** A setting short enough to sit in the composer's own row. */
export function SettingChip({ field, ...props }: ToolFormProps & { field: ToolField }) {
  const { args } = props;
  const value = valueAt(args, field.path);
  if (field.kind === "choice" || field.kind === "pick") return <Control {...props} field={field} />;
  const shown = value ?? ("initial" in field ? field.initial : null);
  if (field.kind === "toggle")
    return (
      <ComposerControl
        size="xs"
        aria-pressed={shown === true}
        title={field.about || undefined}
        onClick={() => props.onChange((latest) => withValue(latest, field.path, shown !== true))}
      >
        {field.label}
      </ComposerControl>
    );
  return (
    <Popover>
      <PopoverTrigger render={<ComposerControl size="xs" title={field.about || undefined} />}>
        <span className="max-w-40 truncate">
          {typeof shown === "string" || typeof shown === "number"
            ? `${field.label} ${shown}`
            : field.label}
        </span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup width="sm" padding="compact" align="start">
        <SettingRow {...props} field={field} />
      </PopoverPopup>
    </Popover>
  );
}
