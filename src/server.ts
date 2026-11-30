#!/usr/bin/env node
/* eslint-disable no-console */
import crypto from "node:crypto";
import http from "node:http";
import { CHART_PRESETS, SCHEDULE_BREAKDOWNS, ScreenerClient } from "./index.js";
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

function parseEnvPositiveInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    return fallback;
  }
  return n;
}

const PORT = parseEnvPositiveInt("PORT", 3002, 0, 65535);
const HOST = process.env.HOST ?? "0.0.0.0";
const CORS_ORIGIN = process.env.SCREENER_CORS_ORIGIN?.trim() || "*";
const MAX_CONCURRENT_REQUESTS = parseEnvPositiveInt("SCREENER_MAX_CONCURRENT", 32, 1, 1024);
const RATE_LIMIT_MAX = parseEnvPositiveInt("SCREENER_RATE_LIMIT_MAX", 120, 1, 100_000);
const RATE_LIMIT_WINDOW_MS = parseEnvPositiveInt(
  "SCREENER_RATE_LIMIT_WINDOW_MS",
  60_000,
  1_000,
  3_600_000,
);
const MAX_URL_LENGTH = 2048;

const SYMBOL_RE = /^[A-Za-z0-9._-]+$/;
const SLUG_RE = /^[A-Za-z0-9._-]+$/;
const SECTOR_RE = /^[A-Za-z0-9/_-]+$/;
const CATEGORY_RE = /^[a-z0-9_]+$/;
const SECTION_RE = /^[a-z0-9-]+$/;

const VALID_TABS = new Set<CompanyTab>([
  "quarters",
  "profit-loss",
  "balance-sheet",
  "cash-flow",
  "ratios",
  "shareholding",
  "documents",
  "analysis",
  "peers",
]);

const VALID_SCHEDULE_SECTIONS = new Set<ScheduleSection>([
  "quarters",
  "profit-loss",
  "balance-sheet",
  "cash-flow",
]);

const VALID_SEGMENT_SECTIONS = new Set<"quarters" | "profit-loss">(["quarters", "profit-loss"]);

const VALID_CATEGORIES = new Set<ShareholdingCategory>([
  "promoters",
  "foreign_institutions",
  "domestic_institutions",
  "government",
  "public",
]);

const VALID_PERIODS = new Set<ShareholdingPeriod>(["quarterly", "yearly"]);
const VALID_ORDERS = new Set<"asc" | "desc">(["asc", "desc"]);
const VALID_SCREEN_SORTS = new Set<"title" | "id">(["title", "id"]);
const VALID_CHART_PRESETS = new Set<ChartPresetKey>(Object.keys(CHART_PRESETS) as ChartPresetKey[]);
const VALID_SCHEDULE_KEYS = new Set<ScheduleKey>(Object.keys(SCHEDULE_BREAKDOWNS) as ScheduleKey[]);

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

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();
let activeRequests = 0;
let shuttingDown = false;

function buildSecurityHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
  };
  if (CORS_ORIGIN !== "*") {
    headers["Vary"] = "Origin";
  }
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.writableEnded) return;
  res.writeHead(
    status,
    buildSecurityHeaders({
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    }),
  );
  res.end(JSON.stringify(payload));
}

function decodeRouteParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function parseSymbolParam(raw: string): string | null {
  const decoded = decodeRouteParam(raw);
  if (
    !decoded ||
    decoded.length > 64 ||
    decoded === "." ||
    decoded.includes("..") ||
    !SYMBOL_RE.test(decoded)
  ) {
    return null;
  }
  return decoded;
}

function parseSlugParam(raw: string): string | null {
  const decoded = decodeRouteParam(raw);
  if (
    !decoded ||
    decoded.length > 128 ||
    decoded === "." ||
    decoded.includes("..") ||
    !SLUG_RE.test(decoded)
  ) {
    return null;
  }
  return decoded;
}

function parseSectorParam(raw: string): string | null {
  const decoded = decodeRouteParam(raw);
  if (
    !decoded ||
    decoded.length > 200 ||
    decoded.startsWith("/") ||
    decoded.endsWith("/") ||
    decoded.includes("//") ||
    decoded.includes("..") ||
    !SECTOR_RE.test(decoded)
  ) {
    return null;
  }
  return decoded;
}

function parseIntParam(
  raw: string | null,
  name: string,
  defaultValue: number,
  min: number,
  max: number,
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === null) return { ok: true, value: defaultValue };
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: `Invalid ${name}: expected integer between ${min} and ${max}` };
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    return { ok: false, error: `Invalid ${name}: expected integer between ${min} and ${max}` };
  }
  return { ok: true, value: n };
}

function parseDaysParam(
  raw: string | null,
  defaultValue?: number | "max",
): { ok: true; value: number | "max" | undefined } | { ok: false; error: string } {
  if (raw === null) return { ok: true, value: defaultValue };
  const trimmed = raw.trim();
  if (trimmed === "max") return { ok: true, value: "max" };
  const parsed = parseIntParam(trimmed, "days", 365, 1, 36_500);
  if (!parsed.ok) {
    return { ok: false, error: "Invalid days: expected integer between 1 and 36500, or 'max'" };
  }
  return { ok: true, value: parsed.value };
}

function parseBooleanParam(
  raw: string | null,
  name: string,
  defaultValue = false,
): { ok: true; value: boolean } | { ok: false; error: string } {
  if (raw === null) return { ok: true, value: defaultValue };
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return { ok: true, value: true };
  if (normalized === "false" || normalized === "0") return { ok: true, value: false };
  return { ok: false, error: `Invalid ${name}: expected boolean ('true' or 'false')` };
}

function parseMode(url: URL): CompanyMode {
  const m = url.searchParams.get("mode");
  return m === "default" ? "default" : "consolidated";
}

function isAuthorized(req: http.IncomingMessage): boolean {
  const expected = process.env.SCREENER_SERVER_TOKEN;
  if (!expected) return true;

  const authHeader = req.headers.authorization;
  if (typeof authHeader !== "string") return false;
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match) return false;

  const actualHash = crypto.createHash("sha256").update(match[1]).digest();
  const expectedHash = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function getClientIp(req: http.IncomingMessage): string {
  if (process.env.SCREENER_TRUST_PROXY === "1") {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      return forwarded.split(",")[0].trim();
    }
  }
  return req.socket.remoteAddress ?? "unknown";
}

function checkRateLimit(
  req: http.IncomingMessage,
): { allowed: true } | { allowed: false; retryAfter: number } {
  const now = Date.now();
  if (rateLimitStore.size > 5000) {
    for (const [key, entry] of rateLimitStore.entries()) {
      if (entry.resetAt <= now) rateLimitStore.delete(key);
    }
  }

  const ip = getClientIp(req);
  const existing = rateLimitStore.get(ip);
  if (!existing || existing.resetAt <= now) {
    rateLimitStore.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true };
  }

  existing.count += 1;
  if (existing.count > RATE_LIMIT_MAX) {
    const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfter };
  }
  return { allowed: true };
}

function mapErrorToHttpResponse(err: unknown): { status: number; error: string } {
  const message = err instanceof Error ? err.message : String(err);

  if (message.startsWith("LOGIN_REQUIRED")) {
    return { status: 401, error: "Authentication required for this Screener.in resource" };
  }
  if (message.startsWith("BOT_CHALLENGE")) {
    return { status: 503, error: "Upstream service temporarily unavailable" };
  }
  if (message.startsWith("COMPANY_ID_NOT_FOUND") || message.startsWith("WAREHOUSE_ID_NOT_FOUND")) {
    return { status: 404, error: "Company not found" };
  }
  if (message.startsWith("INVALID_CHART_PRESET") || message.startsWith("INVALID_SCHEDULE_KEY")) {
    return { status: 400, error: "Invalid request parameter" };
  }

  const upstreamStatus = (err as { response?: { status?: number } } | null)?.response?.status;
  if (upstreamStatus === 404) {
    return { status: 404, error: "Resource not found" };
  }
  if (upstreamStatus === 429) {
    return { status: 503, error: "Upstream rate limit exceeded" };
  }

  console.error("[screener-india-server] Request error:", message);
  return { status: 500, error: "Internal server error" };
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (shuttingDown) {
    sendJson(
      res,
      503,
      { error: "Server is shutting down" },
      { Connection: "close", "Retry-After": "5" },
    );
    return;
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, buildSecurityHeaders());
    res.end();
    return;
  }

  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed" }, { Allow: "GET, OPTIONS" });
    return;
  }

  const rawUrl = req.url ?? "/";
  if (rawUrl.length > MAX_URL_LENGTH) {
    sendJson(res, 414, { error: "Request URI too long" });
    return;
  }

  let url: URL;
  try {
    url = new URL(rawUrl, "http://localhost");
  } catch {
    sendJson(res, 400, { error: "Invalid request URL" });
    return;
  }

  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path === "/health") {
    sendJson(res, 200, { status: "ok", timestamp: new Date().toISOString() });
    return;
  }

  if (!isAuthorized(req)) {
    sendJson(res, 401, { error: "Unauthorized" }, { "WWW-Authenticate": "Bearer" });
    return;
  }

  const rateResult = checkRateLimit(req);
  if (!rateResult.allowed) {
    sendJson(
      res,
      429,
      { error: "Too many requests" },
      { "Retry-After": String(rateResult.retryAfter) },
    );
    return;
  }

  if (path === "/api/search") {
    const q = (url.searchParams.get("q") ?? "").trim();
    if (!q || q.length > 200) {
      sendJson(res, 400, { error: "Missing or invalid query parameter: q" });
      return;
    }
    const limit = parseIntParam(url.searchParams.get("limit"), "limit", 10, 1, 100);
    if (!limit.ok) {
      sendJson(res, 400, { error: limit.error });
      return;
    }
    sendJson(res, 200, await client.searchCompanies(q, limit.value));
    return;
  }

  if (path === "/api/compare") {
    const rawSymbols = (url.searchParams.get("symbols") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawSymbols.length === 0 || rawSymbols.length > 25) {
      sendJson(res, 400, { error: "Missing or invalid query parameter: symbols" });
      return;
    }
    const symbols: string[] = [];
    for (const rawSym of rawSymbols) {
      const sym = parseSymbolParam(rawSym);
      if (!sym) {
        sendJson(res, 400, { error: `Invalid symbol in symbols list: ${rawSym}` });
        return;
      }
      symbols.push(sym);
    }
    sendJson(res, 200, await client.compareCompanies(symbols, parseMode(url)));
    return;
  }

  if (path === "/api/query") {
    const q = (url.searchParams.get("q") ?? "").trim();
    if (!q || q.length > 1000) {
      sendJson(res, 400, { error: "Missing or invalid query parameter: q" });
      return;
    }
    const page = parseIntParam(url.searchParams.get("page"), "page", 1, 1, 10_000);
    if (!page.ok) {
      sendJson(res, 400, { error: page.error });
      return;
    }
    const limit = parseIntParam(url.searchParams.get("limit"), "limit", 50, 1, 500);
    if (!limit.ok) {
      sendJson(res, 400, { error: limit.error });
      return;
    }
    const includeAllPages = parseBooleanParam(
      url.searchParams.get("includeAllPages"),
      "includeAllPages",
      false,
    );
    if (!includeAllPages.ok) {
      sendJson(res, 400, { error: includeAllPages.error });
      return;
    }
    const rawSort = url.searchParams.get("sort");
    const sort = rawSort !== null ? rawSort.trim() : undefined;
    if (sort !== undefined && (!sort || sort.length > 100)) {
      sendJson(res, 400, { error: "Invalid query parameter: sort" });
      return;
    }
    const rawOrder = url.searchParams.get("order");
    let order: "asc" | "desc" | undefined;
    if (rawOrder !== null) {
      const trimmedOrder = rawOrder.trim().toLowerCase();
      if (!VALID_ORDERS.has(trimmedOrder as "asc" | "desc")) {
        sendJson(res, 400, { error: "Invalid query parameter: order (expected 'asc' or 'desc')" });
        return;
      }
      order = trimmedOrder as "asc" | "desc";
    }
    sendJson(
      res,
      200,
      await client.runQuery(q, {
        page: page.value,
        limit: limit.value,
        includeAllPages: includeAllPages.value,
        ...(sort !== undefined ? { sort } : {}),
        ...(order !== undefined ? { order } : {}),
      }),
    );
    return;
  }

  if (path === "/api/sectors") {
    sendJson(res, 200, await client.listSectors());
    return;
  }

  const sectorMatch = path.match(/^\/api\/sectors\/(.+)$/);
  if (sectorMatch) {
    const sector = parseSectorParam(sectorMatch[1]);
    if (!sector) {
      sendJson(res, 400, { error: "Invalid route parameter: sector" });
      return;
    }
    const page = parseIntParam(url.searchParams.get("page"), "page", 1, 1, 10_000);
    if (!page.ok) {
      sendJson(res, 400, { error: page.error });
      return;
    }
    const limit = parseIntParam(url.searchParams.get("limit"), "limit", 50, 1, 500);
    if (!limit.ok) {
      sendJson(res, 400, { error: limit.error });
      return;
    }
    const includeAllPages = parseBooleanParam(
      url.searchParams.get("includeAllPages"),
      "includeAllPages",
      false,
    );
    if (!includeAllPages.ok) {
      sendJson(res, 400, { error: includeAllPages.error });
      return;
    }
    sendJson(
      res,
      200,
      await client.getSectorData(sector, {
        page: page.value,
        limit: limit.value,
        includeAllPages: includeAllPages.value,
      }),
    );
    return;
  }

  if (path === "/api/screens/predefined") {
    sendJson(res, 200, await client.listPredefinedScreens());
    return;
  }

  if (path === "/api/screens") {
    const page = parseIntParam(url.searchParams.get("page"), "page", 1, 1, 10_000);
    if (!page.ok) {
      sendJson(res, 400, { error: page.error });
      return;
    }
    const includeAllPages = parseBooleanParam(
      url.searchParams.get("includeAllPages"),
      "includeAllPages",
      false,
    );
    if (!includeAllPages.ok) {
      sendJson(res, 400, { error: includeAllPages.error });
      return;
    }
    const maxPages = parseIntParam(url.searchParams.get("maxPages"), "maxPages", 20, 1, 100);
    if (!maxPages.ok) {
      sendJson(res, 400, { error: maxPages.error });
      return;
    }
    const rawQ = url.searchParams.get("q");
    const q = rawQ !== null ? rawQ.trim() : undefined;
    if (q !== undefined && q.length > 200) {
      sendJson(res, 400, { error: "Invalid query parameter: q" });
      return;
    }
    const rawSort = url.searchParams.get("sort");
    let sort: "title" | "id" | undefined;
    if (rawSort !== null) {
      const trimmedSort = rawSort.trim().toLowerCase();
      if (!VALID_SCREEN_SORTS.has(trimmedSort as "title" | "id")) {
        sendJson(res, 400, { error: "Invalid query parameter: sort (expected 'title' or 'id')" });
        return;
      }
      sort = trimmedSort as "title" | "id";
    }
    const rawOrder = url.searchParams.get("order");
    let order: "asc" | "desc" | undefined;
    if (rawOrder !== null) {
      const trimmedOrder = rawOrder.trim().toLowerCase();
      if (!VALID_ORDERS.has(trimmedOrder as "asc" | "desc")) {
        sendJson(res, 400, { error: "Invalid query parameter: order (expected 'asc' or 'desc')" });
        return;
      }
      order = trimmedOrder as "asc" | "desc";
    }
    sendJson(
      res,
      200,
      await client.listScreens({
        page: page.value,
        includeAllPages: includeAllPages.value,
        maxPages: maxPages.value,
        ...(q ? { q } : {}),
        ...(sort !== undefined ? { sort } : {}),
        ...(order !== undefined ? { order } : {}),
      }),
    );
    return;
  }

  const screenMatch = path.match(/^\/api\/screens\/(\d+)\/([^/]+)$/);
  if (screenMatch) {
    const screenIdCheck = parseIntParam(screenMatch[1], "screenId", 1, 1, Number.MAX_SAFE_INTEGER);
    if (!screenIdCheck.ok) {
      sendJson(res, 400, { error: screenIdCheck.error });
      return;
    }
    const slug = parseSlugParam(screenMatch[2]);
    if (!slug) {
      sendJson(res, 400, { error: "Invalid route parameter: slug" });
      return;
    }
    const page = parseIntParam(url.searchParams.get("page"), "page", 1, 1, 10_000);
    if (!page.ok) {
      sendJson(res, 400, { error: page.error });
      return;
    }
    const limit = parseIntParam(url.searchParams.get("limit"), "limit", 50, 1, 500);
    if (!limit.ok) {
      sendJson(res, 400, { error: limit.error });
      return;
    }
    const includeAllPages = parseBooleanParam(
      url.searchParams.get("includeAllPages"),
      "includeAllPages",
      false,
    );
    if (!includeAllPages.ok) {
      sendJson(res, 400, { error: includeAllPages.error });
      return;
    }
    sendJson(
      res,
      200,
      await client.getScreenDetails(screenIdCheck.value, slug, {
        page: page.value,
        limit: limit.value,
        includeAllPages: includeAllPages.value,
      }),
    );
    return;
  }

  const chartMatch = path.match(/^\/api\/company\/([^/]+)\/chart$/);
  if (chartMatch) {
    const symbol = parseSymbolParam(chartMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    const days = parseDaysParam(url.searchParams.get("days"), 365);
    if (!days.ok) {
      sendJson(res, 400, { error: days.error });
      return;
    }
    const metricsParam = url.searchParams.get("metrics");
    const metrics = metricsParam
      ? metricsParam
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean)
      : undefined;
    if (metrics && (metrics.length > 10 || metrics.some((m) => m.length > 64))) {
      sendJson(res, 400, { error: "Invalid query parameter: metrics" });
      return;
    }
    sendJson(
      res,
      200,
      await client.getCompanyChart(symbol, {
        days: days.value,
        metrics: metrics as ChartOptions["metrics"],
        mode: parseMode(url),
      }),
    );
    return;
  }

  const chartPresetMatch = path.match(/^\/api\/company\/([^/]+)\/chart\/preset\/([^/]+)$/);
  if (chartPresetMatch) {
    const symbol = parseSymbolParam(chartPresetMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    const preset = decodeRouteParam(chartPresetMatch[2]);
    if (!preset || !SECTION_RE.test(preset) || !VALID_CHART_PRESETS.has(preset as ChartPresetKey)) {
      sendJson(res, 400, { error: "Invalid route parameter: preset" });
      return;
    }
    const days = parseDaysParam(url.searchParams.get("days"), undefined);
    if (!days.ok) {
      sendJson(res, 400, { error: days.error });
      return;
    }
    sendJson(
      res,
      200,
      await client.getCompanyChartPreset(symbol, preset as ChartPresetKey, {
        days: days.value,
        mode: parseMode(url),
      }),
    );
    return;
  }

  const scheduleMatch = path.match(/^\/api\/company\/([^/]+)\/schedule$/);
  if (scheduleMatch) {
    const symbol = parseSymbolParam(scheduleMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    const parent = (url.searchParams.get("parent") ?? "").trim();
    const rawSection = url.searchParams.get("section");
    if (!parent || parent.length > 128 || !rawSection) {
      sendJson(res, 400, { error: "Missing or invalid query parameters: parent and section" });
      return;
    }
    const section = rawSection.trim();
    if (!SECTION_RE.test(section) || !VALID_SCHEDULE_SECTIONS.has(section as ScheduleSection)) {
      sendJson(res, 400, { error: "Invalid query parameter: section" });
      return;
    }
    sendJson(
      res,
      200,
      await client.getSchedule(symbol, {
        parent,
        section: section as ScheduleSection,
        mode: parseMode(url),
      }),
    );
    return;
  }

  const schedulesMatch = path.match(/^\/api\/company\/([^/]+)\/schedules$/);
  if (schedulesMatch) {
    const symbol = parseSymbolParam(schedulesMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    const keysRaw = url.searchParams.get("keys");
    let keys: ScheduleKey[] | undefined;
    if (keysRaw !== null) {
      const list = keysRaw
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      if (
        list.length === 0 ||
        list.some((k) => !SECTION_RE.test(k) || !VALID_SCHEDULE_KEYS.has(k as ScheduleKey))
      ) {
        sendJson(res, 400, { error: "Invalid query parameter: keys" });
        return;
      }
      keys = list as ScheduleKey[];
    }
    sendJson(
      res,
      200,
      await client.getAllSchedules(symbol, {
        mode: parseMode(url),
        ...(keys ? { keys } : {}),
      }),
    );
    return;
  }

  const investorsAllMatch = path.match(/^\/api\/company\/([^/]+)\/investors$/);
  if (investorsAllMatch) {
    const symbol = parseSymbolParam(investorsAllMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    const periodRaw = (url.searchParams.get("period") ?? "quarterly").trim();
    if (!VALID_PERIODS.has(periodRaw as ShareholdingPeriod)) {
      sendJson(res, 400, { error: "Invalid query parameter: period" });
      return;
    }
    sendJson(
      res,
      200,
      await client.getAllShareholdingDrilldowns(symbol, {
        period: periodRaw as ShareholdingPeriod,
        mode: parseMode(url),
      }),
    );
    return;
  }

  const investorsMatch = path.match(/^\/api\/company\/([^/]+)\/investors\/([^/]+)$/);
  if (investorsMatch) {
    const symbol = parseSymbolParam(investorsMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    const category = decodeRouteParam(investorsMatch[2]);
    if (
      !category ||
      !CATEGORY_RE.test(category) ||
      !VALID_CATEGORIES.has(category as ShareholdingCategory)
    ) {
      sendJson(res, 400, { error: "Invalid route parameter: category" });
      return;
    }
    const periodRaw = (url.searchParams.get("period") ?? "quarterly").trim();
    if (!VALID_PERIODS.has(periodRaw as ShareholdingPeriod)) {
      sendJson(res, 400, { error: "Invalid query parameter: period" });
      return;
    }
    sendJson(
      res,
      200,
      await client.getInvestorHoldings(symbol, category as ShareholdingCategory, {
        period: periodRaw as ShareholdingPeriod,
        mode: parseMode(url),
      }),
    );
    return;
  }

  const segmentsMatch = path.match(/^\/api\/company\/([^/]+)\/segments$/);
  if (segmentsMatch) {
    const symbol = parseSymbolParam(segmentsMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    const section = (url.searchParams.get("section") ?? "quarters").trim();
    if (
      !SECTION_RE.test(section) ||
      !VALID_SEGMENT_SECTIONS.has(section as "quarters" | "profit-loss")
    ) {
      sendJson(res, 400, { error: "Invalid query parameter: section" });
      return;
    }
    const segtypeCheck = parseIntParam(url.searchParams.get("segtype"), "segtype", 1, 1, 2);
    if (!segtypeCheck.ok) {
      sendJson(res, 400, { error: segtypeCheck.error });
      return;
    }
    sendJson(
      res,
      200,
      await client.getSegmentResults(symbol, {
        section: section as "quarters" | "profit-loss",
        segtype: segtypeCheck.value as 1 | 2,
        mode: parseMode(url),
      }),
    );
    return;
  }

  const rptMatch = path.match(/^\/api\/company\/([^/]+)\/rpt$/);
  if (rptMatch) {
    const symbol = parseSymbolParam(rptMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    sendJson(
      res,
      200,
      await client.getRelatedPartyTransactions(symbol, {
        mode: parseMode(url),
      }),
    );
    return;
  }

  const documentsMatch = path.match(/^\/api\/company\/([^/]+)\/documents$/);
  if (documentsMatch) {
    const symbol = parseSymbolParam(documentsMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    sendJson(res, 200, await client.getCategorizedDocuments(symbol, parseMode(url)));
    return;
  }

  const quickRatiosMatch = path.match(/^\/api\/company\/([^/]+)\/quick-ratios$/);
  if (quickRatiosMatch) {
    const symbol = parseSymbolParam(quickRatiosMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    sendJson(res, 200, await client.getQuickRatios(symbol, parseMode(url)));
    return;
  }

  const warehousePeersMatch = path.match(/^\/api\/company\/([^/]+)\/peers\/warehouse$/);
  if (warehousePeersMatch) {
    const symbol = parseSymbolParam(warehousePeersMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    sendJson(res, 200, await client.getWarehousePeers(symbol, parseMode(url)));
    return;
  }

  const rawCompanyMatch = path.match(/^\/api\/company\/([^/]+)\/raw$/);
  if (rawCompanyMatch) {
    const symbol = parseSymbolParam(rawCompanyMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    sendJson(res, 200, await client.getCompanyRaw(symbol, parseMode(url)));
    return;
  }

  if (path === "/api/ratios/search") {
    const q = (url.searchParams.get("q") ?? "").trim();
    if (q.length > 200) {
      sendJson(res, 400, { error: "Invalid query parameter: q" });
      return;
    }
    sendJson(res, 200, await client.searchRatioDefinitions(q));
    return;
  }

  if (path === "/api/ratios/gallery") {
    sendJson(res, 200, await client.getRatioGallery());
    return;
  }

  if (path === "/api/hs/search") {
    const q = (url.searchParams.get("q") ?? "").trim();
    if (q.length > 200) {
      sendJson(res, 400, { error: "Invalid query parameter: q" });
      return;
    }
    sendJson(res, 200, await client.searchHsCodes(q));
    return;
  }

  const tabMatch = path.match(/^\/api\/company\/([^/]+)\/tab\/([^/]+)$/);
  if (tabMatch) {
    const symbol = parseSymbolParam(tabMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    const tab = decodeRouteParam(tabMatch[2]);
    if (!tab || !SECTION_RE.test(tab) || !VALID_TABS.has(tab as CompanyTab)) {
      sendJson(res, 400, { error: "Invalid route parameter: tab" });
      return;
    }
    sendJson(res, 200, await client.getCompanyTab(symbol, tab as CompanyTab, parseMode(url)));
    return;
  }

  const companyMatch = path.match(/^\/api\/company\/([^/]+)$/);
  if (companyMatch) {
    const symbol = parseSymbolParam(companyMatch[1]);
    if (!symbol) {
      sendJson(res, 400, { error: "Invalid route parameter: symbol" });
      return;
    }
    sendJson(res, 200, await client.getCompany(symbol, parseMode(url)));
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer((req, res) => {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) {
    sendJson(
      res,
      503,
      { error: "Service unavailable: too many concurrent requests" },
      { "Retry-After": "5" },
    );
    return;
  }

  activeRequests += 1;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      activeRequests = Math.max(0, activeRequests - 1);
    }
  };
  res.once("close", release);

  handleRequest(req, res)
    .catch((err) => {
      const { status, error } = mapErrorToHttpResponse(err);
      sendJson(res, status, { error });
    })
    .finally(release);
});

server.requestTimeout = 30_000;
server.headersTimeout = 10_000;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down screener-india HTTP server...`);

  const forceTimer = setTimeout(() => {
    console.error("Forced shutdown after timeout");
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  server.close((err) => {
    clearTimeout(forceTimer);
    if (err) {
      console.error("Error closing HTTP server:", err);
      process.exit(1);
    }
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

server.listen(PORT, HOST, () => {
  console.log(`screener-india HTTP server listening on http://${HOST}:${PORT}`);
});
