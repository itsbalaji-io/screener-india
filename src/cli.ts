#!/usr/bin/env node
/* eslint-disable no-console */
import { parseArgs } from "node:util";
import { ScreenerClient } from "./client.js";
import { toCsv } from "./utils/table.js";
import type {
  ApiResponse,
  ChartOptions,
  ChartPresetKey,
  CompanyData,
  CompanyMode,
  CompanyTab,
  FinancialTable,
  ScheduleKey,
  ShareholdingCategory,
  ShareholdingPeriod,
} from "./types.js";

function printHelp(): void {
  console.log(`screener-india CLI

Usage:
  screener-india <symbol> [--mode consolidated|default] [--tab <tab>] [--json] [--csv]
  screener-india --chart <symbol> [--days 365] [--metrics Price,DMA50,DMA200,Volume] [--preset <preset>]
  screener-india --schedule <symbol> [--key <key> | --all-schedules | --parent <item> --section <quarters|profit-loss|balance-sheet|cash-flow>]
  screener-india --investors <symbol> [--category <category>] [--period quarterly|yearly]
  screener-india --all-investors <symbol> [--period quarterly|yearly]
  screener-india --segments <symbol> [--section quarters|profit-loss] [--segtype 1|2] [--csv]
  screener-india --rpt <symbol>
  screener-india --quick-ratios <symbol> [--csv]
  screener-india --warehouse-peers <symbol> [--csv]
  screener-india --docs <symbol>
  screener-india --compare <SYM1,SYM2,...> [--mode consolidated|default] [--csv]
  screener-india --search <query> [--limit 10] [--csv]
  screener-india --query "<formula>" [--limit 50] [--page 1] [--csv]
  screener-india --sectors [--csv]
  screener-india --sector <slug> [--limit 50] [--page 1] [--csv]
  screener-india --screens [--page 1] [--csv]
  screener-india --predefined-screens [--csv]
  screener-india --ratios <query> [--csv]
  screener-india --ratio-gallery
  screener-india --hs <query> [--csv]

Options:
  --mode <mode>            "consolidated" (default) or "default" (standalone)
  --tab <tab>              quarters | profit-loss | balance-sheet | cash-flow | ratios | shareholding | documents | analysis | peers
  --preset <preset>        Chart preset: price | pe | margins | ev-ebitda | pbv | mcap-to-sales
  --key <key>              Schedule key (e.g. pl-expenses, bs-borrowings, cf-operating)
  --all-schedules          Fetch all 13 schedule breakdowns for --schedule <symbol>
  --investors <symbol>     Shareholding investor drilldown for a company
  --all-investors <symbol> Fetch shareholding drilldowns across all 5 categories
  --category <cat>         promoters | foreign_institutions | domestic_institutions | government | public
  --period <period>        quarterly (default) | yearly
  --segments <symbol>      Segment results table for a company
  --segtype <1|2>          Segment type: 1 (default) or 2
  --rpt <symbol>           Related party transactions for a company
  --quick-ratios <symbol>  Quick ratios for a company
  --warehouse-peers <sym>  Warehouse peer comparison table for a company
  --docs <symbol>          Categorized documents (annual reports, ratings, concalls, announcements)
  --predefined-screens     List predefined screens from /explore/
  --ratios <query>         Search Screener.in ratio definitions
  --ratio-gallery          Fetch ratio gallery operators and groups
  --hs <query>             Search HS codes
  --cookies <str>          Session cookie string (or set SCREENER_COOKIES env var)
  --json                   Print full response envelope JSON (data, meta, warnings)
  --csv                    Print tabular output as CSV where supported
  -h, --help               Show this help message`);
}

function printJson<T>(res: ApiResponse<T>, asJson: boolean): void {
  console.log(JSON.stringify(asJson ? res : res.data, null, 2));
}

function extractTabTable(data: Partial<CompanyData>, tab: CompanyTab): FinancialTable | undefined {
  switch (tab) {
    case "quarters":
      return data.quarters;
    case "profit-loss":
      return data.profitLoss;
    case "balance-sheet":
      return data.balanceSheet;
    case "cash-flow":
      return data.cashFlow;
    case "ratios":
      return data.ratios;
    case "shareholding":
      return data.shareholding;
    case "peers":
      if (!data.peers || data.peers.length === 0) return undefined;
      return { headers: Object.keys(data.peers[0]), rows: data.peers };
    case "documents":
      if (!data.documents) return undefined;
      return {
        headers: ["title", "url"],
        rows: data.documents.map((d) => ({ title: d.title, url: d.url })),
      };
    case "analysis":
      if (!data.analysis) return undefined;
      return {
        headers: ["type", "text"],
        rows: [
          ...data.analysis.pros.map((text) => ({ type: "pro", text })),
          ...data.analysis.cons.map((text) => ({ type: "con", text })),
        ],
      };
  }
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args: rawArgs,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      mode: { type: "string" },
      tab: { type: "string" },
      cookies: { type: "string" },
      json: { type: "boolean" },
      csv: { type: "boolean" },
      search: { type: "string" },
      limit: { type: "string" },
      compare: { type: "string" },
      query: { type: "string" },
      page: { type: "string" },
      sectors: { type: "boolean" },
      sector: { type: "string" },
      screens: { type: "boolean" },
      chart: { type: "string" },
      days: { type: "string" },
      preset: { type: "string" },
      metrics: { type: "string" },
      schedule: { type: "string" },
      key: { type: "string" },
      "all-schedules": { type: "boolean" },
      parent: { type: "string" },
      section: { type: "string" },
      investors: { type: "string" },
      "all-investors": { type: "string" },
      category: { type: "string" },
      period: { type: "string" },
      segments: { type: "string" },
      segtype: { type: "string" },
      rpt: { type: "string" },
      "predefined-screens": { type: "boolean" },
      ratios: { type: "string" },
      "ratio-gallery": { type: "boolean" },
      hs: { type: "string" },
      "quick-ratios": { type: "string" },
      "warehouse-peers": { type: "string" },
      docs: { type: "string" },
    },
  });

  if (rawArgs.length === 0 || values.help) {
    printHelp();
    return;
  }

  const cookies = values.cookies ?? process.env.SCREENER_COOKIES;
  const mode = (values.mode ?? "consolidated") as CompanyMode;
  const asJson = Boolean(values.json);
  const asCsv = Boolean(values.csv);
  const client = new ScreenerClient({ cookies });

  if (values.search) {
    const limit = Number(values.limit ?? 10);
    const res = await client.searchCompanies(values.search, limit);
    if (asCsv) {
      console.log(
        toCsv({
          headers: ["symbol", "name", "url"],
          rows: res.data.map((r) => ({ symbol: r.symbol, name: r.name, url: r.url })),
        }),
      );
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.compare) {
    const symbols = values.compare
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await client.compareCompanies(symbols, mode);
    if (asCsv) {
      console.log(
        toCsv({
          headers: ["symbol", "name", "marketCap", "currentPrice", "pe", "roe", "dividendYield"],
          rows: res.data.map((r) => ({
            symbol: r.symbol,
            name: r.name,
            marketCap: r.marketCap ?? "",
            currentPrice: r.currentPrice ?? "",
            pe: r.pe ?? "",
            roe: r.roe ?? "",
            dividendYield: r.dividendYield ?? "",
          })),
        }),
      );
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.query) {
    const page = Number(values.page ?? 1);
    const limit = Number(values.limit ?? 50);
    const res = await client.runQuery(values.query, { page, limit });
    if (asCsv) {
      console.log(toCsv({ headers: res.data.columns, rows: res.data.rows }));
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.sectors) {
    const res = await client.listSectors();
    if (asCsv) {
      console.log(
        toCsv({
          headers: ["name", "slug", "url"],
          rows: res.data.map((r) => ({ name: r.name, slug: r.slug, url: r.url })),
        }),
      );
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.sector) {
    const page = Number(values.page ?? 1);
    const limit = Number(values.limit ?? 50);
    const res = await client.getSectorData(values.sector, { page, limit });
    if (asCsv) {
      console.log(toCsv({ headers: res.data.columns, rows: res.data.rows }));
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.screens) {
    const page = Number(values.page ?? 1);
    const res = await client.listScreens({ page });
    if (asCsv) {
      console.log(
        toCsv({
          headers: ["id", "slug", "title", "description", "url"],
          rows: res.data.map((r) => ({
            id: String(r.id),
            slug: r.slug,
            title: r.title,
            description: r.description,
            url: r.url,
          })),
        }),
      );
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.chart) {
    const days = values.days ? (values.days === "max" ? "max" : Number(values.days)) : undefined;
    const preset = values.preset as ChartPresetKey | undefined;
    if (preset) {
      const res = await client.getCompanyChartPreset(values.chart, preset, { days, mode });
      printJson(res, asJson);
      return;
    }
    const metrics = values.metrics
      ? values.metrics
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean)
      : undefined;
    const res = await client.getCompanyChart(values.chart, {
      days: days ?? 365,
      metrics: metrics as ChartOptions["metrics"],
      mode,
    });
    printJson(res, asJson);
    return;
  }

  if (values.schedule) {
    if (values["all-schedules"]) {
      const res = await client.getAllSchedules(values.schedule, { mode });
      printJson(res, asJson);
      return;
    }
    if (values.key) {
      const res = await client.getScheduleByKey(values.schedule, values.key as ScheduleKey, {
        mode,
      });
      printJson(res, asJson);
      return;
    }
    const parent = values.parent;
    const section = values.section as
      | "quarters"
      | "profit-loss"
      | "balance-sheet"
      | "cash-flow"
      | undefined;
    if (!parent || !section) {
      throw new Error(
        "--schedule requires --key <key> | --all-schedules | (--parent <item> and --section <quarters|profit-loss|balance-sheet|cash-flow>)",
      );
    }
    const res = await client.getSchedule(values.schedule, { parent, section, mode });
    printJson(res, asJson);
    return;
  }

  if (values.investors) {
    const category = (values.category ?? "promoters") as ShareholdingCategory;
    const period = (values.period ?? "quarterly") as ShareholdingPeriod;
    const res = await client.getInvestorHoldings(values.investors, category, { period, mode });
    printJson(res, asJson);
    return;
  }

  if (values["all-investors"]) {
    const period = (values.period ?? "quarterly") as ShareholdingPeriod;
    const res = await client.getAllShareholdingDrilldowns(values["all-investors"], {
      period,
      mode,
    });
    printJson(res, asJson);
    return;
  }

  if (values.segments) {
    const section = (values.section ?? "quarters") as "quarters" | "profit-loss";
    const segtype = Number(values.segtype ?? 1) as 1 | 2;
    const res = await client.getSegmentResults(values.segments, { section, segtype, mode });
    if (asCsv) {
      console.log(toCsv(res.data.table));
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.rpt) {
    const res = await client.getRelatedPartyTransactions(values.rpt, { mode });
    printJson(res, asJson);
    return;
  }

  if (values["quick-ratios"]) {
    const res = await client.getQuickRatios(values["quick-ratios"], mode);
    if (asCsv) {
      console.log(
        toCsv({
          headers: ["name", "value", "numericValue", "unit"],
          rows: res.data.map((r) => ({
            name: r.name,
            value: r.value,
            numericValue: r.numericValue !== null ? String(r.numericValue) : "",
            unit: r.unit ?? "",
          })),
        }),
      );
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values["warehouse-peers"]) {
    const res = await client.getWarehousePeers(values["warehouse-peers"], mode);
    if (asCsv) {
      console.log(toCsv(res.data.table));
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.docs) {
    const res = await client.getCategorizedDocuments(values.docs, mode);
    printJson(res, asJson);
    return;
  }

  if (values["predefined-screens"]) {
    const res = await client.listPredefinedScreens();
    if (asCsv) {
      console.log(
        toCsv({
          headers: ["id", "slug", "title", "description", "url"],
          rows: res.data.map((r) => ({
            id: String(r.id),
            slug: r.slug,
            title: r.title,
            description: r.description,
            url: r.url,
          })),
        }),
      );
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values.ratios) {
    const res = await client.searchRatioDefinitions(values.ratios);
    if (asCsv) {
      console.log(
        toCsv({
          headers: ["name", "description", "unit"],
          rows: res.data.map((r) => ({
            name: r.name,
            description: r.description,
            unit: r.unit,
          })),
        }),
      );
      return;
    }
    printJson(res, asJson);
    return;
  }

  if (values["ratio-gallery"]) {
    const res = await client.getRatioGallery();
    printJson(res, asJson);
    return;
  }

  if (values.hs) {
    const res = await client.searchHsCodes(values.hs);
    if (asCsv) {
      console.log(
        toCsv({
          headers: ["code", "name", "url"],
          rows: res.data.map((r) => ({ code: r.code, name: r.name, url: r.url })),
        }),
      );
      return;
    }
    printJson(res, asJson);
    return;
  }

  const symbol = positionals[0];
  if (!symbol) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  const tab = values.tab as CompanyTab | undefined;
  if (tab) {
    const res = await client.getCompanyTab(symbol, tab, mode);
    if (asCsv) {
      const table = extractTabTable(res.data, tab);
      if (!table) {
        throw new Error(`No tabular data available for tab "${tab}"`);
      }
      console.log(toCsv(table));
      return;
    }
    printJson(res, asJson);
    return;
  }

  const res = await client.getCompany(symbol, mode);
  if (asCsv) {
    console.log(
      toCsv({
        headers: ["name", "value"],
        rows: res.data.topRatios.map((r) => ({ name: r.name, value: r.value })),
      }),
    );
    return;
  }
  if (asJson) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  console.log(`${res.data.name} (${res.data.symbol}) [${res.data.mode}]`);
  for (const r of res.data.topRatios) {
    console.log(`  ${r.name}: ${r.value}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
