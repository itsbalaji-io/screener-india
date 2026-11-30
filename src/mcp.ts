#!/usr/bin/env node
import readline from "node:readline";
import { ScreenerClient } from "./client.js";
import type {
  ChartOptions,
  ChartPresetKey,
  CompanyMode,
  CompanyTab,
  ScheduleKey,
  ScheduleSection,
  ShareholdingCategory,
  ShareholdingPeriod,
} from "./types.js";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

class JsonRpcError extends Error {
  constructor(
    public readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = "JsonRpcError";
  }
}

const COMPANY_MODES: readonly CompanyMode[] = ["consolidated", "default"];
const COMPANY_TABS: readonly CompanyTab[] = [
  "quarters",
  "profit-loss",
  "balance-sheet",
  "cash-flow",
  "ratios",
  "shareholding",
  "documents",
  "analysis",
  "peers",
];
const SCHEDULE_SECTIONS: readonly ScheduleSection[] = [
  "quarters",
  "profit-loss",
  "balance-sheet",
  "cash-flow",
];
const CHART_PRESET_KEYS: readonly ChartPresetKey[] = [
  "price",
  "pe",
  "margins",
  "ev-ebitda",
  "pbv",
  "mcap-to-sales",
];
const SCHEDULE_KEYS: readonly ScheduleKey[] = [
  "q-expenses",
  "q-other-income",
  "q-net-profit",
  "pl-expenses",
  "pl-other-income",
  "pl-net-profit",
  "bs-borrowings",
  "bs-other-liabilities",
  "bs-fixed-assets",
  "bs-other-assets",
  "cf-operating",
  "cf-investing",
  "cf-financing",
];
const SHAREHOLDING_CATEGORIES: readonly ShareholdingCategory[] = [
  "promoters",
  "foreign_institutions",
  "domestic_institutions",
  "government",
  "public",
];
const SHAREHOLDING_PERIODS: readonly ShareholdingPeriod[] = ["quarterly", "yearly"];
const SEGMENT_SECTIONS = ["quarters", "profit-loss"] as const;
const SORT_ORDERS = ["asc", "desc"] as const;
const LIST_SCREENS_SORTS = ["title", "id"] as const;

const TOOLS = [
  {
    name: "get_company",
    description:
      "Fetch full Indian stock fundamentals, ratios, financial tables, peers, and analysis from Screener.in",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "NSE/BSE ticker symbol (e.g. TCS, RELIANCE)" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_company_tab",
    description:
      "Fetch a specific financial section (quarters, profit-loss, balance-sheet, cash-flow, ratios, shareholding, documents, analysis, peers)",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        tab: { type: "string", enum: [...COMPANY_TABS] },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
      },
      required: ["symbol", "tab"],
    },
  },
  {
    name: "get_company_raw",
    description: "Fetch raw HTML and available section IDs for a Screener.in company page",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "compare_companies",
    description: "Compare multiple Indian stocks side-by-side",
    inputSchema: {
      type: "object",
      properties: {
        symbols: { type: "array", items: { type: "string" } },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
      },
      required: ["symbols"],
    },
  },
  {
    name: "search_companies",
    description: "Search Indian companies by name or ticker symbol",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", default: 10 },
      },
      required: ["query"],
    },
  },
  {
    name: "run_query",
    description:
      "Run a custom Screener.in formula query (e.g. 'Market Capitalization > 500 AND Return on equity > 20')",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        page: { type: "number", default: 1 },
        limit: { type: "number", default: 50 },
        includeAllPages: { type: "boolean", default: false },
        sort: { type: "string" },
        order: { type: "string", enum: [...SORT_ORDERS], default: "desc" },
      },
      required: ["query"],
    },
  },
  {
    name: "list_sectors",
    description: "List all available market sectors on Screener.in",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_sector_data",
    description: "Fetch companies in a specific Screener.in sector slug",
    inputSchema: {
      type: "object",
      properties: {
        sector: { type: "string" },
        page: { type: "number", default: 1 },
        limit: { type: "number", default: 50 },
        includeAllPages: { type: "boolean", default: false },
      },
      required: ["sector"],
    },
  },
  {
    name: "get_company_chart",
    description:
      "Fetch historical chart datasets (Price, DMA50, DMA200, Volume, PE) for an Indian stock",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        metrics: {
          oneOf: [{ type: "array", items: { type: "string" } }, { type: "string" }],
          default: ["Price", "DMA50", "DMA200", "Volume"],
        },
        days: {
          oneOf: [{ type: "number" }, { type: "string", enum: ["max"] }],
          default: 365,
          description: "Number of days of history (default: 365) or 'max' for full history",
        },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        companyId: { type: "number" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "list_chart_presets",
    description: "List built-in Screener.in chart presets and their default metrics/ranges",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_company_chart_preset",
    description:
      "Fetch historical chart datasets using a named preset (price, pe, margins, ev-ebitda, pbv, mcap-to-sales)",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        preset: { type: "string", enum: [...CHART_PRESET_KEYS] },
        days: {
          oneOf: [{ type: "number" }, { type: "string", enum: ["max"] }],
          description: "Number of days of history or 'max' for full history",
        },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        companyId: { type: "number" },
      },
      required: ["symbol", "preset"],
    },
  },
  {
    name: "get_schedule",
    description:
      "Fetch expandable financial schedule breakdown for a line item (e.g. Sales, Expenses, Borrowings)",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        parent: {
          type: "string",
          description: "Line item name (e.g. Sales, Expenses, Borrowings)",
        },
        section: { type: "string", enum: [...SCHEDULE_SECTIONS] },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        companyId: { type: "number" },
      },
      required: ["symbol", "parent", "section"],
    },
  },
  {
    name: "list_schedule_definitions",
    description: "List supported financial schedule breakdown keys, optionally filtered by section",
    inputSchema: {
      type: "object",
      properties: {
        section: { type: "string", enum: [...SCHEDULE_SECTIONS] },
      },
    },
  },
  {
    name: "get_schedule_by_key",
    description: "Fetch a predefined financial schedule breakdown by key (e.g. bs-borrowings)",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        key: { type: "string", enum: [...SCHEDULE_KEYS] },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        companyId: { type: "number" },
      },
      required: ["symbol", "key"],
    },
  },
  {
    name: "get_all_schedules",
    description: "Fetch all (or selected) financial schedule breakdowns for a company",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        keys: { type: "array", items: { type: "string", enum: [...SCHEDULE_KEYS] } },
        companyId: { type: "number" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_investor_holdings",
    description: "Fetch shareholding drilldown for a specific investor category",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        category: { type: "string", enum: [...SHAREHOLDING_CATEGORIES] },
        period: { type: "string", enum: [...SHAREHOLDING_PERIODS], default: "quarterly" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        companyId: { type: "number" },
      },
      required: ["symbol", "category"],
    },
  },
  {
    name: "get_all_shareholding_drilldowns",
    description: "Fetch shareholding drilldowns across all investor categories for a company",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        period: { type: "string", enum: [...SHAREHOLDING_PERIODS], default: "quarterly" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        companyId: { type: "number" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_segment_results",
    description: "Fetch business/geographical segment results table for a company",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        section: { type: "string", enum: [...SEGMENT_SECTIONS], default: "quarters" },
        segtype: { type: "number", enum: [1, 2], default: 1 },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        companyId: { type: "number" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_related_party_transactions",
    description: "Fetch related party transactions table for a company",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
        companyId: { type: "number" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "list_screens",
    description: "List public stock screens on Screener.in",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "number", default: 1 },
        includeAllPages: { type: "boolean", default: false },
        maxPages: { type: "number", default: 20 },
        q: { type: "string", description: "Optional filter query" },
        sort: { type: "string", enum: [...LIST_SCREENS_SORTS] },
        order: { type: "string", enum: [...SORT_ORDERS], default: "asc" },
      },
    },
  },
  {
    name: "list_predefined_screens",
    description: "List curated predefined stock screens from Screener.in /explore/",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_screen_details",
    description: "Fetch companies matching a specific Screener.in screen ID and slug",
    inputSchema: {
      type: "object",
      properties: {
        screenId: { type: "number" },
        slug: { type: "string" },
        page: { type: "number", default: 1 },
        limit: { type: "number", default: 50 },
        includeAllPages: { type: "boolean", default: false },
      },
      required: ["screenId", "slug"],
    },
  },
  {
    name: "search_ratio_definitions",
    description: "Search Screener.in financial ratio definitions by keyword",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_ratio_gallery",
    description: "Fetch available Screener.in query operators and grouped ratio gallery",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "search_hs_codes",
    description: "Search Harmonized System (HS) trade codes on Screener.in",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_categorized_documents",
    description:
      "Fetch categorized company documents (annual reports, credit ratings, concalls, announcements)",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_quick_ratios",
    description: "Fetch quick ratios from the Screener.in warehouse endpoint for a company",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_warehouse_peers",
    description:
      "Fetch peer comparison table from the Screener.in warehouse endpoint for a company",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        mode: { type: "string", enum: [...COMPANY_MODES], default: "consolidated" },
      },
      required: ["symbol"],
    },
  },
];

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new JsonRpcError(-32602, `Invalid params: '${key}' must be a non-empty string`);
  }
  return value.trim();
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new JsonRpcError(-32602, `Invalid params: '${key}' must be a string`);
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function requireStringEnum<T extends string>(
  args: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
): T {
  const value = requireString(args, key);
  if (!allowed.includes(value as T)) {
    throw new JsonRpcError(
      -32602,
      `Invalid params: '${key}' must be one of: ${allowed.join(", ")}`,
    );
  }
  return value as T;
}

function optionalEnum<T extends string>(
  args: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new JsonRpcError(
      -32602,
      `Invalid params: '${key}' must be one of: ${allowed.join(", ")}`,
    );
  }
  return value as T;
}

function requireStringArray(args: Record<string, unknown>, key: string): string[] {
  const value = args[key];
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((item) => typeof item === "string" && item.trim().length > 0)
  ) {
    throw new JsonRpcError(-32602, `Invalid params: '${key}' must be a non-empty array of strings`);
  }
  return value.map((item) => (item as string).trim());
}

function requireNumber(args: Record<string, unknown>, key: string): number {
  const value = args[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  throw new JsonRpcError(-32602, `Invalid params: '${key}' must be a finite number`);
}

function optionalNumber(args: Record<string, unknown>, key: string): number | undefined {
  if (args[key] === undefined) return undefined;
  return requireNumber(args, key);
}

function optionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new JsonRpcError(-32602, `Invalid params: '${key}' must be a boolean`);
  }
  return value;
}

function optionalDays(args: Record<string, unknown>, key = "days"): number | "max" | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "max") return "max";
    if (trimmed.length > 0) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }
  throw new JsonRpcError(-32602, `Invalid params: '${key}' must be a positive number or 'max'`);
}

function optionalChartMetrics(args: Record<string, unknown>): ChartOptions["metrics"] | undefined {
  const value = args.metrics;
  if (value === undefined) return undefined;
  if (typeof value === "string") {
    if (value.trim().length === 0) {
      throw new JsonRpcError(-32602, "Invalid params: 'metrics' must not be empty");
    }
    return value.trim();
  }
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === "string" && item.trim().length > 0)
  ) {
    return value.map((item) => (item as string).trim()) as ChartOptions["metrics"];
  }
  throw new JsonRpcError(
    -32602,
    "Invalid params: 'metrics' must be a non-empty string or array of strings",
  );
}

function optionalScheduleKeys(args: Record<string, unknown>): ScheduleKey[] | undefined {
  const value = args.keys;
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string" && SCHEDULE_KEYS.includes(item as ScheduleKey))
  ) {
    throw new JsonRpcError(
      -32602,
      `Invalid params: 'keys' must be an array of valid schedule keys (${SCHEDULE_KEYS.join(", ")})`,
    );
  }
  return value as ScheduleKey[];
}

function optionalSegtype(args: Record<string, unknown>): 1 | 2 | undefined {
  const value = optionalNumber(args, "segtype");
  if (value === undefined) return undefined;
  if (value !== 1 && value !== 2) {
    throw new JsonRpcError(-32602, "Invalid params: 'segtype' must be 1 or 2");
  }
  return value;
}

const client = new ScreenerClient({ cookies: process.env.SCREENER_COOKIES });

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "get_company":
      return client.getCompany(
        requireString(args, "symbol"),
        optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
      );
    case "get_company_tab":
      return client.getCompanyTab(
        requireString(args, "symbol"),
        requireStringEnum(args, "tab", COMPANY_TABS),
        optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
      );
    case "get_company_raw":
      return client.getCompanyRaw(
        requireString(args, "symbol"),
        optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
      );
    case "compare_companies":
      return client.compareCompanies(
        requireStringArray(args, "symbols"),
        optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
      );
    case "search_companies":
      return client.searchCompanies(
        requireString(args, "query"),
        optionalNumber(args, "limit") ?? 10,
      );
    case "run_query":
      return client.runQuery(requireString(args, "query"), {
        page: optionalNumber(args, "page") ?? 1,
        limit: optionalNumber(args, "limit") ?? 50,
        includeAllPages: optionalBoolean(args, "includeAllPages"),
        sort: optionalString(args, "sort"),
        order: optionalEnum(args, "order", SORT_ORDERS),
      });
    case "list_sectors":
      return client.listSectors();
    case "get_sector_data":
      return client.getSectorData(requireString(args, "sector"), {
        page: optionalNumber(args, "page") ?? 1,
        limit: optionalNumber(args, "limit") ?? 50,
        includeAllPages: optionalBoolean(args, "includeAllPages"),
      });
    case "get_company_chart":
      return client.getCompanyChart(requireString(args, "symbol"), {
        metrics: optionalChartMetrics(args),
        days: optionalDays(args),
        mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
        companyId: optionalNumber(args, "companyId"),
      });
    case "list_chart_presets":
      return client.listChartPresets();
    case "get_company_chart_preset":
      return client.getCompanyChartPreset(
        requireString(args, "symbol"),
        requireStringEnum(args, "preset", CHART_PRESET_KEYS),
        {
          days: optionalDays(args),
          mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
          companyId: optionalNumber(args, "companyId"),
        },
      );
    case "get_schedule":
      return client.getSchedule(requireString(args, "symbol"), {
        parent: requireString(args, "parent"),
        section: requireStringEnum(args, "section", SCHEDULE_SECTIONS),
        mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
        companyId: optionalNumber(args, "companyId"),
      });
    case "list_schedule_definitions":
      return client.listScheduleDefinitions(optionalEnum(args, "section", SCHEDULE_SECTIONS));
    case "get_schedule_by_key":
      return client.getScheduleByKey(
        requireString(args, "symbol"),
        requireStringEnum(args, "key", SCHEDULE_KEYS),
        {
          mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
          companyId: optionalNumber(args, "companyId"),
        },
      );
    case "get_all_schedules":
      return client.getAllSchedules(requireString(args, "symbol"), {
        mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
        keys: optionalScheduleKeys(args),
        companyId: optionalNumber(args, "companyId"),
      });
    case "get_investor_holdings":
      return client.getInvestorHoldings(
        requireString(args, "symbol"),
        requireStringEnum(args, "category", SHAREHOLDING_CATEGORIES),
        {
          period: optionalEnum(args, "period", SHAREHOLDING_PERIODS),
          mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
          companyId: optionalNumber(args, "companyId"),
        },
      );
    case "get_all_shareholding_drilldowns":
      return client.getAllShareholdingDrilldowns(requireString(args, "symbol"), {
        period: optionalEnum(args, "period", SHAREHOLDING_PERIODS),
        mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
        companyId: optionalNumber(args, "companyId"),
      });
    case "get_segment_results":
      return client.getSegmentResults(requireString(args, "symbol"), {
        section: optionalEnum(args, "section", SEGMENT_SECTIONS),
        segtype: optionalSegtype(args),
        mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
        companyId: optionalNumber(args, "companyId"),
      });
    case "get_related_party_transactions":
      return client.getRelatedPartyTransactions(requireString(args, "symbol"), {
        mode: optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
        companyId: optionalNumber(args, "companyId"),
      });
    case "list_screens":
      return client.listScreens({
        page: optionalNumber(args, "page") ?? 1,
        includeAllPages: optionalBoolean(args, "includeAllPages"),
        maxPages: optionalNumber(args, "maxPages"),
        q: optionalString(args, "q"),
        sort: optionalEnum(args, "sort", LIST_SCREENS_SORTS),
        order: optionalEnum(args, "order", SORT_ORDERS),
      });
    case "list_predefined_screens":
      return client.listPredefinedScreens();
    case "get_screen_details":
      return client.getScreenDetails(requireNumber(args, "screenId"), requireString(args, "slug"), {
        page: optionalNumber(args, "page") ?? 1,
        limit: optionalNumber(args, "limit") ?? 50,
        includeAllPages: optionalBoolean(args, "includeAllPages"),
      });
    case "search_ratio_definitions":
      return client.searchRatioDefinitions(requireString(args, "query"));
    case "get_ratio_gallery":
      return client.getRatioGallery();
    case "search_hs_codes":
      return client.searchHsCodes(requireString(args, "query"));
    case "get_categorized_documents":
      return client.getCategorizedDocuments(
        requireString(args, "symbol"),
        optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
      );
    case "get_quick_ratios":
      return client.getQuickRatios(
        requireString(args, "symbol"),
        optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
      );
    case "get_warehouse_peers":
      return client.getWarehousePeers(
        requireString(args, "symbol"),
        optionalEnum(args, "mode", COMPANY_MODES) ?? "consolidated",
      );
    default:
      throw new JsonRpcError(-32602, `Unknown tool: ${name}`);
  }
}

function send(msg: unknown): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let req: JsonRpcRequest;
  try {
    req = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error: invalid JSON" },
    });
    return;
  }

  if (typeof req !== "object" || req === null || Array.isArray(req)) {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    });
    return;
  }

  const id = req.id ?? null;

  if (typeof req.method !== "string") {
    if (id !== null) {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Invalid Request: 'method' must be a string" },
      });
    }
    return;
  }

  try {
    if (req.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "screener-india", version: "1.0.1" },
        },
      });
      return;
    }

    if (req.method === "notifications/initialized") {
      return;
    }

    if (req.method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }

    if (req.method === "tools/call") {
      if (
        req.params !== undefined &&
        (typeof req.params !== "object" || req.params === null || Array.isArray(req.params))
      ) {
        throw new JsonRpcError(-32602, "Invalid params: 'params' must be an object");
      }
      const params = req.params ?? {};
      if (typeof params.name !== "string" || params.name.trim().length === 0) {
        throw new JsonRpcError(-32602, "Invalid params: 'name' must be a non-empty string");
      }
      if (
        params.arguments !== undefined &&
        (typeof params.arguments !== "object" ||
          params.arguments === null ||
          Array.isArray(params.arguments))
      ) {
        throw new JsonRpcError(-32602, "Invalid params: 'arguments' must be an object");
      }
      const args = (params.arguments as Record<string, unknown>) ?? {};
      const result = await handleToolCall(params.name, args);
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(result) }] },
      });
      return;
    }

    if (id !== null) {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      });
    }
  } catch (err) {
    if (id !== null) {
      const code = err instanceof JsonRpcError ? err.code : -32000;
      send({
        jsonrpc: "2.0",
        id,
        error: { code, message: err instanceof Error ? err.message : String(err) },
      });
    }
  }
});
