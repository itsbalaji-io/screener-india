import type {
  ScreenItem,
  ScreenDetails,
  ListScreensOptions,
  ScreenDetailsOptions,
  QueryScreenOptions,
  QueryScreenResult,
  TableRow,
  ApiResponse,
} from "../types.js";
import { mapWithConcurrency } from "../utils/concurrency.js";
import { parseHtml, parseScreenItems, parseDataTable, parsePagination } from "../utils/parser.js";
import { SectorClient } from "./sectors.js";

const DEFAULT_MAX_PAGES = 20;
const PAGE_FETCH_CONCURRENCY = 3;

async function fetchRemainingPages(
  startPage: number,
  totalPages: number,
  maxPages: number,
  fetchRows: (page: number) => Promise<TableRow[]>,
): Promise<{ rows: TableRow[]; warnings: string[] }> {
  const cappedMaxPages = Number.isNaN(maxPages)
    ? DEFAULT_MAX_PAGES
    : Math.max(1, Math.floor(maxPages));
  const lastPage = Math.min(totalPages, startPage + cappedMaxPages - 1);
  const pages = Array.from(
    { length: Math.max(0, lastPage - startPage) },
    (_, i) => startPage + 1 + i,
  );

  if (pages.length === 0) {
    return { rows: [], warnings: [] };
  }

  const results = await mapWithConcurrency(pages, PAGE_FETCH_CONCURRENCY, async (p) => {
    try {
      return { rows: await fetchRows(p), warning: undefined };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { rows: [] as TableRow[], warning: `Failed to fetch page ${p}: ${msg}` };
    }
  });

  const rows: TableRow[] = [];
  const warnings: string[] = [];
  for (const result of results) {
    if (result.warning) {
      warnings.push(result.warning);
    } else {
      rows.push(...result.rows);
    }
  }
  return { rows, warnings };
}

export abstract class ScreenClient extends SectorClient {
  /**
   * List public stock screens with optional filtering, sorting, and pagination.
   */
  async listScreens(options: ListScreensOptions = {}): Promise<ApiResponse<ScreenItem[]>> {
    const { page = 1, includeAllPages = false, maxPages = 20, q, sort, order = "asc" } = options;

    const fetchPage = async (p: number): Promise<ScreenItem[]> => {
      const url = `${this.config.baseUrl}/screens/?page=${p}`;
      const html = await this.fetchHtml(url, "screens");
      return parseScreenItems(parseHtml(html), this.config.baseUrl);
    };

    let items = await fetchPage(page);

    if (includeAllPages) {
      for (let p = page + 1; p <= maxPages; p++) {
        const more = await fetchPage(p);
        if (more.length === 0) break;
        items.push(...more);
      }
      // Deduplicate by id
      const seen = new Set<number>();
      items = items.filter((it) => {
        if (seen.has(it.id)) return false;
        seen.add(it.id);
        return true;
      });
    }

    // Client-side filtering
    if (q) {
      const lq = q.toLowerCase();
      items = items.filter(
        (it) => it.title.toLowerCase().includes(lq) || it.description.toLowerCase().includes(lq),
      );
    }

    // Client-side sorting
    if (sort === "title") {
      items.sort((a, b) =>
        order === "asc" ? a.title.localeCompare(b.title) : b.title.localeCompare(a.title),
      );
    } else if (sort === "id") {
      items.sort((a, b) => (order === "asc" ? a.id - b.id : b.id - a.id));
    }

    return {
      data: items,
      meta: this.meta(`${this.config.baseUrl}/screens/?page=${page}`),
      warnings: [],
    };
  }

  /**
   * Fetch detailed company list for a specific screen.
   * Requires a session cookie for protected screens.
   */
  async getScreenDetails(
    screenId: number,
    slug: string,
    options: ScreenDetailsOptions & { maxPages?: number } = {},
  ): Promise<ApiResponse<ScreenDetails>> {
    const { page = 1, limit = 50, includeAllPages = false, maxPages = DEFAULT_MAX_PAGES } = options;

    const fetchPage = async (p: number) => {
      const url = `${this.config.baseUrl}/screens/${screenId}/${slug}/?page=${p}&limit=${limit}`;
      const html = await this.fetchHtml(url, "screens");
      const root = parseHtml(html);
      return { root, url };
    };

    const { root, url } = await fetchPage(page);
    const { columns, rows } = parseDataTable(root);
    const { totalPages } = parsePagination(root);

    const titleEl = root.querySelector("h1, .screen-title, title");
    const title = titleEl?.text.trim().split("|")[0].trim() ?? `Screen #${screenId}`;

    const allRows = [...rows];
    const warnings: string[] = [];

    if (includeAllPages) {
      const more = await fetchRemainingPages(page, totalPages, maxPages, async (p) => {
        const { root: r } = await fetchPage(p);
        return parseDataTable(r).rows;
      });
      allRows.push(...more.rows);
      warnings.push(...more.warnings);
    }

    return {
      data: { id: screenId, slug, title, columns, rows: allRows, page, totalPages },
      meta: this.meta(url),
      warnings,
    };
  }

  /**
   * Run a custom Screener.in formula query (e.g. "Market Capitalization > 500 AND Return on equity > 20").
   */
  async runQuery(
    query: string,
    options: QueryScreenOptions & { maxPages?: number } = {},
  ): Promise<ApiResponse<QueryScreenResult>> {
    const {
      page = 1,
      limit = 50,
      includeAllPages = false,
      maxPages = DEFAULT_MAX_PAGES,
      sort,
      order = "desc",
    } = options;

    const buildUrl = (p: number) => {
      const params = new URLSearchParams({
        query,
        page: String(p),
        limit: String(limit),
      });
      if (sort) {
        params.set("sort", sort);
        params.set("order", order);
      }
      return `${this.config.baseUrl}/screen/raw/?${params.toString()}`;
    };

    const firstUrl = buildUrl(page);
    const firstRoot = parseHtml(await this.fetchHtml(firstUrl, "screens"));
    const { columns, rows } = parseDataTable(firstRoot);
    const { totalPages } = parsePagination(firstRoot);

    const allRows = [...rows];
    const warnings: string[] = [];

    if (includeAllPages) {
      const more = await fetchRemainingPages(page, totalPages, maxPages, async (p) => {
        const root = parseHtml(await this.fetchHtml(buildUrl(p), "screens"));
        return parseDataTable(root).rows;
      });
      allRows.push(...more.rows);
      warnings.push(...more.warnings);
    }

    return {
      data: {
        query,
        columns,
        rows: allRows,
        page,
        totalPages,
        totalResults: allRows.length,
      },
      meta: this.meta(firstUrl),
      warnings,
    };
  }
}
