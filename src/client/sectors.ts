import type { SectorItem, SectorData, SectorDataOptions, TableRow, ApiResponse } from "../types.js";
import { mapWithConcurrency } from "../utils/concurrency.js";
import { parseHtml, parseSectorLinks, parseDataTable, parsePagination } from "../utils/parser.js";
import { CompanyClient } from "./company.js";

const DEFAULT_MAX_PAGES = 20;
const PAGE_FETCH_CONCURRENCY = 3;

export abstract class SectorClient extends CompanyClient {
  /**
   * List all sectors available on screener.in.
   */
  async listSectors(): Promise<ApiResponse<SectorItem[]>> {
    const url = `${this.config.baseUrl}/market/`;
    const html = await this.fetchHtml(url, "sector");
    const root = parseHtml(html);
    const sectors = parseSectorLinks(root, this.config.baseUrl);

    return { data: sectors, meta: this.meta(url), warnings: [] };
  }

  /**
   * Fetch companies in a sector with optional pagination.
   * Pass `includeAllPages: true` to auto-fetch every page (capped by `maxPages`, default 20).
   */
  async getSectorData(
    sector: string,
    options: SectorDataOptions & { maxPages?: number } = {},
  ): Promise<ApiResponse<SectorData>> {
    const { page = 1, limit = 50, includeAllPages = false, maxPages = DEFAULT_MAX_PAGES } = options;

    if (includeAllPages) {
      return this._getAllSectorPages(sector, limit, maxPages);
    }

    const url = `${this.config.baseUrl}/market/${sector}/?limit=${limit}&page=${page}`;
    const html = await this.fetchHtml(url, "sector");
    const root = parseHtml(html);
    const { columns, rows } = parseDataTable(root);
    const { totalPages } = parsePagination(root);

    return {
      data: { sector, columns, rows, page, totalPages, totalResults: rows.length },
      meta: this.meta(url),
      warnings: [],
    };
  }

  private async _getAllSectorPages(
    sector: string,
    limit: number,
    maxPages = DEFAULT_MAX_PAGES,
  ): Promise<ApiResponse<SectorData>> {
    const first = await this.getSectorData(sector, { page: 1, limit });
    const allRows = [...first.data.rows];
    const warnings: string[] = [];

    const cappedMaxPages = Number.isNaN(maxPages)
      ? DEFAULT_MAX_PAGES
      : Math.max(1, Math.floor(maxPages));
    const lastPage = Math.min(first.data.totalPages, cappedMaxPages);
    const pages = Array.from({ length: Math.max(0, lastPage - 1) }, (_, i) => i + 2);

    const pageResults = await mapWithConcurrency(pages, PAGE_FETCH_CONCURRENCY, async (p) => {
      try {
        const page = await this.getSectorData(sector, { page: p, limit });
        return { rows: page.data.rows, warning: undefined };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { rows: [] as TableRow[], warning: `Failed to fetch page ${p}: ${msg}` };
      }
    });

    for (const result of pageResults) {
      if (result.warning) {
        warnings.push(result.warning);
      } else {
        allRows.push(...result.rows);
      }
    }

    return {
      data: { ...first.data, rows: allRows, totalResults: allRows.length, page: 1 },
      meta: first.meta,
      warnings,
    };
  }
}
