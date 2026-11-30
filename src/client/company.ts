import type {
  CompanyMode,
  CompanyTab,
  CompanyData,
  CompanyRaw,
  CompanySummary,
  ChartOptions,
  ChartData,
  ChartDataset,
  ScheduleOptions,
  ScheduleData,
  ApiResponse,
} from "../types.js";
import {
  parseHtml,
  parseTitle,
  parseTopRatios,
  parseTable,
  parseAnalysis,
  parseDocuments,
  parsePeers,
  parseSectionIds,
  parseCompanyId,
  parseGrowthSummary,
} from "../utils/parser.js";
import { BaseClient } from "./base.js";

export abstract class CompanyClient extends BaseClient {
  protected readonly idCache = new Map<string, { companyId: number; warehouseId?: number }>();

  /**
   * Fetch full company snapshot — ratios, financials, analysis, peers, documents.
   */
  async getCompany(
    symbol: string,
    mode: CompanyMode = "consolidated",
  ): Promise<ApiResponse<CompanyData>> {
    const upperSymbol = symbol.toUpperCase();
    const url = this.companyUrl(symbol, mode);
    const parsedCacheKey = this.cacheKey(`companyData:${upperSymbol}:${mode}`);
    const cached = this.cache.get<CompanyData>(parsedCacheKey);
    if (cached) {
      if (cached.companyId && !this.idCache.has(upperSymbol)) {
        this.idCache.set(upperSymbol, { companyId: cached.companyId });
      }
      const warnings = cached.name ? [] : ["Could not parse company name"];
      return { data: cached, meta: this.meta(url), warnings };
    }

    const html = await this.fetchHtml(url, "company");
    const root = parseHtml(html);
    const warnings: string[] = [];

    const data: CompanyData = {
      companyId: parseCompanyId(root),
      name: parseTitle(root),
      symbol: upperSymbol,
      mode,
      topRatios: parseTopRatios(root),
      quarters: parseTable(root.querySelector("section#quarters")),
      profitLoss: parseTable(root.querySelector("section#profit-loss")),
      balanceSheet: parseTable(root.querySelector("section#balance-sheet")),
      cashFlow: parseTable(root.querySelector("section#cash-flow")),
      ratios: parseTable(root.querySelector("section#ratios")),
      shareholding: parseTable(root.querySelector("section#shareholding")),
      growthSummary: parseGrowthSummary(root),
      documents: parseDocuments(root),
      analysis: parseAnalysis(root),
      peers: parsePeers(root),
    };

    if (!data.name) warnings.push("Could not parse company name");

    if (data.companyId) {
      const existing = this.idCache.get(upperSymbol);
      this.idCache.set(upperSymbol, {
        companyId: data.companyId,
        ...(existing?.warehouseId !== undefined ? { warehouseId: existing.warehouseId } : {}),
      });
    }
    this.cache.set(parsedCacheKey, data);

    return { data, meta: this.meta(url), warnings };
  }

  /**
   * Fetch a specific financial tab for a company.
   */
  async getCompanyTab(
    symbol: string,
    tab: CompanyTab,
    mode: CompanyMode = "consolidated",
  ): Promise<ApiResponse<Partial<CompanyData>>> {
    const { data: full, meta } = await this.getCompany(symbol, mode);
    const tabData: Partial<CompanyData> = {
      symbol: full.symbol,
      mode: full.mode,
    };

    switch (tab) {
      case "quarters":
        tabData.quarters = full.quarters;
        break;
      case "profit-loss":
        tabData.profitLoss = full.profitLoss;
        break;
      case "balance-sheet":
        tabData.balanceSheet = full.balanceSheet;
        break;
      case "cash-flow":
        tabData.cashFlow = full.cashFlow;
        break;
      case "ratios":
        tabData.ratios = full.ratios;
        break;
      case "shareholding":
        tabData.shareholding = full.shareholding;
        break;
      case "documents":
        tabData.documents = full.documents;
        break;
      case "analysis":
        tabData.analysis = full.analysis;
        break;
      case "peers":
        tabData.peers = full.peers;
        break;
    }

    return { data: tabData, meta, warnings: [] };
  }

  /**
   * Fetch raw HTML and available section IDs for a company page.
   */
  async getCompanyRaw(
    symbol: string,
    mode: CompanyMode = "consolidated",
  ): Promise<ApiResponse<CompanyRaw>> {
    const url = this.companyUrl(symbol, mode);
    const html = await this.fetchHtml(url, "company");
    const root = parseHtml(html);

    return {
      data: { symbol: symbol.toUpperCase(), html, sectionIds: parseSectionIds(root) },
      meta: this.meta(url),
      warnings: [],
    };
  }

  /**
   * Compare multiple companies side-by-side — returns a summary row per symbol.
   */
  async compareCompanies(
    symbols: string[],
    mode: CompanyMode = "consolidated",
  ): Promise<ApiResponse<CompanySummary[]>> {
    const results = await Promise.allSettled(symbols.map((s) => this.getCompany(s, mode)));

    const warnings: string[] = [];
    const summaries: CompanySummary[] = [];

    results.forEach((r, i) => {
      if (r.status === "rejected") {
        const msg = r.reason instanceof Error ? r.reason.message : String(r.reason);
        warnings.push(`Failed to fetch ${symbols[i]}: ${msg}`);
        return;
      }
      const { data } = r.value;
      const ratio = (name: string) =>
        data.topRatios.find((tr) => tr.name.toLowerCase().includes(name.toLowerCase()))?.value;

      summaries.push({
        symbol: data.symbol,
        name: data.name,
        marketCap: ratio("market cap"),
        currentPrice: ratio("current price"),
        pe: ratio("stock p/e") ?? ratio("p/e"),
        roe: ratio("roe"),
        dividendYield: ratio("dividend yield"),
      });
    });

    return {
      data: summaries,
      meta: this.meta(`${this.config.baseUrl}/company/`),
      warnings,
    };
  }

  /**
   * Fetch historical chart datasets (Price, DMA50, DMA200, Volume, PE, etc.) for a company.
   */
  async getCompanyChart(
    symbol: string,
    options: ChartOptions = {},
  ): Promise<ApiResponse<ChartData>> {
    const {
      metrics = ["Price", "DMA50", "DMA200", "Volume"],
      days = 365,
      mode = "consolidated",
    } = options;

    const companyId = options.companyId ?? (await this.resolveCompanyId(symbol, mode));
    const q = Array.isArray(metrics) ? metrics.join("-") : metrics;
    const url = `${this.config.baseUrl}/api/company/${companyId}/chart/?q=${encodeURIComponent(q)}&days=${encodeURIComponent(String(days))}&consolidated=${mode === "consolidated" ? "true" : "false"}`;

    const raw = await this.fetchJson<{
      datasets?: Array<{
        metric?: string;
        label?: string;
        values?: Array<[string, number | null]>;
      }>;
    }>(url, "chart");

    const datasets: ChartDataset[] = (raw.datasets ?? []).map((ds) => ({
      metric: ds.metric ?? "",
      label: ds.label ?? ds.metric ?? "",
      values: Array.isArray(ds.values) ? ds.values : [],
    }));

    return {
      data: { symbol: symbol.toUpperCase(), companyId, datasets },
      meta: this.meta(url),
      warnings: datasets.length === 0 ? ["No chart datasets returned"] : [],
    };
  }

  /**
   * Fetch expandable financial schedule breakdown for a line item (e.g. Sales, Expenses, Borrowings).
   */
  async getSchedule(symbol: string, options: ScheduleOptions): Promise<ApiResponse<ScheduleData>> {
    const { parent, section, mode = "consolidated" } = options;
    const companyId = options.companyId ?? (await this.resolveCompanyId(symbol, mode));
    const params = new URLSearchParams({
      parent,
      section,
      ...(mode === "consolidated" ? { consolidated: "" } : {}),
    });
    const url = `${this.config.baseUrl}/api/company/${companyId}/schedules/?${params.toString()}`;

    const table = await this.fetchJson<Record<string, Record<string, string>>>(url, "schedule");

    return {
      data: {
        symbol: symbol.toUpperCase(),
        companyId,
        parent,
        section,
        table: table ?? {},
      },
      meta: this.meta(url),
      warnings: [],
    };
  }

  protected async resolveCompanyId(symbol: string, mode: CompanyMode): Promise<number> {
    const symKey = symbol.toUpperCase();
    const cached = this.idCache.get(symKey);
    if (cached) {
      return cached.companyId;
    }

    try {
      const searchUrl = `${this.config.baseUrl}/api/company/search/?q=${encodeURIComponent(symKey)}`;
      const items = await this.fetchJson<Array<{ id?: number; name?: string; url?: string }>>(
        searchUrl,
        "search",
      );
      if (Array.isArray(items)) {
        const match = items.find((item) => {
          const urlMatch = item.url?.match(/\/company\/([^/]+)\//i);
          return urlMatch?.[1]?.toUpperCase() === symKey;
        });
        if (match && typeof match.id === "number" && Number.isInteger(match.id) && match.id > 0) {
          this.idCache.set(symKey, { companyId: match.id });
          return match.id;
        }
      }
    } catch {
      // Fall back to company HTML resolution when search lookup fails
    }

    const url = this.companyUrl(symbol, mode);
    const html = await this.fetchHtml(url, "company");
    const id = parseCompanyId(parseHtml(html));
    if (!id) {
      throw new Error(`COMPANY_ID_NOT_FOUND: Could not find data-company-id for ${symbol}`);
    }
    this.idCache.set(symKey, { companyId: id });
    return id;
  }
}
