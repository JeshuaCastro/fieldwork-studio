import type { StudioCsvKind } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { parseCsv } from "./delimited.ts";
import { inspectAdReport } from "./adReports.ts";
export { parseCsv } from "./delimited.ts";
export {
  inspectAdReport,
  readAdReport,
  adNetworks,
  isAdNetwork,
  adAccount,
  factAccount,
  adExample,
  normalizeAdId,
  bytesToReport,
  isNetworkAccount,
} from "./adReports.ts";
import type { DailyFact } from "./metrics.ts";

export interface ParsedOrder {
  readonly orderId: string;
  readonly createdAt: string | null;
  readonly day: string;
  readonly tag: string | null;
  readonly visitAgeSeconds: number | null;
  readonly paid: boolean;
  readonly canceled: boolean;
  readonly netCents: number;
}

export type ParsedResults =
  | {
      readonly kind: "facts";
      readonly rows: ReadonlyArray<DailyFact>;
      readonly problems: ReadonlyArray<string>;
    }
  | {
      readonly kind: "orders";
      readonly rows: ReadonlyArray<ParsedOrder>;
      readonly problems: ReadonlyArray<string>;
    };

/** Meta writes the same account with and without this prefix. */
export const accountKey = (account: string) => account.trim().replace(/^act_/u, "");

const key = (header: string) =>
  header
    .toLowerCase()
    .replace(/\([^)]*\)/gu, "")
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();

const number = (text: string | undefined): number | null => {
  const cleaned = (text ?? "").replace(/[$€£,\s]/gu, "");
  if (cleaned === "" || cleaned === "-") return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
};
const cents = (text: string | undefined) => {
  const value = number(text);
  return value === null ? null : Math.round(value * 100);
};

const isoDay = (text: string | undefined): string | null => {
  const value = (text ?? "").trim();
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(value);
  if (iso !== null) return iso[1] ?? null;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(value);
  return us === null
    ? null
    : `${us[3]}-${(us[1] ?? "").padStart(2, "0")}-${(us[2] ?? "").padStart(2, "0")}`;
};

const COLUMNS = {
  accountId: ["account id", "ad account id", "account"],
  adId: ["ad id"],
  postId: ["post id", "media id", "video id", "permalink id"],
  day: ["day", "date", "reporting starts"],
  spend: ["amount spent", "spend", "cost"],
  impressions: ["impressions"],
  plays: ["3 second video plays", "three second video plays", "3s plays"],
  clicks: ["outbound clicks"],
  // One declared purchase column. Aliases overlap, so a second one is never added.
  purchases: ["website purchases", "purchases"],
  reach: ["reach", "accounts reached"],
  views: ["views", "video views", "plays"],
  orderId: ["order id", "id", "name", "order"],
  createdAt: ["created at", "order date", "date"],
  tag: ["utm content", "release tag", "last visit utm content"],
  visitAge: ["visit age seconds", "seconds since visit"],
  visitAt: ["last visit at", "visited at"],
  financial: ["financial status", "payment status"],
  canceledAt: ["cancelled at", "canceled at"],
  total: ["subtotal", "net sales", "total"],
  refunded: ["refunded amount", "refunds"],
} as const;

/** What an export holds, judged by its columns. */
export const csvKindOf = (text: string): StudioCsvKind | null => {
  const names = (parseCsv(text.slice(0, 20_000))[0] ?? []).map(key);
  const has = (field: keyof typeof COLUMNS) => COLUMNS[field].some((name) => names.includes(name));
  if (has("adId") || inspectAdReport(text)) return "ads_csv";
  if (has("postId")) return "posts_csv";
  return has("orderId") && (has("financial") || has("tag")) ? "orders_csv" : null;
};

export const parseResults = (
  kind: StudioCsvKind,
  text: string,
  fallbackAccount: string,
): ParsedResults => {
  const [header = [], ...body] = parseCsv(text);
  const names = header.map(key);
  const column = (field: keyof typeof COLUMNS) => {
    for (const name of COLUMNS[field]) {
      const index = names.indexOf(name);
      if (index !== -1) return index;
    }
    return -1;
  };
  const at = (row: ReadonlyArray<string>, index: number) => (index < 0 ? undefined : row[index]);
  const problems: Array<string> = [];

  if (kind === "orders_csv") {
    const orderId = column("orderId");
    const createdAt = column("createdAt");
    const tag = column("tag");
    if (orderId < 0 || createdAt < 0) {
      return {
        kind: "orders",
        rows: [],
        problems: ["The file needs an order ID and a created date."],
      };
    }
    if (tag < 0) problems.push("There is no utm_content column, so every order stays unassigned.");
    const financial = column("financial");
    if (financial < 0)
      problems.push("There is no payment status, so orders are treated as unpaid.");
    const rows: Array<ParsedOrder> = [];
    let skipped = 0;
    for (const row of body) {
      const created = (at(row, createdAt) ?? "").trim();
      const day = isoDay(created);
      const id = (at(row, orderId) ?? "").trim();
      if (day === null || id === "") {
        skipped += 1;
        continue;
      }
      const createdMs = Date.parse(created);
      const visitedMs = Date.parse(at(row, column("visitAt")) ?? "");
      const age = number(at(row, column("visitAge")));
      const status = (at(row, financial) ?? "").trim().toLowerCase();
      rows.push({
        orderId: id,
        createdAt: Number.isNaN(createdMs)
          ? null
          : DateTime.formatIso(DateTime.makeUnsafe(createdMs)),
        day,
        tag: (at(row, tag) ?? "").trim() || null,
        visitAgeSeconds:
          age ??
          (Number.isNaN(createdMs) || Number.isNaN(visitedMs)
            ? null
            : Math.round((createdMs - visitedMs) / 1000)),
        paid: ["paid", "partially_refunded", "partially refunded", "refunded"].includes(status),
        canceled: (at(row, column("canceledAt")) ?? "").trim() !== "",
        netCents:
          (cents(at(row, column("total"))) ?? 0) - (cents(at(row, column("refunded"))) ?? 0),
      });
    }
    if (skipped > 0) problems.push(`${skipped} rows had no order ID or date and were skipped.`);
    return { kind: "orders", rows, problems };
  }

  const id = column(kind === "ads_csv" ? "adId" : "postId");
  const day = column("day");
  const account = column("accountId");
  if (id < 0 || day < 0) {
    return {
      kind: "facts",
      rows: [],
      problems: [
        kind === "ads_csv"
          ? "The file needs an Ad ID and a Day column. Export at ad level with a daily breakdown."
          : "The file needs a Post ID and a Date column.",
      ],
    };
  }
  if (
    names.filter((name) => (COLUMNS.purchases as ReadonlyArray<string>).includes(name)).length > 1
  ) {
    problems.push("There are two purchase columns. Only website purchases are counted.");
  }
  if (kind === "ads_csv" && column("spend") < 0)
    problems.push("Spend is missing and stays unknown.");
  if (kind === "ads_csv" && column("purchases") < 0) {
    problems.push("Purchases are missing and stay unknown.");
  }
  if (account < 0 && fallbackAccount === "") {
    problems.push("There is no account ID, so ads match by ad ID alone.");
  }
  const rows: Array<DailyFact> = [];
  const seen = new Set<string>();
  let skipped = 0;
  let repeated = 0;
  for (const row of body) {
    const externalId = (at(row, id) ?? "").trim();
    const date = isoDay(at(row, day));
    // Ads Manager ends its export with a totals row that has no ad id.
    if (externalId === "" || date === null) {
      skipped += 1;
      continue;
    }
    const accountId = accountKey(at(row, account) ?? "") || accountKey(fallbackAccount);
    const identity = `${accountId}/${externalId}/${date}`;
    if (seen.has(identity)) {
      repeated += 1;
      continue;
    }
    seen.add(identity);
    rows.push({
      accountId,
      externalId,
      day: date,
      spendCents: cents(at(row, column("spend"))),
      impressions: number(at(row, column("impressions"))),
      threeSecondPlays: number(at(row, column("plays"))),
      outboundClicks: number(at(row, column("clicks"))),
      purchases: number(at(row, column("purchases"))),
      reach: number(at(row, column("reach"))),
      views: number(at(row, column("views"))),
    });
  }
  if (skipped > 0) problems.push(`${skipped} rows had no ID or date and were skipped.`);
  if (repeated > 0) {
    problems.push(
      `${repeated} rows repeat the same ad and day. Export without placement breakdowns to avoid this.`,
    );
  }
  return { kind: "facts", rows, problems };
};
