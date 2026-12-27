import { CheckIcon, StarIcon } from "lucide-react";
import {
  ProviderInstanceId,
  type EnvironmentId,
  type StudioConnection,
  type StudioModel,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState, type ReactElement, type ReactNode } from "react";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { ModelPickerSidebar } from "../chat/ModelPickerSidebar";
import { ModelListRow } from "../chat/ModelListRow";
import { modelPickerModelKey } from "../chat/modelPickerKeys";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Combobox, ComboboxSearchInput, ComboboxList, ComboboxEmpty } from "../ui/combobox";
import { BrandLogo, ProviderMark, makerOf } from "./BrandLogo";
import { AGENT, AGENT_IMAGES } from "./batches";
import { modelLabel, modelFamilies, versionLabel } from "./creativeLabels";
import { useConnect } from "./creativeAccounts";

const Favorites = Schema.Array(Schema.String);
export const creativeKey = (model: StudioModel | null) =>
  model ? model.connectionId + "/" + model.id : AGENT;

export function CreativeModelPicker({
  environmentId,
  accounts,
  models,
  agent,
  current,
  disabled,
  conflicts,
  trigger,
  children,
  choose,
}: {
  environmentId: EnvironmentId;
  accounts: readonly StudioConnection[];
  models: readonly StudioModel[];
  agent?: boolean;
  current: string | undefined;
  disabled?: readonly string[];
  conflicts?: (model: StudioModel) => string[];
  trigger: ReactElement;
  children: ReactNode;
  choose: (model: StudioModel | null) => void;
}) {
  const gt = useGT();
  const connect = useConnect(environmentId);
  const [open, setOpen] = useState(false);
  const [query, search] = useState("");
  const [tab, select] = useState<ProviderInstanceId | "favorites" | null>(null);
  const [pending, confirm] = useState<StudioModel | null>(null);
  const [favorites, save] = useLocalStorage(
    "fieldwork:creative-favorites:" + environmentId,
    [],
    Favorites,
  );
  const input = useRef<HTMLInputElement>(null);
  const rail = accounts
    .filter((a) => a.status === "connected" && models.some((m) => m.connectionId === a.id))
    .map((a, index) => ({
      id: ProviderInstanceId.make("studio_" + index),
      connectionId: a.id,
      label: a.label,
      icon: <ProviderMark provider={a.provider} className="size-5" />,
      credits: a.credits,
    }));
  if (agent)
    rail.push({
      id: ProviderInstanceId.make(AGENT),
      connectionId: AGENT,
      label: "Codex",
      icon: <BrandLogo brand="openai" className="size-5" />,
      credits: null,
    });
  const [versions, setVersions] = useState<string | null>(null);
  const families: Array<Array<StudioModel | null>> = modelFamilies(models);
  if (agent) families.push([null]);
  const rows = families.flatMap((family) => {
    const model =
      family.find((m) => creativeKey(m) === current) ??
      family.find((m) => favorites.includes(creativeKey(m))) ??
      family[0] ??
      null;
    const account = rail.find((a) => a.connectionId === (model?.connectionId ?? AGENT));
    if (!account) return [];
    const slug = model?.id ?? AGENT;
    const name = model ? modelLabel(model) : AGENT_IMAGES;
    const key = creativeKey(model);
    const variants = family.filter((m) => m !== null);
    const detail =
      variants.length > 1
        ? gt`${{ count: variants.length }} versions`
        : model?.requiresStartFrame
          ? gt`Frame required`
          : model?.fromCredits != null
            ? gt`From ${{ credits: model.fromCredits }} credits`
            : "";
    return [
      {
        model,
        slug,
        name,
        detail,
        account,
        key,
        variants,
        value: modelPickerModelKey(account.id, slug),
      },
    ];
  });
  const family = rows.find((r) => r.key === versions);
  const selected = rows.find((r) => r.key === current);
  const active = tab ?? selected?.account.id ?? rail[0]?.id ?? "favorites";
  const account = rail.find((a) => a.id === active);
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const filtered = rows.filter((r) =>
    words.length
      ? words.every((w) =>
          [r.name, ...r.variants.map((m) => m.id), r.account.label]
            .join(" ")
            .toLowerCase()
            .includes(w),
        )
      : active === "favorites"
        ? favorites.includes(r.key) || r.variants.some((v) => favorites.includes(creativeKey(v)))
        : r.account.id === active,
  );
  const change = (value: boolean) => {
    setOpen(value);
    confirm(null);
    setVersions(null);
    search("");
    select(null);
  };
  const commit = (model: StudioModel | null) => {
    change(false);
    choose(model);
  };
  const pick = (model: StudioModel | null) => {
    const key = creativeKey(model);
    if (key === current) return change(false);
    if (disabled?.includes(key)) return;
    if (model && conflicts?.(model).length) return confirm(model);
    commit(model);
  };
  const settings = () => {
    change(false);
    connect("make");
  };
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      <PopoverPopup
        aria-label={gt`Choose model`}
        initialFocus={input}
        align="start"
        padding="none"
        touchBackdrop
        className="before:hidden"
      >
        {pending ? (
          <div className="grid max-w-80 gap-3 p-3 text-sm">
            {conflicts?.(pending).map((message) => (
              <p key={message}>{message}</p>
            ))}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => confirm(null)}>{gt`Cancel`}</Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => commit(pending)}
              >{gt`Switch`}</Button>
            </div>
          </div>
        ) : family ? (
          <div className="grid w-80 gap-1 p-2">
            <div className="flex items-center gap-2 border-b pb-2 text-sm font-medium">
              <Button
                variant="ghost-muted"
                size="xs"
                onClick={() => setVersions(null)}
              >{gt`Back`}</Button>
              {family.name}
            </div>
            {family.variants.map((m) => {
              const key = creativeKey(m);
              const label = versionLabel(m, family.variants);
              return (
                <div key={key} className="flex items-center gap-2">
                  <button
                    type="button"
                    className="flex flex-1 items-center justify-between rounded-lg px-2 py-2 text-start text-sm hover:bg-accent disabled:opacity-50"
                    disabled={current !== key && disabled?.includes(key)}
                    onClick={() => pick(m)}
                  >
                    {/^[0-9]+$/u.test(label) ? gt`Version ${{ label }}` : label}
                    {key === current ? <CheckIcon className="size-4" /> : null}
                  </button>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-pressed={favorites.includes(key)}
                    aria-label={gt`Favorite`}
                    onClick={() =>
                      save((old) =>
                        old.includes(key) ? old.filter((k) => k !== key) : [...old, key],
                      )
                    }
                  >
                    <StarIcon fill={favorites.includes(key) ? "currentColor" : "none"} />
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            className="relative flex h-86.5 max-h-(--available-height) w-[min(25rem,92vw)] overflow-hidden"
            data-model-picker-content="true"
          >
            <ModelPickerSidebar
              instanceEntries={[]}
              accounts={rail}
              selectedInstanceId={active}
              badgeTextByInstanceId={new Map()}
              onSelectInstance={(id) => {
                select(id);
                search("");
                input.current?.focus();
              }}
              onFocusSearch={() => input.current?.focus()}
              onAddProvider={settings}
            />
            <Combobox<string>
              inline
              open
              items={rows.map((r) => r.value)}
              filteredItems={filtered.map((r) => r.value)}
              filter={null}
              autoHighlight
              value={selected && selected.variants.length < 2 ? selected.value : null}
              onValueChange={(value) => {
                const row = rows.find((r) => r.value === value);
                if (!row) return;
                if (row.variants.length > 1) return setVersions(row.key);
                pick(row.model);
              }}
            >
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-s border-border/70 bg-muted/40">
                <ComboboxSearchInput
                  ref={input}
                  placeholder={gt`Search models...`}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <ComboboxEmpty>
                  {words.length ? gt`No matching models` : gt`Star a model to find it here.`}
                </ComboboxEmpty>
                <ComboboxList aria-label={gt`Models`} scrollAreaClassName="min-h-0 flex-1">
                  {filtered.map((r, index) => (
                    <ModelListRow
                      key={r.value}
                      index={index}
                      icon={
                        <BrandLogo
                          brand={r.model ? makerOf(r.name) : "openai"}
                          className="size-4"
                        />
                      }
                      instanceId={r.account.id}
                      slug={r.slug}
                      name={r.name}
                      providerDisplayName={r.account.label}
                      subProvider={
                        words.length || active === "favorites" ? r.account.label : r.detail
                      }
                      showInstanceBadge={false}
                      isSelected={r.key === current}
                      disabledReason={
                        r.variants.length < 2 && current !== r.key && disabled?.includes(r.key)
                          ? gt`Already in this batch`
                          : null
                      }
                      isFavorite={
                        favorites.includes(r.key) ||
                        r.variants.some((v) => favorites.includes(creativeKey(v)))
                      }
                      onToggleFavorite={() =>
                        save((old) =>
                          old.includes(r.key) ||
                          r.variants.some((v) => old.includes(creativeKey(v)))
                            ? old.filter(
                                (k) => k !== r.key && !r.variants.some((v) => creativeKey(v) === k),
                              )
                            : [...old, r.key],
                        )
                      }
                    />
                  ))}
                </ComboboxList>
                <div className="flex shrink-0 items-center justify-between gap-1 border-t px-2 py-1 text-xs text-muted-foreground">
                  <span className="truncate">
                    {words.length
                      ? gt`All providers`
                      : account
                        ? [
                            account.label,
                            account.credits === null
                              ? null
                              : gt`${{ count: account.credits }} left`,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : gt`Favorites`}
                  </span>
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={settings}
                  >{gt`Manage providers`}</Button>
                </div>
              </div>
            </Combobox>
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}
