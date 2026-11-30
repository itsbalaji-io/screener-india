import type {
  AllSchedulesData,
  ApiResponse,
  CategorizedDocuments,
  ChartData,
  ChartPresetDefinition,
  ChartPresetKey,
  ChartPresetOptions,
  CompanyMode,
  HsSearchResult,
  InvestorHolding,
  PredefinedScreenItem,
  QuickRatioItem,
  RatioDefinition,
  RatioGalleryData,
  RelatedPartyData,
  ScheduleData,
  ScheduleDefinition,
  ScheduleKey,
  ScheduleSection,
  SegmentResultsData,
  SegmentResultsOptions,
  ShareholdingCategory,
  ShareholdingDrilldown,
  ShareholdingDrilldownOptions,
  WarehousePeersData,
} from "../types.js";
import { parseIndianNumber } from "../utils/numbers.js";
import {
  parseCategorizedDocuments,
  parseCompanyId,
  parseHtml,
  parsePredefinedScreens,
  parseQuickRatiosHtml,
  parseRatioGallery,
  parseRelatedPartyTransactions,
  parseSegmentResultsTable,
  parseWarehouseId,
  parseWarehousePeersHtml,
} from "../utils/parser.js";
import { SearchClient } from "./search.js";

export const CHART_PRESETS: Record<ChartPresetKey, ChartPresetDefinition> = {
  price: {
    key: "price",
    label: "Price on NSE/BSE",
    metrics: ["Price", "DMA50", "DMA200", "Volume"],
    defaultDays: 365,
  },
  pe: {
    key: "pe",
    label: "PE Ratio",
    metrics: ["Price to Earning", "Median PE", "EPS"],
    defaultDays: 1825,
  },
  margins: {
    key: "margins",
    label: "Sales & Margin",
    metrics: ["GPM", "OPM", "NPM", "Quarter Sales"],
    defaultDays: 1825,
  },
  "ev-ebitda": {
    key: "ev-ebitda",
    label: "EV / EBITDA",
    metrics: ["EV Multiple", "Median EV Multiple", "EBITDA"],
    defaultDays: 1825,
  },
  pbv: {
    key: "pbv",
    label: "Price to Book Value",
    metrics: ["Price to book value", "Median PBV", "Book value"],
    defaultDays: 1825,
  },
  "mcap-to-sales": {
    key: "mcap-to-sales",
    label: "Market Cap to Sales",
    metrics: ["Market Cap to Sales", "Median Market Cap to Sales", "Sales"],
    defaultDays: 1825,
  },
};

export const SCHEDULE_BREAKDOWNS: Record<ScheduleKey, ScheduleDefinition> = {
  "q-expenses": {
    key: "q-expenses",
    section: "quarters",
    parent: "Expenses",
    label: "Quarterly Expenses",
  },
  "q-other-income": {
    key: "q-other-income",
    section: "quarters",
    parent: "Other Income",
    label: "Quarterly Other Income",
  },
  "q-net-profit": {
    key: "q-net-profit",
    section: "quarters",
    parent: "Net Profit",
    label: "Quarterly Net Profit",
  },
  "pl-expenses": {
    key: "pl-expenses",
    section: "profit-loss",
    parent: "Expenses",
    label: "Annual Expenses",
  },
  "pl-other-income": {
    key: "pl-other-income",
    section: "profit-loss",
    parent: "Other Income",
    label: "Annual Other Income",
  },
  "pl-net-profit": {
    key: "pl-net-profit",
    section: "profit-loss",
    parent: "Net Profit",
    label: "Annual Net Profit",
  },
  "bs-borrowings": {
    key: "bs-borrowings",
    section: "balance-sheet",
    parent: "Borrowings",
    label: "Borrowings Breakdown",
  },
  "bs-other-liabilities": {
    key: "bs-other-liabilities",
    section: "balance-sheet",
    parent: "Other Liabilities",
    label: "Other Liabilities Breakdown",
  },
  "bs-fixed-assets": {
    key: "bs-fixed-assets",
    section: "balance-sheet",
    parent: "Fixed Assets",
    label: "Fixed Assets Breakdown",
  },
  "bs-other-assets": {
    key: "bs-other-assets",
    section: "balance-sheet",
    parent: "Other Assets",
    label: "Other Assets Breakdown",
  },
  "cf-operating": {
    key: "cf-operating",
    section: "cash-flow",
    parent: "Cash from Operating Activity",
    label: "Operating Cash Flow Breakdown",
  },
  "cf-investing": {
    key: "cf-investing",
    section: "cash-flow",
    parent: "Cash from Investing Activity",
    label: "Investing Cash Flow Breakdown",
  },
  "cf-financing": {
    key: "cf-financing",
    section: "cash-flow",
    parent: "Cash from Financing Activity",
    label: "Financing Cash Flow Breakdown",
  },
};

export abstract class ExtendedClient extends SearchClient {
  listChartPresets(): ChartPresetDefinition[] {
    return Object.values(CHART_PRESETS);
  }

  async getCompanyChartPreset(
    symbol: string,
    preset: ChartPresetKey,
    options: ChartPresetOptions = {},
  ): Promise<ApiResponse<ChartData>> {
    const def = CHART_PRESETS[preset];
    if (!def) {
      throw new Error(`INVALID_CHART_PRESET: Unknown chart preset "${preset}"`);
    }
    return this.getCompanyChart(symbol, {
      metrics: def.metrics.join("-"),
      days: options.days ?? def.defaultDays,
      mode: options.mode ?? "consolidated",
      companyId: options.companyId,
    });
  }

  listScheduleDefinitions(section?: ScheduleSection): ScheduleDefinition[] {
    const all = Object.values(SCHEDULE_BREAKDOWNS);
    return section ? all.filter((s) => s.section === section) : all;
  }

  async getScheduleByKey(
    symbol: string,
    key: ScheduleKey,
    options: { companyId?: number; mode?: CompanyMode } = {},
  ): Promise<ApiResponse<ScheduleData>> {
    const def = SCHEDULE_BREAKDOWNS[key];
    if (!def) {
      throw new Error(`INVALID_SCHEDULE_KEY: Unknown schedule key "${key}"`);
    }
    return this.getSchedule(symbol, {
      parent: def.parent,
      section: def.section,
      mode: options.mode ?? "consolidated",
      companyId: options.companyId,
    });
  }

  async getAllSchedules(
    symbol: string,
    options: { companyId?: number; mode?: CompanyMode; keys?: ScheduleKey[] } = {},
  ): Promise<ApiResponse<AllSchedulesData>> {
    const mode = options.mode ?? "consolidated";
    const companyId = options.companyId ?? (await this.resolveCompanyId(symbol, mode));
    const keys = options.keys ?? (Object.keys(SCHEDULE_BREAKDOWNS) as ScheduleKey[]);

    const schedules: Partial<Record<ScheduleKey, ScheduleData>> = {};
    const warnings: string[] = [];

    for (const key of keys) {
      try {
        const res = await this.getScheduleByKey(symbol, key, { companyId, mode });
        schedules[key] = res.data;
      } catch (err) {
        warnings.push(`${key}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return {
      data: { symbol: symbol.toUpperCase(), companyId, mode, schedules },
      meta: this.meta(`${this.config.baseUrl}/api/company/${companyId}/schedules/`),
      warnings,
    };
  }

  async getInvestorHoldings(
    symbol: string,
    category: ShareholdingCategory,
    options: ShareholdingDrilldownOptions = {},
  ): Promise<ApiResponse<ShareholdingDrilldown>> {
    const mode = options.mode ?? "consolidated";
    const period = options.period ?? "quarterly";
    const companyId = options.companyId ?? (await this.resolveCompanyId(symbol, mode));
    const url = `${this.config.baseUrl}/api/3/${companyId}/investors/${category}/${period}/`;

    const raw = await this.fetchJson<Record<string, Record<string, string>>>(url, "investors");
    const investors: InvestorHolding[] = Object.entries(raw ?? {}).map(([name, percentages]) => {
      const numericPercentages: Record<string, number | null> = {};
      for (const [dt, val] of Object.entries(percentages ?? {})) {
        numericPercentages[dt] = parseIndianNumber(String(val))?.value ?? null;
      }
      return { name, percentages: percentages ?? {}, numericPercentages };
    });

    return {
      data: { symbol: symbol.toUpperCase(), companyId, category, period, investors },
      meta: this.meta(url),
      warnings: investors.length === 0 ? [`No investor breakdown returned for ${category}`] : [],
    };
  }

  async getAllShareholdingDrilldowns(
    symbol: string,
    options: ShareholdingDrilldownOptions = {},
  ): Promise<ApiResponse<Record<ShareholdingCategory, ShareholdingDrilldown>>> {
    const mode = options.mode ?? "consolidated";
    const companyId = options.companyId ?? (await this.resolveCompanyId(symbol, mode));
    const categories: ShareholdingCategory[] = [
      "promoters",
      "foreign_institutions",
      "domestic_institutions",
      "government",
      "public",
    ];

    const results = {} as Record<ShareholdingCategory, ShareholdingDrilldown>;
    const warnings: string[] = [];

    for (const category of categories) {
      const res = await this.getInvestorHoldings(symbol, category, { ...options, companyId, mode });
      results[category] = res.data;
      warnings.push(...res.warnings);
    }

    return {
      data: results,
      meta: this.meta(`${this.config.baseUrl}/api/3/${companyId}/investors/`),
      warnings,
    };
  }

  async getSegmentResults(
    symbol: string,
    options: SegmentResultsOptions = {},
  ): Promise<ApiResponse<SegmentResultsData>> {
    const mode = options.mode ?? "consolidated";
    const section = options.section ?? "quarters";
    const segtype = options.segtype ?? 1;
    const companyId = options.companyId ?? (await this.resolveCompanyId(symbol, mode));
    const url = `${this.config.baseUrl}/api/segments/${companyId}/${section}/${segtype}/`;

    const html = await this.fetchHtml(url, "segments");
    const table = parseSegmentResultsTable(parseHtml(html));

    return {
      data: { symbol: symbol.toUpperCase(), companyId, section, segtype, table },
      meta: this.meta(url),
      warnings: table.rows.length === 0 ? ["No segment results found"] : [],
    };
  }

  async getRelatedPartyTransactions(
    symbol: string,
    options: { companyId?: number; mode?: CompanyMode } = {},
  ): Promise<ApiResponse<RelatedPartyData>> {
    const mode = options.mode ?? "consolidated";
    const companyId = options.companyId ?? (await this.resolveCompanyId(symbol, mode));
    const suffix = mode === "consolidated" ? "consolidated/" : "";
    const url = `${this.config.baseUrl}/results/rpt/${companyId}/${suffix}`;

    const html = await this.fetchHtml(url, "rpt");
    const parsed = parseRelatedPartyTransactions(parseHtml(html), html);

    return {
      data: {
        symbol: symbol.toUpperCase(),
        companyId,
        mode,
        requiresLogin: parsed.requiresLogin,
        headers: parsed.headers,
        transactions: parsed.transactions,
      },
      meta: this.meta(url),
      warnings: parsed.requiresLogin
        ? ["Related party table may be partially gated without login"]
        : [],
    };
  }

  async listPredefinedScreens(): Promise<ApiResponse<PredefinedScreenItem[]>> {
    const url = `${this.config.baseUrl}/explore/`;
    const html = await this.fetchHtml(url, "screens");
    const screens = parsePredefinedScreens(parseHtml(html), this.config.baseUrl);
    return {
      data: screens,
      meta: this.meta(url),
      warnings: screens.length === 0 ? ["No predefined screens found on /explore/"] : [],
    };
  }

  async searchRatioDefinitions(query: string): Promise<ApiResponse<RatioDefinition[]>> {
    const url = `${this.config.baseUrl}/api/ratio/search/?q=${encodeURIComponent(query)}`;
    const raw = await this.fetchJson<Array<{ name?: string; description?: string; unit?: string }>>(
      url,
      "ratios",
    );
    const list: RatioDefinition[] = (Array.isArray(raw) ? raw : []).map((r) => ({
      name: r.name ?? "",
      description: r.description ?? "",
      unit: r.unit ?? "",
    }));
    return {
      data: list,
      meta: this.meta(url),
      warnings: list.length === 0 ? ["No matching ratio definitions found"] : [],
    };
  }

  async getRatioGallery(): Promise<ApiResponse<RatioGalleryData>> {
    const url = `${this.config.baseUrl}/ratios/gallery/`;
    const html = await this.fetchHtml(url, "ratios");
    const gallery = parseRatioGallery(parseHtml(html));
    return {
      data: gallery,
      meta: this.meta(url),
      warnings: [],
    };
  }

  async searchHsCodes(query: string): Promise<ApiResponse<HsSearchResult[]>> {
    const url = `${this.config.baseUrl}/api/hs/search/?q=${encodeURIComponent(query)}`;
    const raw = await this.fetchJson<Array<{ name?: string; url?: string }>>(url, "hs");
    const items: HsSearchResult[] = (Array.isArray(raw) ? raw : []).map((item) => {
      const name = item.name ?? "";
      const relUrl = item.url ?? "";
      const codeMatch = relUrl.match(/\/hs\/([^/]+)\//) ?? name.match(/HS-([A-Za-z0-9]+)/);
      return {
        name,
        code: codeMatch?.[1] ?? "",
        url: relUrl ? `${this.config.baseUrl}${relUrl}` : "",
      };
    });
    return {
      data: items,
      meta: this.meta(url),
      warnings: items.length === 0 ? ["No HS codes found for query"] : [],
    };
  }

  async getCategorizedDocuments(
    symbol: string,
    mode: CompanyMode = "consolidated",
  ): Promise<ApiResponse<CategorizedDocuments>> {
    const url = this.companyUrl(symbol, mode);
    const html = await this.fetchHtml(url, "company");
    const docs = parseCategorizedDocuments(parseHtml(html), this.config.baseUrl);
    return {
      data: docs,
      meta: this.meta(url),
      warnings: [],
    };
  }

  async getQuickRatios(
    symbol: string,
    mode: CompanyMode = "consolidated",
  ): Promise<ApiResponse<QuickRatioItem[]>> {
    const { warehouseId } = await this.resolveIds(symbol, mode);
    if (!warehouseId) {
      throw new Error(`WAREHOUSE_ID_NOT_FOUND: Could not find warehouseId for ${symbol}`);
    }
    const url = `${this.config.baseUrl}/api/company/${warehouseId}/quick_ratios/`;
    const html = await this.fetchHtml(url, "quick_ratios");
    const items = parseQuickRatiosHtml(parseHtml(html));
    return {
      data: items,
      meta: this.meta(url),
      warnings: [],
    };
  }

  async getWarehousePeers(
    symbol: string,
    mode: CompanyMode = "consolidated",
  ): Promise<ApiResponse<WarehousePeersData>> {
    const { warehouseId } = await this.resolveIds(symbol, mode);
    if (!warehouseId) {
      throw new Error(`WAREHOUSE_ID_NOT_FOUND: Could not find warehouseId for ${symbol}`);
    }
    const url = `${this.config.baseUrl}/api/company/${warehouseId}/peers/`;
    const html = await this.fetchHtml(url, "peers");
    const table = parseWarehousePeersHtml(parseHtml(html));
    return {
      data: { symbol: symbol.toUpperCase(), warehouseId, table },
      meta: this.meta(url),
      warnings: [],
    };
  }

  private async resolveIds(
    symbol: string,
    mode: CompanyMode,
  ): Promise<{ companyId: number; warehouseId?: number }> {
    const symKey = symbol.toUpperCase();
    const cached = this.idCache.get(symKey);
    if (cached && cached.warehouseId !== undefined) {
      return cached;
    }

    const url = this.companyUrl(symbol, mode);
    const html = await this.fetchHtml(url, "company");
    const root = parseHtml(html);
    const companyId = parseCompanyId(root);
    if (!companyId) {
      throw new Error(`COMPANY_ID_NOT_FOUND: Could not find data-company-id for ${symbol}`);
    }
    const warehouseId = parseWarehouseId(root, html);
    const ids: { companyId: number; warehouseId?: number } = {
      companyId,
      ...(warehouseId !== undefined ? { warehouseId } : {}),
    };
    this.idCache.set(symKey, ids);
    return ids;
  }
}
