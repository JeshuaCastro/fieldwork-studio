import type { StudioAsset, StudioCharacter, StudioProfile } from "@t3tools/contracts";
import { approvedPhotos } from "@t3tools/shared/studio/profile";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ImagePlusIcon,
  LibraryIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Textarea } from "../ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { ProviderMark } from "./BrandLogo";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { draftOf, RightsFields, rightsOf } from "./RightsFields";
import { Frame, PictureButton } from "./StudioMedia";
import type { Session } from "./useStudio";

interface Photo {
  assetId: string;
  role: string;
}

const PICTURES = "image/png,image/jpeg,image/gif,image/webp";
const REFERENCE = "Reference";
/** The contract refuses longer text. */
const LONGEST = 1000;

const TEXT_FIELDS = [
  "voice",
  "accent",
  "speech",
  "personality",
  "wardrobe",
  "environments",
  "filming",
  "terms",
  "packaging",
  "usage",
] as const;
type TextField = (typeof TEXT_FIELDS)[number];

const linesOf = (text: string) =>
  text
    .split("\n")
    .map((item) => item.trim())
    .filter((item) => item !== "");

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid content-start gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** Pictures that show who or what this is. The first is the one a model gets. */
function Photos({
  session,
  photos,
  waiting,
  product,
  uploading,
  onChange,
  onFiles,
}: {
  session: Session;
  photos: ReadonlyArray<Photo>;
  /** Suggested by the assistant and not yet accepted. */
  waiting: ReadonlyArray<Photo>;
  product: boolean;
  uploading: boolean;
  onChange: (next: ReadonlyArray<Photo>) => void;
  onFiles: (files: ReadonlyArray<File>) => void;
}) {
  const gt = useGT();
  const file = useRef<HTMLInputElement>(null);
  const { campaign: c, environmentId } = session;
  const images = c.assets.filter((a) => a.kind === "image" && !a.simulated).toReversed();
  const assetOf = (id: string): StudioAsset | undefined => c.assets.find((a) => a.id === id);
  const nameOf = (id: string) => assetOf(id)?.name ?? gt`Picture`;
  const without = (id: string) => photos.filter((photo) => photo.assetId !== id);
  const roles = [
    { id: REFERENCE, name: product ? gt`Product` : gt`Look` },
    ...(product
      ? [
          { id: "Packaging", name: gt`Packaging` },
          { id: "In use", name: gt`In use` },
        ]
      : [
          { id: "Face", name: gt`Face` },
          { id: "Outfit", name: gt`Outfit` },
          { id: "Setting", name: gt`Setting` },
        ]),
  ];
  return (
    <div role="group" aria-label={gt`Pictures`} className="flex flex-wrap items-start gap-2">
      {photos.map((photo, place) => {
        const name = nameOf(photo.assetId);
        return (
          <div key={photo.assetId} className="grid w-20 justify-items-center gap-1">
            <div className="relative size-20">
              <PictureButton
                label={
                  place === 0
                    ? gt`${{ name }}, main picture`
                    : gt`Make ${{ name }} the main picture`
                }
                picked={place === 0}
                onClick={() => onChange([photo, ...without(photo.assetId)])}
                className="size-full"
              >
                <Frame environmentId={environmentId} asset={assetOf(photo.assetId)} thumbnail />
              </PictureButton>
              <span className="absolute end-0.5 top-0.5 rounded-md bg-background/85">
                <IconAction
                  label={gt`Take out ${{ name }}`}
                  size="icon-micro"
                  onClick={() => onChange(without(photo.assetId))}
                >
                  <XIcon />
                </IconAction>
              </span>
            </div>
            {photos.length > 1 ? (
              <Choice
                size="xs"
                label={gt`What ${{ name }} shows`}
                value={photo.role}
                options={
                  roles.some((role) => role.id === photo.role)
                    ? roles
                    : [{ id: photo.role, name: photo.role }, ...roles]
                }
                onChange={(role) =>
                  onChange(
                    photos.map((item) =>
                      item.assetId === photo.assetId ? { ...item, role } : item,
                    ),
                  )
                }
              />
            ) : null}
          </div>
        );
      })}
      {waiting.map((photo) => (
        <PictureButton
          key={photo.assetId}
          label={gt`Use suggested picture ${{ name: nameOf(photo.assetId) }}`}
          picked={false}
          onClick={() => onChange([...photos, photo])}
          className="size-20 border border-dashed"
        >
          <Frame environmentId={environmentId} asset={assetOf(photo.assetId)} thumbnail />
        </PictureButton>
      ))}
      <input
        ref={file}
        type="file"
        hidden
        multiple
        accept={PICTURES}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          onFiles(files);
        }}
      />
      <div className="flex gap-2">
        <IconAction
          label={gt`Add pictures`}
          size="icon-xl"
          variant="outline"
          disabled={uploading}
          onClick={() => file.current?.click()}
        >
          <ImagePlusIcon />
        </IconAction>
        {images.length > 0 ? (
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  size="icon-xl"
                  variant="outline"
                  aria-label={gt`Choose from the library`}
                  title={gt`Choose from the library`}
                />
              }
            >
              <LibraryIcon />
            </PopoverTrigger>
            <PopoverPopup width="sm" padding="compact" align="start">
              <div className="grid max-h-64 grid-cols-4 gap-2 overflow-auto">
                {images.map((asset) => {
                  const picked = photos.some((photo) => photo.assetId === asset.id);
                  return (
                    <PictureButton
                      key={asset.id}
                      label={asset.name}
                      picked={picked}
                      onClick={() =>
                        onChange(
                          picked
                            ? without(asset.id)
                            : [
                                ...photos,
                                waiting.find((photo) => photo.assetId === asset.id) ?? {
                                  assetId: asset.id,
                                  role: REFERENCE,
                                },
                              ],
                        )
                      }
                      className="aspect-square"
                    >
                      <Frame environmentId={environmentId} asset={asset} thumbnail />
                    </PictureButton>
                  );
                })}
              </div>
            </PopoverPopup>
          </Popover>
        ) : null}
      </div>
    </div>
  );
}

/** One person, product or place the brand reuses. A name is enough to save it. */
export function ProfileEditor({
  initialPhotoId,
  session,
  kind,
  record,
  onSaved,
  onCancel,
  onRemoved,
}: {
  session: Session;
  kind: StudioCharacter["kind"];
  initialPhotoId?: string | undefined;
  record?: StudioCharacter | undefined;
  onSaved: (id: string) => void;
  onCancel: () => void;
  /** Offers to remove the profile. Leave it out where someone is only passing through. */
  onRemoved?: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy, error } = session;
  const saved = record?.profile;
  const [name, setName] = useState(record?.name ?? "");
  const [description, setDescription] = useState(record?.description ?? "");
  const [photos, setPhotos] = useState<ReadonlyArray<Photo>>(() =>
    record
      ? approvedPhotos(record).map(({ assetId, role }) => ({ assetId, role }))
      : initialPhotoId
        ? [{ assetId: initialPhotoId, role: "" }]
        : [],
  );
  const [rights, setRights] = useState(() => draftOf(record?.rights));
  const [text, setText] = useState<Partial<Record<TextField, string>>>(() => ({ ...saved }));
  const [pace, setPace] = useState(saved?.pace);
  const [approved, setApproved] = useState(saved?.approvedProductIds);
  const [claims, setClaims] = useState(() => saved?.claims?.join("\n") ?? "");
  const [avoid, setAvoid] = useState(() => saved?.avoid?.join("\n") ?? "");
  const [more, setMore] = useState(
    () => Object.keys(saved ?? {}).filter((key) => key !== "terms").length > 0,
  );
  const [working, setWorking] = useState<"upload" | "save">();

  const person = kind === "actor" || kind === "character";
  const product = kind === "product";
  const products = c.characters.filter((item) => item.kind === "product");
  const waiting = (record?.references ?? []).filter(
    (ref) => ref.approval === "pending" && !photos.some((photo) => photo.assetId === ref.assetId),
  );
  const known = (c.characters.find((item) => item.id === record?.id)?.known ?? []).flatMap(
    ({ accountId, ...kept }) => {
      const account = c.connections.find((item) => item.id === accountId);
      return account ? [{ account, ...kept }] : [];
    },
  );

  const upload = async (files: ReadonlyArray<File>) => {
    const pictures = files.filter((item) => item.type.startsWith("image/"));
    if (pictures.length === 0 || working) return;
    setWorking("upload");
    for (const picture of pictures) {
      const id = (await session.upload(picture))?.id;
      // Going on would clear the reason this one failed.
      if (!id) break;
      setPhotos((now) =>
        now.some((photo) => photo.assetId === id)
          ? now
          : [...now, { assetId: id, role: REFERENCE }],
      );
    }
    setWorking(undefined);
  };

  const profileOf = (): StudioProfile => {
    const words: Partial<Record<TextField, string>> = {};
    for (const field of TEXT_FIELDS) {
      const value = text[field]?.trim();
      if (value) words[field] = value;
    }
    const allowed = linesOf(claims);
    const avoided = linesOf(avoid);
    return {
      ...words,
      // Measured on the sheet, not here.
      ...(saved?.size ? { size: saved.size } : {}),
      ...(pace ? { pace } : {}),
      ...(approved ? { approvedProductIds: approved } : {}),
      ...(allowed.length > 0 ? { claims: allowed } : {}),
      ...(avoided.length > 0 ? { avoid: avoided } : {}),
    };
  };

  const save = async () => {
    setWorking("save");
    const profile = profileOf();
    const result = await run({
      type: "character.save",
      campaignId: c.id,
      ...(record ? { characterId: record.id } : {}),
      name: name.trim(),
      kind,
      description: description.trim(),
      references: [
        ...photos.map(({ assetId, role }) => ({ assetId, role, approval: "approved" as const })),
        // Pictures that were waiting or turned down stay on record that way.
        ...(record?.references ?? []).filter(
          (ref) =>
            ref.approval !== "approved" && !photos.some((photo) => photo.assetId === ref.assetId),
        ),
      ],
      primaryAssetId: photos[0]?.assetId ?? null,
      rights: rightsOf(rights, record?.rights),
      ...(saved || Object.keys(profile).length > 0 ? { profile } : {}),
    });
    setWorking(undefined);
    const id = result?.id ?? (result ? record?.id : undefined);
    if (id) onSaved(id);
  };

  const words = (field: TextField, label: string, placeholder: string, long = false) => {
    const props = {
      value: text[field] ?? "",
      placeholder,
      maxLength: LONGEST,
      onChange: (e: { target: { value: string } }) => {
        const { value } = e.target;
        setText((now) => ({ ...now, [field]: value }));
      },
    };
    return (
      <Field label={label}>{long ? <Textarea rows={1} {...props} /> : <Input {...props} />}</Field>
    );
  };

  return (
    <form
      className="grid gap-4 text-sm"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        void upload([...e.dataTransfer.files]);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        // This form can open inside another one.
        e.stopPropagation();
        void save();
      }}
    >
      {error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <Input
        required
        aria-label={gt`Name`}
        placeholder={gt`Name`}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Textarea
        rows={2}
        aria-label={gt`Looks like`}
        placeholder={gt`Looks like…`}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <Photos
        session={session}
        photos={photos}
        waiting={waiting}
        product={product}
        uploading={working === "upload"}
        onChange={setPhotos}
        onFiles={(files) => void upload(files)}
      />
      {known.length > 0 && record ? (
        <ul className="flex flex-wrap gap-1" aria-label={gt`Kept for ${{ name }}`}>
          {known.map(({ account, tool, item }) => (
            <li
              key={account.id + tool}
              className="flex items-center gap-1.5 rounded-md bg-muted py-0.5 ps-2 pe-0.5"
            >
              <ProviderMark provider={account.provider} className="size-3.5" />
              <span className="max-w-40 truncate" dir="auto">
                {item.title}
              </span>
              <IconAction
                label={gt`Remove`}
                size="icon-micro"
                disabled={busy}
                onClick={() =>
                  void run({
                    type: "character.keep",
                    campaignId: c.id,
                    characterId: record.id,
                    accountId: account.id,
                    tool,
                    item: null,
                  })
                }
              >
                <XIcon />
              </IconAction>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid gap-2">
        <RightsFields value={rights} onChange={setRights} />
        {person && (rights.status === "cleared" || text.terms) ? (
          <Input
            aria-label={gt`Limits on their permission`}
            placeholder={gt`Any limits, such as no paid ads`}
            maxLength={LONGEST}
            value={text.terms ?? ""}
            onChange={(e) => {
              const { value } = e.target;
              setText((now) => ({ ...now, terms: value }));
            }}
          />
        ) : null}
      </div>
      {person || product ? (
        <Collapsible open={more} onOpenChange={setMore}>
          <div className="-ms-2.5">
            <CollapsibleTrigger render={<Button type="button" variant="ghost" size="sm" />}>
              {product ? gt`Packaging, use and claims` : gt`Voice, style and products`}
              <ChevronDownIcon className={more ? "rotate-180" : ""} />
            </CollapsibleTrigger>
          </div>
          <CollapsiblePanel>
            <div className="grid gap-3 pt-3">
              {person ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {words("voice", gt`Voice`, gt`Warm, a little raspy`)}
                    {words("accent", gt`Accent`, gt`Glasgow`)}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">{gt`Pace`}</span>
                    <ToggleGroup
                      aria-label={gt`Pace`}
                      value={pace ? [pace] : []}
                      onValueChange={([next]) =>
                        setPace((["slow", "natural", "fast"] as const).find((p) => p === next))
                      }
                    >
                      <ToggleGroupItem value="slow">{gt`Slow`}</ToggleGroupItem>
                      <ToggleGroupItem value="natural">{gt`Natural`}</ToggleGroupItem>
                      <ToggleGroupItem value="fast">{gt`Fast`}</ToggleGroupItem>
                    </ToggleGroup>
                  </div>
                  {words(
                    "speech",
                    gt`Speech habits`,
                    gt`Opens with “okay, so”, laughs mid-sentence`,
                    true,
                  )}
                  {words("personality", gt`Personality`, gt`Dry, curious, never salesy`, true)}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {words("wardrobe", gt`Wardrobe`, gt`Big knits, gold hoops`, true)}
                    {words(
                      "environments",
                      gt`Where they film`,
                      gt`Small kitchen, parked car`,
                      true,
                    )}
                  </div>
                  {words(
                    "filming",
                    gt`Filming style`,
                    gt`Front camera at arm’s length, window light`,
                    true,
                  )}
                  {products.length > 0 || approved ? (
                    <div role="group" aria-label={gt`Approved products`} className="grid gap-1.5">
                      <span className="text-xs text-muted-foreground">{gt`Approved products`}</span>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          type="button"
                          size="xs"
                          variant={approved ? "ghost-muted" : "outline"}
                          aria-pressed={approved === undefined}
                          onClick={() => setApproved(undefined)}
                        >
                          {approved ? null : <CheckIcon />}
                          {gt`Any`}
                        </Button>
                        {products.map(({ id, name: title }) => {
                          const picked = approved?.includes(id) === true;
                          return (
                            <Button
                              key={id}
                              type="button"
                              size="xs"
                              variant={picked ? "outline" : "ghost-muted"}
                              aria-pressed={picked}
                              onClick={() =>
                                setApproved(
                                  picked
                                    ? approved.filter((item) => item !== id)
                                    : [...(approved ?? []), id],
                                )
                              }
                            >
                              {picked ? <CheckIcon /> : null}
                              <span className="max-w-40 truncate" dir="auto">
                                {title}
                              </span>
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  {words("packaging", gt`Packaging`, gt`Matte white bottle, black cap`, true)}
                  {words("usage", gt`How it’s used`, gt`Two pumps on damp skin`, true)}
                  <Field label={gt`Approved claims`}>
                    <Textarea
                      rows={2}
                      maxLength={LONGEST}
                      placeholder={gt`One per line`}
                      value={claims}
                      onChange={(e) => setClaims(e.target.value)}
                    />
                  </Field>
                  <Field label={gt`Avoid`}>
                    <Textarea
                      rows={2}
                      maxLength={LONGEST}
                      placeholder={gt`One per line`}
                      value={avoid}
                      onChange={(e) => setAvoid(e.target.value)}
                    />
                  </Field>
                </>
              )}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
      <div className="flex items-center gap-1">
        {record && onRemoved ? (
          <IconAction
            label={gt`Remove`}
            variant="ghost-destructive"
            disabled={busy || working !== undefined}
            onClick={() =>
              void run({
                type: "character.remove",
                campaignId: c.id,
                characterId: record.id,
              }).then((result) => {
                if (result) onRemoved();
              })
            }
          >
            <Trash2Icon />
          </IconAction>
        ) : null}
        <span className="ms-auto flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>{gt`Cancel`}</Button>
          <Button
            variant="send"
            type="submit"
            disabled={
              busy ||
              working !== undefined ||
              !name.trim() ||
              (rights.status === "cleared" && !rights.note.trim())
            }
          >{gt`Save`}</Button>
        </span>
      </div>
    </form>
  );
}
