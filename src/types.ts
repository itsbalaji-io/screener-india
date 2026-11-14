export type CompanyMode = "default" | "consolidated";

export type CompanyTab =
  | "quarters"
  | "profit-loss"
  | "balance-sheet"
  | "cash-flow"
  | "ratios"
  | "shareholding"
  | "documents"
  | "analysis"
  | "peers";

export interface ClientConfig {
  /** Base URL of screener.in (default: https://www.screener.in) */
  baseUrl?: string;
  /** Cache TTL in milliseconds (default: 300_000 = 5 min) */
  cacheTtlMs?: number;
  /** Maximum number of cached responses in LRU store (default: 500) */
  cacheMaxEntries?: number;
  /** Minimum gap between requests in ms (default: 200) */
  minIntervalMs?: number;
  /** Max retries on 429/5xx (default: 2) */
  maxRetries?: number;
  /** Request timeout in ms (default: 20_000) */
  timeoutMs?: number;
  /** Optional HTTP/HTTPS proxy URL (e.g. http://user:pass@host:port) */
  proxyUrl?: string;
  /**
   * Session cookie string from a logged-in screener.in browser session.
   * Required to access protected pages (screens, some company data).
   *
   * How to get it:
   *   1. Log in at https://www.screener.in/login/
   *   2. Open DevTools → Application → Cookies → www.screener.in
   *   3. Copy the value of the `sessionid` cookie
   *   4. Pass it here as: "sessionid=YOUR_VALUE_HERE"
   *
   * You can also include csrftoken: "sessionid=abc; csrftoken=xyz"
   */
  cookies?: string;
}

// --------------- shared response envelope ---------------

export interface Meta {
  sourceUrl: string;
  fetchedAt: string;
  parserVersion: string;
}

export interface ApiResponse<T> {
  data: T;
  meta: Meta;
  warnings: string[];
}

// --------------- numbers & tables ---------------

export interface ParsedNumber {
  value: number;
  unit?: string;
  raw: string;
}

export interface NumericTopRatio extends TopRatio {
  numericValue: number | null;
  unit?: string;
}

export interface TimeSeriesPoint {
  period: string;
  value: number | null;
  raw: string;
}

// --------------- company ---------------

export interface TopRatio {
  name: string;
  value: string;
  id?: string;
}

export interface TableRow {
  [column: string]: string;
}

export interface FinancialTable {
  headers: string[];
  rows: TableRow[];
}

export interface AnalysisData {
  pros: string[];
  cons: string[];
  description: string;
}

export interface PeerRow {
  [column: string]: string;
}

export interface DocumentLink {
  title: string;
  url: string;
}

export interface GrowthMetric {
  label: string;
  values: Record<string, string>;
}

export interface GrowthSummary {
  compoundedSalesGrowth?: Record<string, string>;
  compoundedProfitGrowth?: Record<string, string>;
  stockPriceCagr?: Record<string, string>;
  returnOnEquity?: Record<string, string>;
}

export interface CompanyData {
  companyId?: number;
  name: string;
  symbol: string;
  mode: CompanyMode;
  topRatios: TopRatio[];
  quarters?: FinancialTable;
  profitLoss?: FinancialTable;
  balanceSheet?: FinancialTable;
  cashFlow?: FinancialTable;
  ratios?: FinancialTable;
  shareholding?: FinancialTable;
  growthSummary?: GrowthSummary;
  documents?: DocumentLink[];
  analysis?: AnalysisData;
  peers?: PeerRow[];
}

export interface CompanyRaw {
  symbol: string;
  html: string;
  sectionIds: string[];
}

export interface CompanySummary {
  symbol: string;
  name: string;
  marketCap?: string;
  currentPrice?: string;
  pe?: string;
  roe?: string;
  dividendYield?: string;
}

// --------------- charts & schedules ---------------

export type ChartMetric = "Price" | "DMA50" | "DMA200" | "Volume" | "PE" | "Market Cap to Sales";

export interface ChartOptions {
  /** Screener.in numeric company ID (auto-resolved from company page if omitted) */
  companyId?: number;
  /** Metrics to request (default: ["Price", "DMA50", "DMA200", "Volume"]) */
  metrics?: ChartMetric[] | string;
  /** Number of days of history (default: 365; use "max" for full history) */
  days?: number | "max";
  /** Company mode used when resolving companyId (default: "consolidated") */
  mode?: CompanyMode;
}

export interface ChartDataset {
  metric: string;
  label: string;
  values: Array<[string, number | null]>;
}

export interface ChartData {
  symbol: string;
  companyId: number;
  datasets: ChartDataset[];
}

export interface ScheduleOptions {
  /** Line item parent name, e.g. "Sales", "Expenses", "Borrowings" */
  parent: string;
  /** Section ID, e.g. "profit-loss" | "balance-sheet" | "quarters" | "cash-flow" */
  section: "profit-loss" | "balance-sheet" | "quarters" | "cash-flow" | string;
  /** Screener.in numeric company ID (auto-resolved if omitted) */
  companyId?: number;
  /** Consolidated vs standalone (default: "consolidated") */
  mode?: CompanyMode;
}

export interface ScheduleData {
  symbol: string;
  companyId: number;
  parent: string;
  section: string;
  table: Record<string, Record<string, string>>;
}

// --------------- sectors ---------------

export interface SectorItem {
  name: string;
  slug: string;
  url: string;
}

export interface SectorData {
  sector: string;
  columns: string[];
  rows: TableRow[];
  page: number;
  totalPages: number;
  totalResults: number;
}

// --------------- screens & queries ---------------

export interface ScreenItem {
  id: number;
  slug: string;
  title: string;
  description: string;
  url: string;
}

export interface ScreenDetails {
  id: number;
  slug: string;
  title: string;
  author?: string;
  columns: string[];
  rows: TableRow[];
  page: number;
  totalPages: number;
}

export interface QueryScreenOptions {
  page?: number;
  limit?: number;
  includeAllPages?: boolean;
  sort?: string;
  order?: "asc" | "desc";
}

export interface QueryScreenResult {
  query: string;
  columns: string[];
  rows: TableRow[];
  page: number;
  totalPages: number;
  totalResults: number;
}

// --------------- search ---------------

export interface SearchResult {
  symbol: string;
  name: string;
  url: string;
}

// --------------- list options ---------------

export interface SectorDataOptions {
  page?: number;
  limit?: number;
  includeAllPages?: boolean;
}

export interface ListScreensOptions {
  page?: number;
  includeAllPages?: boolean;
  maxPages?: number;
  q?: string;
  sort?: "title" | "id";
  order?: "asc" | "desc";
}

export interface ScreenDetailsOptions {
  page?: number;
  limit?: number;
  includeAllPages?: boolean;
}
