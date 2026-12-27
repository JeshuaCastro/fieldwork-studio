import type { StudioAdImport, StudioAdNetwork } from "@t3tools/contracts";
import { parseCsv } from "./delimited.ts";
import type { DailyFact } from "./metrics.ts";

export const adNetworks = { tiktok_ads: "TikTok Ads", google_ads: "Google Ads" } satisfies Record<
  StudioAdNetwork,
  string
>;
export const isAdNetwork = (id: string): id is StudioAdNetwork =>
  id === "tiktok_ads" || id === "google_ads";
export const isNetworkAccount = (value: string) => /^@(google_ads|tiktok_ads):/u.test(value);
export const adAccount = (network: StudioAdNetwork, input: string) => {
  const value = input.trim().replace(/^'(?=\d)/u, "");
  return network === "google_ads" && /^\d{3}-\d{3}-\d{4}$/u.test(value)
    ? value.replaceAll("-", "")
    : value;
};
/** Provider-qualified storage keys keep the same advertiser and ad IDs on two networks separate. */
export const factAccount = (channel: string, account: string) =>
  isAdNetwork(channel) ? "@" + channel + ":" + adAccount(channel, account) : account;
export const normalizeAdId = (id: string) => {
  const value = id.trim().replace(/^'(?=\d)/u, "");
  return /^[0-9]{1,30}$/u.test(value) && /[1-9]/u.test(value) ? value : "";
};
export function bytesToReport(bytes: Uint8Array) {
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}
export const adExample = (network: StudioAdNetwork, currency: string) =>
  network === "tiktok_ads"
    ? "Advertiser ID,Ad ID,Ad name,By Day,Currency,Cost,Impressions,Clicks (destination),Video views,2-second video views,Purchases (website),Purchase value\r\n" +
      "7000012345678901234,7100012345678901234,Opening A,2026-12-01," +
      currency +
      ",75.00,5100,150,3100,1700,6,258.00\r\n"
    : "Customer ID,Ad ID,Ad,Day,Currency code,Cost,Impr.,Clicks,Views,Purchases,Purchase value\r\n" +
      "123-456-7890,810101010101,Opening B,2026-12-01," +
      currency +
      ",85.00,5400,189,2700,5.5,246.00\r\n";

const field = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const aliases = {
  id: ["ad id", "ad group ad ad id"],
  day: ["day", "date", "by day", "stat time day", "report date", "segments date"],
  label: ["ad name", "ad", "ad group ad ad name"],
  tiktok: ["advertiser id", "ad account id", "account id"],
  google: ["customer id", "account id", "customer customer id"],
  currency: ["currency", "currency code", "account currency", "customer currency code"],
  cost: ["cost", "spend", "amount spent", "total cost"],
  impressions: ["impressions", "impr", "metrics impressions"],
  destination: ["clicks destination", "destination clicks", "outbound clicks"],
  views: ["video views", "views", "trueview views", "metrics video views"],
  two: ["2 second video views", "2s video views", "video watched 2s"],
  clicks: ["clicks", "metrics clicks"],
  conversions: ["conversions", "metrics conversions"],
  purchases: [
    "purchases website",
    "website purchases",
    "purchases web",
    "complete payment",
    "complete payments",
    "completed payments",
    "payments completed",
    "purchases",
    "purchase",
  ],
  value: [
    "purchase value website",
    "website purchase value",
    "total purchase value",
    "purchase value",
    "gross revenue website",
    "value of complete payment",
    "total complete payment value",
    "total value of purchases website",
  ],
  conversionValue: ["conv value", "conversion value", "metrics conversions value"],
} as const;
type Column = keyof typeof aliases;
const positions = (names: readonly string[], key: Column) =>
  names.flatMap((name, i) => ((aliases[key] as readonly string[]).includes(name) ? [i] : []));
const one = (names: readonly string[], key: Column) => positions(names, key)[0] ?? -1;
const currencySuffix = /\s*[([]([A-Za-z]{3})[)\]]\s*$/u;
const headerName = (raw: string) => field(raw.replace(currencySuffix, ""));
const cell = (row: readonly string[], index: number) => (row[index] ?? "").trim();
function formatOf(text: string) {
  const head = text.slice(0, 64000);
  for (const separator of [",", "\t", ";"]) {
    const lines = parseCsv(head, separator);
    for (const [index, header] of lines.slice(0, 10).entries()) {
      const names = header.map(headerName);
      if (one(names, "id") < 0 || one(names, "day") < 0) continue;
      const network: StudioAdNetwork | null = names.some((n) =>
        [
          "advertiser id",
          "clicks destination",
          "by day",
          "stat time day",
          "2 second video views",
          "purchases website",
        ].includes(n),
      )
        ? "tiktok_ads"
        : names.some((n) =>
              [
                "customer id",
                "customer customer id",
                "impr",
                "ad group ad ad id",
                "conv value",
                "metrics clicks",
              ].includes(n),
            ) || lines.slice(0, index).some((row) => row.some((c) => /^ads? report\b/iu.test(c)))
          ? "google_ads"
          : null;
      return { names, index, lines, separator, network };
    }
  }
  return null;
}
export function inspectAdReport(text: string) {
  const found = formatOf(text);
  if (!found) return null;
  const { names, index, lines, network, separator } = found;
  const row = lines.slice(index + 1).find((r) => !!normalizeAdId(cell(r, one(names, "id"))));
  const sample = row ?? [];
  return {
    network,
    advertiser: cell(sample, one(names, "tiktok")),
    customer: cell(sample, one(names, "google")),
    generic: one(names, "conversions") >= 0 && one(names, "purchases") < 0,
    decimalComma: separator !== "," && /,\d{1,2}$/u.test(cell(sample, one(names, "cost"))),
    regionalDate: /^\d{1,2}[./-]\d{1,2}[./-]\d{4}$/u.test(cell(sample, one(names, "day"))),
  };
}

const monthNames = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
function dayOf(value: string, dayFirst: boolean) {
  const make = (year: string, month: string, day: string) => {
    const y = Number(year);
    const m = Number(month);
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    const last = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m] ?? 0;
    if (Number(day) < 1 || Number(day) > last) return "";
    return [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  };
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?: 00:00:00)?$/u.exec(value);
  if (iso) return make(iso[1]!, iso[2]!, iso[3]!);
  const local = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/u.exec(value);
  if (local) return make(local[3]!, local[dayFirst ? 2 : 1]!, local[dayFirst ? 1 : 2]!);
  const english = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/u.exec(value);
  if (!english) return "";
  const month = monthNames.indexOf(english[1]!.slice(0, 3).toLowerCase()) + 1;
  return month ? make(english[3]!, String(month), english[2]!) : "";
}
const blank = (s: string) => /^(?:|--?|\u2014|n\/a)$/iu.test(s);
/** Reject unknown grouping and notation instead of shifting the amount by 100x. */
function decimal(raw: string, comma: boolean, money: boolean) {
  let text = raw.trim().replace(/[\u00a0\u202f]/gu, " ");
  if (/^\d{1,3}(?: \d{3})+(?:[.,]\d+)?$/u.test(text)) text = text.replaceAll(" ", "");
  if (comma) text = text.replace(/[.,]/gu, (c) => (c === "," ? "." : ","));
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,6})?$/u.test(text)) return null;
  const normalized = text.replaceAll(",", "");
  const n = Number(normalized);
  if (!Number.isFinite(n) || n > 1e12) return null;
  if (!money) return n;
  // Use decimal digits to round half a cent accurately even for inputs like 10.075.
  const [whole, fraction = ""] = normalized.split(".");
  const mills = Number(fraction.padEnd(3, "0").slice(0, 3));
  return Number(whole) * 100 + Math.round(mills / 10);
}
type Read = {
  kind: "facts";
  rows: DailyFact[];
  problems: string[];
  names: Map<string, string>;
  blocked?: string;
};
export function readAdReport(
  text: string,
  inputAccount: string,
  options: StudioAdImport,
  currency: string,
): Read {
  const { network, purchaseConversions, decimalComma = false, dayFirst = false } = options;
  const google = network === "google_ads";
  const brand = adNetworks[network];
  const result: Read = { kind: "facts", rows: [], problems: [], names: new Map() };
  const stop = (reason: string) => ({ ...result, rows: [], blocked: reason });
  const format = formatOf(text);
  if (!format) return stop("Choose a daily ad report with Ad ID and Day columns.");
  if (format.network && network !== format.network)
    return stop(
      "This file looks like a " +
        adNetworks[format.network] +
        " report. Check the selected source.",
    );
  const { names, index, separator } = format;
  const rows = parseCsv(text, separator, true);
  if (!rows.length) return stop("Check the quotation marks in the report.");
  const header = rows[index] ?? [];
  const fieldOf = (column: Column) => one(names, column);
  const accountColumn = google ? "google" : "tiktok";
  const account = adAccount(network, inputAccount);
  if (!normalizeAdId(account))
    return stop("Enter the numeric advertiser or customer ID for this report.");
  const money = fieldOf("cost");
  if (money < 0) return stop("Include Cost in the daily report.");
  const units = (index: number) => header[index]?.match(currencySuffix)?.[1]?.toUpperCase();
  const otherAccount = fieldOf(google ? "tiktok" : "google");
  if (otherAccount >= 0 && otherAccount !== fieldOf(accountColumn))
    return stop("Keep only the account column for the selected ad platform.");
  for (const key of [
    "id",
    "day",
    accountColumn,
    "cost",
    "purchases",
    "value",
    "currency",
    "impressions",
    "views",
    ...(google
      ? (["clicks", "conversions", "conversionValue"] as const)
      : (["two", "destination"] as const)),
  ] as const)
    if (positions(names, key).length > 1)
      return stop(
        "Keep one " + key + " column. Different attribution settings cannot be added together.",
      );
  const buys = fieldOf("purchases");
  const generic = google && buys < 0 && purchaseConversions === true && fieldOf("conversions") >= 0;
  const purchase = generic ? fieldOf("conversions") : buys;
  const value = generic ? fieldOf("conversionValue") : fieldOf("value");
  if ([units(money), purchase >= 0 ? units(value) : undefined].some((u) => u && u !== currency))
    return stop(
      "The report currency must match " + currency + ". Fieldwork does not convert amounts.",
    );
  if (purchase < 0)
    result.problems.push(
      "No purchase-only column. Purchases and cost per purchase will stay unknown.",
    );
  if (!google && fieldOf("destination") < 0)
    result.problems.push("Include Clicks (destination) to measure outbound clicks.");
  if (google && fieldOf("clicks") >= 0)
    result.problems.push("Google Ads clicks are shown separately from outbound clicks.");
  if (fieldOf("currency") < 0 && !units(money))
    result.problems.push("No currency column. Confirm that this report is in " + currency + ".");
  const seen = new Set<string>();
  const at = {
    id: fieldOf("id"),
    label: fieldOf("label"),
    account: fieldOf(accountColumn),
    currency: fieldOf("currency"),
    date: fieldOf("day"),
    impressions: fieldOf("impressions"),
    views: fieldOf("views"),
    two: fieldOf("two"),
    clicks: fieldOf("clicks"),
    destination: fieldOf("destination"),
  };
  for (let i = index + 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (
      row.some((s) => /^(?:grand total|total)(?:$|:|\s+of\s+\d+)/iu.test(s.trim())) &&
      !normalizeAdId(cell(row, at.id))
    )
      continue;
    const where = "Row " + String(i + 1) + ". ";
    if (row.length !== header.length)
      return stop(where + "Check the field separator and quoted numbers.");
    const externalId = normalizeAdId(cell(row, at.id));
    if (!externalId)
      return stop(
        where +
          "Use the original numeric ad ID from " +
          brand +
          ". Spreadsheet rounding cannot be undone.",
      );
    const rawAccount = cell(row, at.account);
    if (rawAccount && adAccount(network, rawAccount) !== account)
      return stop(where + "This row belongs to a different account. Export one account at a time.");
    const unit = cell(row, at.currency).toUpperCase();
    if (unit && unit !== currency)
      return stop(where + "Expected " + currency + " amounts. Check the currency in this export.");
    const day = dayOf(cell(row, at.date), dayFirst);
    if (!day) return stop(where + "Use daily dates, preferably YYYY-MM-DD.");
    const id = externalId + "/" + day;
    if (seen.has(id))
      return stop(
        where +
          "This ad already has a row for " +
          day +
          ". Remove placement, conversion and audience breakdowns.",
      );
    seen.add(id);
    let problem = "";
    const read = (column: number, kind: "money" | "count" | "credit" = "count") => {
      const raw = cell(row, column);
      if (blank(raw)) return null;
      const symbol = raw.match(/^[$€£¥]/u)?.[0];
      if (
        symbol &&
        (kind !== "money" ||
          !(
            symbol === "$"
              ? ["USD", "CAD", "NZD", "AUD", "SGD", "HKD", "MXN"]
              : symbol === "€"
                ? ["EUR"]
                : symbol === "£"
                  ? ["GBP"]
                  : ["JPY", "CNY"]
          ).includes(currency))
      ) {
        problem = "Check the currency of " + header[column] + ".";
        return null;
      }
      const number = decimal(symbol ? raw.slice(1) : raw, decimalComma, kind === "money");
      if (number === null || (kind === "count" && !Number.isSafeInteger(number))) {
        problem = "Check the number format in " + header[column] + ".";
        return null;
      }
      return number;
    };
    const clicks = read(google ? at.clicks : at.destination);
    const rowFact: DailyFact = {
      accountId: factAccount(network, account),
      externalId,
      day,
      spendCents: read(money, "money"),
      impressions: read(at.impressions),
      threeSecondPlays: null,
      outboundClicks: google ? null : clicks,
      nativeClicks: clicks,
      purchases: read(purchase, "credit"),
      reach: null,
      views: read(at.views),
      twoSecondPlays: google ? null : read(at.two),
      purchaseValueCents: purchase < 0 ? null : read(value, "money"),
    };
    if (problem) return stop(where + problem);
    if (rowFact.spendCents === null)
      return stop(
        where + "Daily spend is missing. Enter a known cost, including zero where appropriate.",
      );
    result.rows.push(rowFact);
    const name = cell(row, at.label)
      .replace(/[\p{Cf}\p{Cc}]/gu, " ")
      .slice(0, 120);
    if (name) result.names.set(externalId, name);
  }
  if (!result.rows.length) return stop("There are no daily ad rows in this report.");
  return result;
}
