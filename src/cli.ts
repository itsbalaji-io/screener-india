#!/usr/bin/env node
/* eslint-disable no-console */
import { ScreenerClient } from "./client.js";
import type { CompanyMode, CompanyTab } from "./types.js";

function printHelp(): void {
  console.log(`screener-india CLI

Usage:
  screener-india <symbol> [--mode consolidated|default] [--tab <tab>] [--json]
  screener-india --compare <SYM1,SYM2,...> [--mode consolidated|default]
  screener-india --search <query> [--limit 10]
  screener-india --query "<formula>" [--limit 50] [--page 1]
  screener-india --sectors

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
