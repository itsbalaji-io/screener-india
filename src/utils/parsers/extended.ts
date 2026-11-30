import type { HTMLElement } from "node-html-parser";
import type {
  CategorizedDocuments,
  ConcallEntry,
  DocumentLink,
  FinancialTable,
  PredefinedScreenItem,
  QuickRatioItem,
  RatioGalleryData,
  RatioGalleryGroup,
  RelatedPartyTransaction,
  TableRow,
} from "../../types.js";
import { parseIndianNumber } from "../numbers.js";

function cleanText(el: HTMLElement | null | undefined): string {
  return (el?.text ?? "").replace(/\s+/g, " ").trim();
}

function resolveHref(href: string, baseUrl: string): string {
  if (!href) return "";
  if (href.startsWith("http://") || href.startsWith("https://")) return href;
  return `${baseUrl}${href.startsWith("/") ? "" : "/"}${href}`;
}

export function parseWarehouseId(root: HTMLElement, rawHtml?: string): number | undefined {
  for (const el of root.querySelectorAll("[data-warehouse-id]")) {
    const raw = el.getAttribute("data-warehouse-id");
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }

  for (const el of root.querySelectorAll(
    '[href*="/alerts/stock-"], [action*="/alerts/stock-"], [data-url*="/alerts/stock-"]',
  )) {
    const attr =
      el.getAttribute("href") ?? el.getAttribute("action") ?? el.getAttribute("data-url") ?? "";
    const match = attr.match(/\/alerts\/stock-(\d+)\//i);
    if (match?.[1]) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }

  if (rawHtml) {
    const match =
      rawHtml.match(/data-warehouse-id=["'](\d+)["']/i) ??
      rawHtml.match(/\/alerts\/stock-(\d+)\//i);
    if (match?.[1]) {
      const parsed = Number(match[1]);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    }
  }

  return undefined;
}

export function parseHtmlTable(table: HTMLElement | null): FinancialTable {
  if (!table) return { headers: [], rows: [] };

  const headerCells = table.querySelectorAll("thead tr th");
  const rawHeaders = headerCells.map((th) => cleanText(th));
  const headers = rawHeaders.map((h, i) => (i === 0 && !h ? "Name" : h || `Col${i}`));

  const rows: TableRow[] = [];
  for (const tr of table.querySelectorAll("tbody tr")) {
    const cells = tr.querySelectorAll("td, th");
    if (cells.length === 0) continue;
    const row: TableRow = {};
    cells.forEach((cell, idx) => {
      const key = headers[idx] ?? `Col${idx}`;
      row[key] = cleanText(cell);
    });
    rows.push(row);
  }

  return { headers, rows };
}

export function parseSegmentResultsTable(root: HTMLElement): FinancialTable {
  const table = root.querySelector("table.data-table") ?? root.querySelector("table");
  return parseHtmlTable(table);
}

export function parseRelatedPartyTransactions(
  root: HTMLElement,
  rawHtml?: string,
): {
  requiresLogin: boolean;
  headers: string[];
  transactions: RelatedPartyTransaction[];
} {
  const requiresLogin =
    root.querySelector("table.blur") !== null ||
    (rawHtml ? rawHtml.includes("Requires Login") : root.text.includes("Requires Login"));
  const table = root.querySelector("table.data-table") ?? root.querySelector("table");
  if (!table) {
    return { requiresLogin, headers: [], transactions: [] };
  }

  const headerCells = table.querySelectorAll("thead tr th");
  const headers = headerCells
    .map((th) => cleanText(th))
    .map((h, i) => (i === 0 && !h ? "Party" : h || `Col${i}`));

  const transactions: RelatedPartyTransaction[] = [];
  let currentParty = "";
  let currentRelationship: string | undefined;

  for (const tr of table.querySelectorAll("tbody tr")) {
    const cells = tr.querySelectorAll("td, th");
    if (cells.length === 0) continue;

    const firstCell = cells[0];
    const small = firstCell?.querySelector("small");
    if (small && cells.length <= 2) {
      currentRelationship = cleanText(small) || undefined;
      const full = cleanText(firstCell);
      currentParty = currentRelationship ? full.replace(currentRelationship, "").trim() : full;
      continue;
    }

    const rowLabel = cleanText(firstCell);
    const values: Record<string, string> = {};
    for (let i = 1; i < cells.length; i += 1) {
      const key = headers[i] ?? `Col${i}`;
      values[key] = cleanText(cells[i]);
    }

    const hasNumeric = Object.values(values).some((v) => v !== "");
    if (!hasNumeric && !rowLabel) continue;

    transactions.push({
      party: currentParty ? `${currentParty} - ${rowLabel}` : rowLabel,
      ...(currentRelationship ? { relationship: currentRelationship } : {}),
      values,
    });
  }

  return { requiresLogin, headers, transactions };
}

export function parsePredefinedScreens(
  root: HTMLElement,
  baseUrl = "https://www.screener.in",
): PredefinedScreenItem[] {
  const items: PredefinedScreenItem[] = [];
  const seen = new Set<string>();

  for (const a of root.querySelectorAll('a[href^="/screens/"]')) {
    const href = a.getAttribute("href") ?? "";
    const match = href.match(/^\/screens\/(\d+)\/([^/]+)\/?/);
    if (!match) continue;
    const id = Number(match[1]);
    const slug = match[2] ?? "";
    const key = `${id}:${slug}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const titleEl = a.querySelector("strong, .title, h3, h4") ?? a;
    const descEl = a.querySelector("p, .sub, small");
    const title = cleanText(titleEl) || slug.replace(/-/g, " ");
    const description = descEl ? cleanText(descEl) : undefined;

    items.push({
      id,
      slug,
      title,
      description: description ?? "",
      url: resolveHref(href, baseUrl),
    });
  }

  return items;
}

export function parseRatioGallery(root: HTMLElement): RatioGalleryData {
  const operators = root
    .querySelectorAll('button[onclick*="insertOperator"]')
    .map((btn) => cleanText(btn))
    .filter(Boolean);

  const groups: RatioGalleryGroup[] = [];
  const groupButtons = root.querySelectorAll('button[onclick*="showGroup"]');

  for (const btn of groupButtons) {
    const id = btn.getAttribute("value") ?? "";
    const label = cleanText(btn);
    if (!id) continue;

    const container = root.querySelector(`#${id}`) ?? root.querySelector(`[data-group="${id}"]`);
    const ratios = container
      ? container
          .querySelectorAll("button, a, .ratio-name")
          .map((el) => cleanText(el))
          .filter(Boolean)
      : [];

    groups.push({ id, label, ratios });
  }

  return { operators, groups };
}

export function parseCategorizedDocuments(
  root: HTMLElement,
  baseUrl = "https://www.screener.in",
): CategorizedDocuments {
  const annualReports: DocumentLink[] = [];
  const creditRatings: DocumentLink[] = [];
  const announcements: DocumentLink[] = [];
  const concalls: ConcallEntry[] = [];
  const other: DocumentLink[] = [];

  const docsSection = root.querySelector("section#documents");
  if (!docsSection) {
    return { annualReports, creditRatings, concalls, announcements, other };
  }

  for (const li of docsSection.querySelectorAll("li")) {
    const hrefLinks = li.querySelectorAll("a[href]");
    const notesBtn = li.querySelector('[data-url*="/concalls/summary/"]');
    const text = cleanText(li);

    const isConcall =
      li.querySelector('[data-url*="/concalls/summary/"]') !== null ||
      hrefLinks.some((a) => /transcript|ppt|rec/i.test(cleanText(a)));

    if (isConcall) {
      const entry: ConcallEntry = {
        period: text.replace(/\b(Transcript|Notes|PPT|REC)\b/gi, "").trim() || text,
      };
      if (notesBtn) {
        const notesUrl = notesBtn.getAttribute("data-url") ?? "";
        if (notesUrl) entry.notesUrl = resolveHref(notesUrl, baseUrl);
      }
      for (const a of hrefLinks) {
        const label = cleanText(a).toLowerCase();
        const url = resolveHref(a.getAttribute("href") ?? "", baseUrl);
        if (!url) continue;
        if (label.includes("transcript")) entry.transcriptUrl = url;
        else if (label.includes("ppt")) entry.pptUrl = url;
        else if (label.includes("rec")) entry.recordingUrl = url;
        else if (!entry.transcriptUrl) entry.transcriptUrl = url;
      }
      concalls.push(entry);
      continue;
    }

    for (const a of hrefLinks) {
      const href = a.getAttribute("href") ?? "";
      if (!href || href === "#") continue;
      const url = resolveHref(href, baseUrl);
      const title = cleanText(a) || text;
      const lower = `${title} ${href}`.toLowerCase();

      if (lower.includes("annual") || lower.includes("bseindia.com/bseplus/annualreport")) {
        annualReports.push({ title, url });
      } else if (
        lower.includes("rating") ||
        lower.includes("crisil") ||
        lower.includes("icra") ||
        lower.includes("care")
      ) {
        creditRatings.push({ title, url });
      } else if (
        lower.includes("announcement") ||
        lower.includes("bseindia.com/xml-data/corpfiling")
      ) {
        announcements.push({ title, url });
      } else {
        other.push({ title, url });
      }
    }
  }

  return { annualReports, creditRatings, concalls, announcements, other };
}

export function parseQuickRatiosHtml(root: HTMLElement): QuickRatioItem[] {
  const items: QuickRatioItem[] = [];
  for (const li of root.querySelectorAll("li")) {
    const nameEl = li.querySelector(".name");
    const valEl = li.querySelector(".value, .number");
    const name = cleanText(nameEl);
    const value = cleanText(valEl);
    if (!name) continue;
    const parsed = parseIndianNumber(value);
    items.push({
      name,
      value,
      numericValue: parsed?.value ?? null,
      unit: parsed?.unit ?? null,
    });
  }
  return items;
}

export function parseWarehousePeersHtml(root: HTMLElement): FinancialTable {
  const table = root.querySelector("table.data-table") ?? root.querySelector("table");
  return parseHtmlTable(table);
}
