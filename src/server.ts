#!/usr/bin/env node
/* eslint-disable no-console */
import http from "node:http";
import { ScreenerClient } from "./client.js";
import type { ChartOptions, CompanyMode, CompanyTab } from "./types.js";

const PORT = Number(process.env.PORT ?? 3002);
const HOST = process.env.HOST ?? "0.0.0.0";

const client = new ScreenerClient({
  cookies: process.env.SCREENER_COOKIES,
  proxyUrl: process.env.SCREENER_PROXY_URL,
  cacheTtlMs: process.env.SCREENER_CACHE_TTL_MS
    ? Number(process.env.SCREENER_CACHE_TTL_MS)
    : undefined,
  minIntervalMs: process.env.SCREENER_MIN_INTERVAL_MS
    ? Number(process.env.SCREENER_MIN_INTERVAL_MS)
    : undefined,
});

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function parseMode(url: URL): CompanyMode {
  const m = url.searchParams.get("mode");
  return m === "default" ? "default" : "consolidated";
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path === "/health") {
    sendJson(res, 200, { status: "ok", timestamp: new Date().toISOString() });
    return;
  }

  if (path === "/api/search") {
    const q = url.searchParams.get("q") ?? "";
    if (!q) {
      sendJson(res, 400, { error: "Missing query parameter: q" });
      return;
    }
    const limit = Number(url.searchParams.get("limit") ?? 10);
    sendJson(res, 200, await client.searchCompanies(q, limit));
    return;
  }

  if (path === "/api/compare") {
    const symbols = (url.searchParams.get("symbols") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (symbols.length === 0) {
      sendJson(res, 400, { error: "Missing query parameter: symbols" });
      return;
    }
    sendJson(res, 200, await client.compareCompanies(symbols, parseMode(url)));
    return;
  }

  if (path === "/api/query") {
    const q = url.searchParams.get("q") ?? "";
    if (!q) {
      sendJson(res, 400, { error: "Missing query parameter: q" });
      return;
    }
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Number(url.searchParams.get("limit") ?? 50);
    sendJson(res, 200, await client.runQuery(q, { page, limit }));
    return;
  }

  if (path === "/api/sectors") {
    sendJson(res, 200, await client.listSectors());
    return;
  }

  const sectorMatch = path.match(/^\/api\/sectors\/(.+)$/);
  if (sectorMatch) {
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Number(url.searchParams.get("limit") ?? 50);
    sendJson(res, 200, await client.getSectorData(decodeURIComponent(sectorMatch[1]), { page, limit }));
    return;
  }

  if (path === "/api/screens") {
    const page = Number(url.searchParams.get("page") ?? 1);
    const q = url.searchParams.get("q") ?? undefined;
    sendJson(res, 200, await client.listScreens({ page, q }));
    return;
  }

  const screenMatch = path.match(/^\/api\/screens\/(\d+)\/([^/]+)$/);
  if (screenMatch) {
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Number(url.searchParams.get("limit") ?? 50);
    sendJson(
      res,
      200,
      await client.getScreenDetails(Number(screenMatch[1]), decodeURIComponent(screenMatch[2]), {
        page,
        limit,
      }),
    );
    return;
  }

  const chartMatch = path.match(/^\/api\/company\/([^/]+)\/chart$/);
  if (chartMatch) {
    const days = Number(url.searchParams.get("days") ?? 365);
    const metricsParam = url.searchParams.get("metrics");
    const metrics = metricsParam ? metricsParam.split(",").map((m) => m.trim()).filter(Boolean) : undefined;
    sendJson(
      res,
      200,
      await client.getCompanyChart(decodeURIComponent(chartMatch[1]), {
        days,
        metrics: metrics as ChartOptions["metrics"],
        mode: parseMode(url),
      }),
    );
    return;
  }

  const scheduleMatch = path.match(/^\/api\/company\/([^/]+)\/schedule$/);
  if (scheduleMatch) {
    const parent = url.searchParams.get("parent");
    const section = url.searchParams.get("section") as
      | "quarters"
      | "profit-loss"
      | "balance-sheet"
      | "cash-flow"
      | null;
    if (!parent || !section) {
      sendJson(res, 400, { error: "Missing query parameters: parent and section" });
      return;
    }
    sendJson(
      res,
      200,
      await client.getSchedule(decodeURIComponent(scheduleMatch[1]), {
        parent,
        section,
        mode: parseMode(url),
      }),
    );
    return;
  }

  const tabMatch = path.match(/^\/api\/company\/([^/]+)\/tab\/([^/]+)$/);
  if (tabMatch) {
    sendJson(
      res,
      200,
      await client.getCompanyTab(
        decodeURIComponent(tabMatch[1]),
        decodeURIComponent(tabMatch[2]) as CompanyTab,
        parseMode(url),
      ),
    );
    return;
  }

  const companyMatch = path.match(/^\/api\/company\/([^/]+)$/);
  if (companyMatch) {
    sendJson(
      res,
      200,
      await client.getCompany(decodeURIComponent(companyMatch[1]), parseMode(url)),
    );
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.startsWith("LOGIN_REQUIRED")
      ? 401
      : message.startsWith("BOT_CHALLENGE")
        ? 503
        : 500;
    sendJson(res, status, { error: message });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`screener-india HTTP server listening on http://${HOST}:${PORT}`);
});
