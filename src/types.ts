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

export interface SessionAuth {
  /** Cookie header string (e.g. "sessionid=abc; csrftoken=xyz") */
  cookies?: string;
  /** Optional CSRF token used for X-CSRFToken on mutating requests */
  csrfToken?: string;
  /** Optional additional auth headers applied to requests */
  headers?: Record<string, string>;
}

export type SessionProvider =
  | (() =>
      | SessionAuth
      | string
      | null
      | undefined
      | Promise<SessionAuth | string | null | undefined>)
  | {
      getSession: () =>
        | SessionAuth
        | string
        | null
        | undefined
        | Promise<SessionAuth | string | null | undefined>;
    };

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
  /** Optional lazy session provider invoked before requests when no session is loaded */
  sessionProvider?: SessionProvider;
  /** Optional path to a JSON or plain-text session cookie file for lazy loading */
  sessionFilePath?: string;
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

// --------------- extended public & warehouse endpoints ---------------

export type ChartPresetKey = "price" | "pe" | "margins" | "ev-ebitda" | "pbv" | "mcap-to-sales";

export interface ChartPresetDefinition {
  key: ChartPresetKey;
  label: string;
  metrics: string[];
  defaultDays: number | "max";
}

export interface ChartPresetOptions {
  companyId?: number;
  days?: number | "max";
  mode?: CompanyMode;
}

export type ScheduleSection = "quarters" | "profit-loss" | "balance-sheet" | "cash-flow";

export type ScheduleKey =
  | "q-expenses"
  | "q-other-income"
  | "q-net-profit"
  | "pl-expenses"
  | "pl-other-income"
  | "pl-net-profit"
  | "bs-borrowings"
  | "bs-other-liabilities"
  | "bs-fixed-assets"
  | "bs-other-assets"
  | "cf-operating"
  | "cf-investing"
  | "cf-financing";

export interface ScheduleDefinition {
  key: ScheduleKey;
  section: ScheduleSection;
  parent: string;
  label: string;
}

export interface AllSchedulesData {
  symbol: string;
  companyId: number;
  mode: CompanyMode;
  schedules: Partial<Record<ScheduleKey, ScheduleData>>;
}

export type ShareholdingCategory =
  | "promoters"
  | "foreign_institutions"
  | "domestic_institutions"
  | "government"
  | "public";

export type ShareholdingPeriod = "quarterly" | "yearly";

export interface InvestorHolding {
  name: string;
  percentages: Record<string, string>;
  numericPercentages: Record<string, number | null>;
}

export interface ShareholdingDrilldown {
  symbol: string;
  companyId: number;
  category: ShareholdingCategory;
  period: ShareholdingPeriod;
  investors: InvestorHolding[];
}

export interface ShareholdingDrilldownOptions {
  companyId?: number;
  period?: ShareholdingPeriod;
  mode?: CompanyMode;
}

export interface SegmentResultsOptions {
  companyId?: number;
  section?: "quarters" | "profit-loss";
  segtype?: 1 | 2;
  mode?: CompanyMode;
}

export interface SegmentResultsData {
  symbol: string;
  companyId: number;
  section: "quarters" | "profit-loss";
  segtype: 1 | 2;
  table: FinancialTable;
}

export interface RelatedPartyTransaction {
  party: string;
  relationship?: string;
  values: Record<string, string>;
}

export interface RelatedPartyData {
  symbol: string;
  companyId: number;
  mode: CompanyMode;
  requiresLogin: boolean;
  headers: string[];
  transactions: RelatedPartyTransaction[];
}

export interface PredefinedScreenItem extends ScreenItem {
  category?: string;
}

export interface RatioDefinition {
  name: string;
  description: string;
  unit: string;
}

export interface RatioGalleryGroup {
  id: string;
  label: string;
  ratios: string[];
}

export interface RatioGalleryData {
  operators: string[];
  groups: RatioGalleryGroup[];
}

export interface HsSearchResult {
  name: string;
  code: string;
  url: string;
}

export interface ConcallEntry {
  period: string;
  transcriptUrl?: string;
  notesUrl?: string;
  pptUrl?: string;
  recordingUrl?: string;
}

export interface CategorizedDocuments {
  annualReports: DocumentLink[];
  creditRatings: DocumentLink[];
  concalls: ConcallEntry[];
  announcements: DocumentLink[];
  other: DocumentLink[];
}

export interface QuickRatioItem {
  name: string;
  value: string;
  numericValue: number | null;
  unit: string | null;
}

export interface WarehousePeersData {
  symbol: string;
  warehouseId: number;
  table: FinancialTable;
}
