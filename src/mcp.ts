#!/usr/bin/env node
import readline from "node:readline";
import { ScreenerClient } from "./client.js";
import type { ChartOptions, CompanyMode, CompanyTab } from "./types.js";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "get_company",
    description: "Fetch full Indian stock fundamentals, ratios, financial tables, peers, and analysis from Screener.in",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "NSE/BSE ticker symbol (e.g. TCS, RELIANCE)" },
        mode: { type: "string", enum: ["consolidated", "default"], default: "consolidated" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_company_tab",
    description: "Fetch a specific financial section (quarters, profit-loss, balance-sheet, cash-flow, ratios, shareholding, documents, analysis, peers)",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        tab: {
          type: "string",
          enum: [
            "quarters",
            "profit-loss",
            "balance-sheet",
            "cash-flow",
            "ratios",
            "shareholding",
            "documents",
            "analysis",
            "peers",
          ],
        },
        mode: { type: "string", enum: ["consolidated", "default"], default: "consolidated" },
      },
      required: ["symbol", "tab"],
    },
  },
  {
    name: "compare_companies",
    description: "Compare multiple Indian stocks side-by-side",
    inputSchema: {
      type: "object",
      properties: {
        symbols: { type: "array", items: { type: "string" } },
        mode: { type: "string", enum: ["consolidated", "default"], default: "consolidated" },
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
    description: "Run a custom Screener.in formula query (e.g. 'Market Capitalization > 500 AND Return on equity > 20')",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        page: { type: "number", default: 1 },
        limit: { type: "number", default: 50 },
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
      },
      required: ["sector"],
    },
  },
  {
    name: "get_company_chart",
    description: "Fetch historical chart datasets (Price, DMA50, DMA200, Volume, PE) for an Indian stock",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        metrics: { type: "array", items: { type: "string" }, default: ["Price", "DMA50", "DMA200", "Volume"] },
        days: { type: "number", default: 365 },
        mode: { type: "string", enum: ["consolidated", "default"], default: "consolidated" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_schedule",
    description: "Fetch expandable financial schedule breakdown for a line item (e.g. Sales, Expenses, Borrowings)",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string" },
        parent: { type: "string", description: "Line item name (e.g. Sales, Expenses, Borrowings)" },
        section: { type: "string", enum: ["quarters", "profit-loss", "balance-sheet", "cash-flow"] },
        mode: { type: "string", enum: ["consolidated", "default"], default: "consolidated" },
      },
      required: ["symbol", "parent", "section"],
    },
  },
  {
    name: "list_screens",
    description: "List public stock screens on Screener.in",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "number", default: 1 },
        q: { type: "string", description: "Optional filter query" },
      },
    },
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
      },
      required: ["screenId", "slug"],
    },
  },
];

const client = new ScreenerClient({ cookies: process.env.SCREENER_COOKIES });

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "get_company":
      return client.getCompany(String(args.symbol), (args.mode as CompanyMode) ?? "consolidated");
    case "get_company_tab":
      return client.getCompanyTab(
        String(args.symbol),
        args.tab as CompanyTab,
        (args.mode as CompanyMode) ?? "consolidated",
      );
    case "compare_companies":
      return client.compareCompanies(
        Array.isArray(args.symbols) ? args.symbols.map(String) : [],
        (args.mode as CompanyMode) ?? "consolidated",
      );
    case "search_companies":
      return client.searchCompanies(String(args.query), Number(args.limit ?? 10));
    case "run_query":
      return client.runQuery(String(args.query), {
        page: Number(args.page ?? 1),
        limit: Number(args.limit ?? 50),
      });
    case "list_sectors":
      return client.listSectors();
    case "get_sector_data":
      return client.getSectorData(String(args.sector), {
        page: Number(args.page ?? 1),
        limit: Number(args.limit ?? 50),
      });
    case "get_company_chart":
      return client.getCompanyChart(String(args.symbol), {
        metrics: Array.isArray(args.metrics) ? (args.metrics.map(String) as ChartOptions["metrics"]) : undefined,
        days: args.days !== undefined ? Number(args.days) : undefined,
        mode: (args.mode as CompanyMode) ?? "consolidated",
      });
    case "get_schedule":
      return client.getSchedule(String(args.symbol), {
        parent: String(args.parent),
        section: String(args.section) as "quarters" | "profit-loss" | "balance-sheet" | "cash-flow",
        mode: (args.mode as CompanyMode) ?? "consolidated",
      });
    case "list_screens":
      return client.listScreens({
        page: Number(args.page ?? 1),
        q: args.q ? String(args.q) : undefined,
      });
    case "get_screen_details":
      return client.getScreenDetails(Number(args.screenId), String(args.slug), {
        page: Number(args.page ?? 1),
        limit: Number(args.limit ?? 50),
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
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
    return;
  }

  const id = req.id ?? null;

  try {
    if (req.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "screener-india", version: "1.1.0" },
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
      const params = req.params ?? {};
      const name = String(params.name ?? "");
      const args = (params.arguments as Record<string, unknown>) ?? {};
      const result = await handleToolCall(name, args);
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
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
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
      });
    }
  }
});
