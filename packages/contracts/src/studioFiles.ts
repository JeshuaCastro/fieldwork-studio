import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString as Id } from "./baseSchemas.ts";

export const StudioFileService = Schema.Literals([
  "commons",
  "pexels",
  "pixabay",
  "drive",
  "dropbox",
  "printful",
]);
export type StudioFileService = typeof StudioFileService.Type;
const PrintfulStore = Schema.Struct({
  platform: Schema.Literals(["sync", "store"]),
  storeId: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,15}$/u))),
});
export type PrintfulStore = typeof PrintfulStore.Type;

export const StudioFileAccount = Schema.Struct({
  id: Id,
  clientId: Id,
  service: StudioFileService,
  label: Schema.String,
  personalDrive: Schema.optionalKey(Schema.Boolean),
  printful: Schema.optionalKey(PrintfulStore),
  needsSignIn: Schema.Boolean,
});
export type StudioFileAccount = typeof StudioFileAccount.Type;

const CreditUrl = Schema.String.check(
  Schema.isMaxLength(2400),
  Schema.isPattern(
    /^https:\/\/(?:(?:www\.)?(?:pexels\.com|pixabay\.com|creativecommons\.org)|commons\.wikimedia\.org)\/[^\s\p{Cc}]*$/u,
  ),
);
const CreditText = Schema.String.check(
  Schema.isMaxLength(340),
  Schema.isPattern(/^[^\p{Cc}\p{Cf}]*$/u),
);
export const StudioCredit = Schema.Struct({
  source: CreditText,
  title: CreditText,
  by: CreditText,
  page: CreditUrl,
  license: CreditText,
  terms: CreditUrl,
});
export type StudioCredit = typeof StudioCredit.Type;
const Info = {
  title: Schema.String,
  kind: Schema.Literals(["image", "video", "audio", "folder", "edit"]),
  preview: Schema.optionalKey(Schema.String),
  sample: Schema.optionalKey(Schema.String),
  credit: Schema.optionalKey(StudioCredit),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  seconds: Schema.optionalKey(Schema.Number),
  bytes: Schema.optionalKey(Schema.Number),
};
export const StudioFileChoice = Schema.Struct({
  /** Short lived reference. Only the host holds provider download URLs, paths and revisions. */
  pick: Id,
  ...Info,
});
export type StudioFileChoice = typeof StudioFileChoice.Type;
const ProductId = Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,17}$/u));
const PrintfulSummary = Schema.Struct({
  id: ProductId,
  title: Schema.String,
  preview: Schema.String,
  variants: Schema.Int,
  synced: Schema.Int,
});
export type PrintfulSummary = typeof PrintfulSummary.Type;
const PrintfulVariant = Schema.Struct({
  id: ProductId,
  title: Schema.String,
  sku: Schema.String,
  price: Schema.String,
  currency: Schema.String,
  status: Schema.Literals(["active", "unavailable", "unsynced", "unknown"]),
  photos: Schema.Array(StudioFileChoice),
});
export type PrintfulVariant = typeof PrintfulVariant.Type;
const PrintfulProduct = Schema.Struct({
  summary: PrintfulSummary,
  variants: Schema.Array(PrintfulVariant),
  cover: Schema.optionalKey(StudioFileChoice),
});
export type PrintfulProduct = typeof PrintfulProduct.Type;
export const StudioFilePage = Schema.Struct({
  items: Schema.Array(StudioFileChoice),
  next: Schema.optionalKey(Id),
});
export type StudioFilePage = typeof StudioFilePage.Type;
export const StudioStockSearch = {
  term: Id.check(Schema.isMaxLength(100)),
  kind: Schema.Literals(["image", "video"]),
  shape: Schema.Literals(["any", "portrait", "landscape", "square"]),
};
export const StudioStockFilter = Schema.Struct(StudioStockSearch);
export type StudioStockFilter = typeof StudioStockFilter.Type;
const Short = Id.check(Schema.isMaxLength(512));
const Secret = Id.check(Schema.isMaxLength(8192));
const Project = { campaignId: Id, expectedRevision: Schema.optional(Schema.Int) };
const Catalog = { clientId: Id, accountId: Id };
export const StudioFileLook = [
  Schema.Struct({
    type: Schema.Literal("files.products"),
    ...Catalog,
    query: Schema.String.check(Schema.isMaxLength(120)),
    offset: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(1_000_000),
    ),
  }),
  Schema.Struct({ type: Schema.Literal("files.product"), ...Catalog, productId: ProductId }),
] as const;
export const StudioFileCommand = [
  Schema.Struct({
    type: Schema.Literal("files.printful"),
    clientId: Id,
    token: Secret,
    store: PrintfulStore,
  }),
  Schema.Struct({ type: Schema.Literal("files.mockup"), ...Catalog, pick: Id }),
  Schema.Struct({
    type: Schema.Literal("files.key"),
    clientId: Id,
    service: Schema.Literals(["pexels", "pixabay"]),
    key: Secret,
  }),
  Schema.Struct({
    type: Schema.Literal("files.authorize"),
    clientId: Id,
    service: Schema.Literals(["drive", "dropbox"]),
    app: Schema.optionalKey(Schema.Struct({ id: Short, secret: Schema.optionalKey(Secret) })),
    personalDrive: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("files.finish"),
    attempt: Id,
    answer: Schema.optionalKey(Secret),
  }),
  Schema.Struct({ type: Schema.Literal("files.cancel"), attempt: Id }),
  Schema.Struct({ type: Schema.Literal("files.remove"), accountId: Id, clientId: Id }),
  Schema.Struct({
    type: Schema.Literal("files.browse"),
    clientId: Id,
    accountId: Id,
    stock: Schema.optionalKey(StudioStockFilter),
    folder: Schema.optionalKey(Id),
    next: Schema.optionalKey(Id),
  }),
  Schema.Struct({
    type: Schema.Literal("files.import"),
    ...Project,
    picks: Schema.Array(Id).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  }),
  Schema.Struct({
    type: Schema.Literal("files.prepare"),
    ...Project,
    accountId: Id,
    versionId: Id,
    file: Schema.Literals(["video", "cover", "package", "subtitles", "webvtt"]),
    packageSha256: Schema.optionalKey(Id),
  }),
  Schema.Struct({ type: Schema.Literal("files.send"), ...Project, ticket: Id }),
] as const;

export const StudioFileResult = {
  fileAccounts: Schema.optionalKey(Schema.Array(StudioFileAccount)),
  fileApps: Schema.optionalKey(Schema.Array(StudioFileService)),
  filePage: Schema.optionalKey(StudioFilePage),
  printfulProducts: Schema.optionalKey(
    Schema.Struct({
      items: Schema.Array(PrintfulSummary),
      total: Schema.Int,
      next: Schema.optionalKey(Schema.Int),
    }),
  ),
  printfulProduct: Schema.optionalKey(PrintfulProduct),
  transfer: Schema.optionalKey(
    Schema.Struct({
      ticket: Id,
      name: Schema.String,
      destination: Schema.String,
      bytes: Schema.Int,
    }),
  ),
  uploadedName: Schema.optionalKey(Schema.String),
};
