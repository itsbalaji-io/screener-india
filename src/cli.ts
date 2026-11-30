#!/usr/bin/env node
/* eslint-disable no-console */
import { ScreenerClient } from "./client.js";
import type { ChartOptions, CompanyMode, CompanyTab } from "./types.js";

function printHelp(): void {
  console.log(`screener-india CLI

Usage:
  screener-india <symbol> [--mode consolidated|default] [--tab <tab>] [--json]
  screener-india --chart <symbol> [--days 365] [--metrics Price,DMA50,DMA200,Volume]
  screener-india --schedule <symbol> --parent <item> --section <quarters|profit-loss|balance-sheet|cash-flow>
  screener-india --compare <SYM1,SYM2,...> [--mode consolidated|default]
  screener-india --search <query> [--limit 10]
  screener-india --query "<formula>" [--limit 50] [--page 1]
  screener-india --sectors
  screener-india --sector <slug> [--limit 50] [--page 1]
  screener-india --screens [--page 1]

Options:
  --mode <mode>     "consolidated" (default) or "default" (standalone)
  --tab <tab>       quarters | profit-loss | balance-sheet | cash-flow | ratios | shareholding | documents | analysis | peers
  --cookies <str>   Session cookie string (or set SCREENER_COOKIES env var)
  --json            Print raw JSON output
  -h, --help        Show this help message`);
}

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    printHelp();
    return;
  }

  const cookies = getArg(args, "--cookies") ?? process.env.SCREENER_COOKIES;
  const mode = (getArg(args, "--mode") ?? "consolidated") as CompanyMode;
  const asJson = args.includes("--json");
  const client = new ScreenerClient({ cookies });

  const searchQ = getArg(args, "--search");
  if (searchQ) {
    const limit = Number(getArg(args, "--limit") ?? 10);
    const res = await client.searchCompanies(searchQ, limit);
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const compareArg = getArg(args, "--compare");
  if (compareArg) {
    const symbols = compareArg
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await client.compareCompanies(symbols, mode);
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const queryArg = getArg(args, "--query");
  if (queryArg) {
    const page = Number(getArg(args, "--page") ?? 1);
    const limit = Number(getArg(args, "--limit") ?? 50);
    const res = await client.runQuery(queryArg, { page, limit });
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  if (args.includes("--sectors")) {
    const res = await client.listSectors();
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const sectorSlug = getArg(args, "--sector");
  if (sectorSlug) {
    const page = Number(getArg(args, "--page") ?? 1);
    const limit = Number(getArg(args, "--limit") ?? 50);
    const res = await client.getSectorData(sectorSlug, { page, limit });
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  if (args.includes("--screens")) {
    const page = Number(getArg(args, "--page") ?? 1);
    const res = await client.listScreens({ page });
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const chartSymbol = getArg(args, "--chart");
  if (chartSymbol) {
    const daysRaw = getArg(args, "--days") ?? "365";
    const days = daysRaw === "max" ? "max" : Number(daysRaw);
    const preset = getArg(args, "--preset") as import("./types.js").ChartPresetKey | undefined;
    if (preset) {
      const res = await client.getCompanyChartPreset(chartSymbol, preset, { days, mode });
      console.log(JSON.stringify(asJson ? res : res.data, null, 2));
      return;
    }
    const metricsRaw = getArg(args, "--metrics");
    const metrics = metricsRaw ? metricsRaw.split(",").map((m) => m.trim()).filter(Boolean) : undefined;
    const res = await client.getCompanyChart(chartSymbol, { days, metrics: metrics as ChartOptions["metrics"], mode });
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const scheduleSymbol = getArg(args, "--schedule");
  if (scheduleSymbol) {
    const key = getArg(args, "--key") as import("./types.js").ScheduleKey | undefined;
    if (args.includes("--all-schedules")) {
      const res = await client.getAllSchedules(scheduleSymbol, { mode });
      console.log(JSON.stringify(asJson ? res : res.data, null, 2));
      return;
    }
    if (key) {
      const res = await client.getScheduleByKey(scheduleSymbol, key, { mode });
      console.log(JSON.stringify(asJson ? res : res.data, null, 2));
      return;
    }
    const parent = getArg(args, "--parent");
    const section = getArg(args, "--section") as "quarters" | "profit-loss" | "balance-sheet" | "cash-flow" | undefined;
    if (!parent || !section) {
      throw new Error("--schedule requires --key <key> | --all-schedules | (--parent <item> and --section <quarters|profit-loss|balance-sheet|cash-flow>)");
    }
    const res = await client.getSchedule(scheduleSymbol, { parent, section, mode });
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const investorsSymbol = getArg(args, "--investors");
  if (investorsSymbol) {
    const category = (getArg(args, "--category") ?? "promoters") as import("./types.js").ShareholdingCategory;
    const period = (getArg(args, "--period") ?? "quarterly") as import("./types.js").ShareholdingPeriod;
    const res = await client.getInvestorHoldings(investorsSymbol, category, { period, mode });
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const segmentsSymbol = getArg(args, "--segments");
  if (segmentsSymbol) {
    const section = (getArg(args, "--section") ?? "quarters") as "quarters" | "profit-loss";
    const segtype = Number(getArg(args, "--segtype") ?? 1) as 1 | 2;
    const res = await client.getSegmentResults(segmentsSymbol, { section, segtype, mode });
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const rptSymbol = getArg(args, "--rpt");
  if (rptSymbol) {
    const res = await client.getRelatedPartyTransactions(rptSymbol, { mode });
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  if (args.includes("--predefined-screens")) {
    const res = await client.listPredefinedScreens();
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const ratioSearch = getArg(args, "--ratios");
  if (ratioSearch) {
    const res = await client.searchRatioDefinitions(ratioSearch);
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const hsSearch = getArg(args, "--hs");
  if (hsSearch) {
    const res = await client.searchHsCodes(hsSearch);
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const symbol = args.find((a) => !a.startsWith("-"));
  if (!symbol) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  const tab = getArg(args, "--tab") as CompanyTab | undefined;
  if (tab) {
    const res = await client.getCompanyTab(symbol, tab, mode);
    console.log(JSON.stringify(asJson ? res : res.data, null, 2));
    return;
  }

  const res = await client.getCompany(symbol, mode);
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
