import axios, { AxiosInstance, AxiosProxyConfig } from "axios";
import crypto from "crypto";
import { readFile } from "node:fs/promises";
import type { ClientConfig, CompanyMode, Meta, SessionAuth } from "../types.js";
import { TtlCache } from "../utils/cache.js";
import { Throttle } from "../utils/throttle.js";
import { retryWithBackoff } from "../utils/retry.js";
import { parseHtml } from "../utils/parser.js";

const PARSER_VERSION = "1.1.0";
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

type ResolvedClientConfig = Required<Omit<ClientConfig, "sessionProvider" | "sessionFilePath">> &
  Pick<ClientConfig, "sessionProvider" | "sessionFilePath">;

export abstract class BaseClient {
  protected readonly http: AxiosInstance;
  protected readonly cache: TtlCache;
  protected readonly throttle: Throttle;
  protected readonly config: ResolvedClientConfig;
  protected readonly cookieJar = new Map<string, string>();
  private explicitCsrfToken = "";
  private extraAuthHeaders: Record<string, string> = {};
  private hasConfiguredAuth = false;
  private sessionLoaded = false;
  private sessionLoadPromise: Promise<void> | null = null;

  constructor(config: ClientConfig = {}) {
    this.config = {
      baseUrl: (config.baseUrl ?? "https://www.screener.in").replace(/\/$/, ""),
      cacheTtlMs: config.cacheTtlMs ?? 300_000,
      cacheMaxEntries: config.cacheMaxEntries ?? 500,
      minIntervalMs: config.minIntervalMs ?? 200,
      maxRetries: config.maxRetries ?? 2,
      timeoutMs: config.timeoutMs ?? 20_000,
      proxyUrl: config.proxyUrl ?? "",
      cookies: config.cookies ?? "",
      sessionProvider: config.sessionProvider,
      sessionFilePath: config.sessionFilePath,
    };

    const defaultHeaders: Record<string, string> = {
      "User-Agent": DEFAULT_USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    };

    const proxy = parseProxyConfig(this.config.proxyUrl);

    this.http = axios.create({
      timeout: this.config.timeoutMs,
      headers: defaultHeaders,
      ...(proxy ? { proxy } : {}),
    });

    if (this.config.cookies) {
      this.replaceCookieJar(this.config.cookies);
      this.hasConfiguredAuth = this.cookieJar.size > 0;
      this.sessionLoaded = true;
    } else {
      this.sessionLoaded = !this.config.sessionProvider && !this.config.sessionFilePath;
    }

    this.cache = new TtlCache(this.config.cacheTtlMs, this.config.cacheMaxEntries);
    this.throttle = new Throttle(this.config.minIntervalMs);
  }

  /**
   * Authenticate with Screener.in using email & password and store session cookies.
   */
  async login(email: string, password: string): Promise<void> {
    const loginUrl = `${this.config.baseUrl}/login/`;
    await this.throttle.wait("auth");

    const getRes = await retryWithBackoff(
      () => this.http.get<string>(loginUrl, { responseType: "text" }),
      this.config.maxRetries,
    );

    const setCookies = normalizeSetCookies(getRes.headers?.["set-cookie"]);
    this.absorbSetCookies(setCookies);

    const root = parseHtml(String(getRes.data ?? ""));
    const csrfFromHtml = root
      .querySelector('input[name="csrfmiddlewaretoken"]')
      ?.getAttribute("value")
      ?.trim();
    const csrfFromCookie =
      extractCookieValue(setCookies, "csrftoken") ?? this.cookieJar.get("csrftoken");
    const csrfToken = csrfFromHtml || csrfFromCookie || "";

    const body = new URLSearchParams({
      username: email,
      password,
      ...(csrfToken ? { csrfmiddlewaretoken: csrfToken } : {}),
    });

    await this.throttle.wait("auth");
    const cookieForPost = this.serializeCookieJar();
    const postRes = await retryWithBackoff(
      () =>
        this.http.post<string>(loginUrl, body.toString(), {
          responseType: "text",
          maxRedirects: 0,
          validateStatus: (status) => status >= 200 && status < 400,
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: loginUrl,
            ...(cookieForPost ? { Cookie: cookieForPost } : {}),
          },
        }),
      this.config.maxRetries,
    );

    const authCookies = normalizeSetCookies(postRes.headers?.["set-cookie"]);
    const sessionId = extractCookieValue(authCookies, "sessionid");

    if (!sessionId) {
      throw new Error("LOGIN_FAILED: Invalid credentials or missing sessionid cookie");
    }

    this.absorbSetCookies(authCookies);
    this.hasConfiguredAuth = true;
    this.sessionLoaded = true;
  }

  /**
   * Update session cookies at runtime (e.g. from an external session provider).
   * Cache keys are auth-scoped, so public anonymous cache entries are preserved.
   */
  setCookies(cookies: string): void {
    this.clearExtraAuthHeaders();
    this.explicitCsrfToken = "";
    this.replaceCookieJar(cookies);
    this.hasConfiguredAuth = this.cookieJar.size > 0;
    this.sessionLoaded = true;
  }

  /**
   * Return the active CSRF token for mutating requests, if available.
   */
  protected getCsrfToken(): string | undefined {
    return this.explicitCsrfToken || this.cookieJar.get("csrftoken") || undefined;
  }

  /**
   * Build headers containing `X-CSRFToken` and `Referer` for mutating POST/PUT/PATCH/DELETE calls.
   */
  protected csrfHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const token = this.getCsrfToken();
    return {
      ...(token ? { "X-CSRFToken": token } : {}),
      Referer: `${this.config.baseUrl}/`,
      ...extra,
    };
  }

  /**
   * Lazily load session credentials from `sessionProvider` or `sessionFilePath` once.
   */
  protected async ensureSessionLoaded(): Promise<void> {
    if (this.sessionLoaded) return;
    if (this.sessionLoadPromise) {
      await this.sessionLoadPromise;
      return;
    }

    this.sessionLoadPromise = (async () => {
      try {
        let auth: SessionAuth | string | null | undefined;

        if (this.config.sessionProvider) {
          auth =
            typeof this.config.sessionProvider === "function"
              ? await this.config.sessionProvider()
              : await this.config.sessionProvider.getSession();
        }

        if (!auth && this.config.sessionFilePath) {
          auth = await loadSessionFromFile(this.config.sessionFilePath);
        }

        if (auth) {
          this.applySessionAuth(auth);
        }

        this.sessionLoaded = true;
      } finally {
        this.sessionLoadPromise = null;
      }
    })();

    await this.sessionLoadPromise;
  }

  protected authFingerprint(): string {
    const sessionId = this.cookieJar.get("sessionid");
    if (sessionId) {
      return crypto
        .createHash("sha256")
        .update(`sessionid=${sessionId}`)
        .digest("hex")
        .slice(0, 16);
    }

    if (this.hasConfiguredAuth) {
      const cookieStr = this.serializeCookieJar();
      const headerEntries = Object.entries(this.extraAuthHeaders)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k.toLowerCase()}=${v}`)
        .join("\n");
      const fingerprintSource = [cookieStr, this.explicitCsrfToken, headerEntries]
        .filter(Boolean)
        .join("|");
      if (fingerprintSource) {
        return crypto.createHash("sha256").update(fingerprintSource).digest("hex").slice(0, 16);
      }
    }

    return "anon";
  }

  protected cacheKey(url: string): string {
    return crypto.createHash("sha256").update(`${this.authFingerprint()}:${url}`).digest("hex");
  }

  protected meta(url: string): Meta {
    return {
      sourceUrl: url,
      fetchedAt: new Date().toISOString(),
      parserVersion: PARSER_VERSION,
    };
  }

  protected async fetchHtml(url: string, scope = "default"): Promise<string> {
    await this.ensureSessionLoaded();

    const key = this.cacheKey(`html:${url}`);
    const cached = this.cache.get<string>(key);
    if (cached) return cached;

    await this.throttle.wait(scope);

    const html = await retryWithBackoff(async () => {
      const res = await this.http.get<string>(url, {
        responseType: "text",
        maxRedirects: 5,
      });
      this.absorbSetCookies(res.headers?.["set-cookie"]);
      // Detect login-wall: screener.in redirects protected pages to /register/ or /login/
      const finalUrl: string = (res.request?.res?.responseUrl as string) ?? "";
      if (finalUrl.includes("/register") || finalUrl.includes("/login")) {
        throw new Error(`LOGIN_REQUIRED: ${url} requires a screener.in account`);
      }
      const htmlStr = String(res.data ?? "");
      assertNotBotChallenge(htmlStr, url, res.headers?.["content-type"], false);
      return htmlStr;
    }, this.config.maxRetries);

    this.cache.set(key, html);
    return html;
  }

  protected async fetchJson<T>(url: string, scope = "default"): Promise<T> {
    await this.ensureSessionLoaded();

    const key = this.cacheKey(`json:${url}`);
    const cached = this.cache.get<T>(key);
    if (cached !== undefined) return cached;

    await this.throttle.wait(scope);

    const data = await retryWithBackoff(async () => {
      const res = await this.http.get<T>(url, {
        headers: { Accept: "application/json" },
        maxRedirects: 5,
      });
      this.absorbSetCookies(res.headers?.["set-cookie"]);
      const finalUrl: string = (res.request?.res?.responseUrl as string) ?? "";
      if (finalUrl.includes("/register") || finalUrl.includes("/login")) {
        throw new Error(`LOGIN_REQUIRED: ${url} requires a screener.in account`);
      }
      assertNotBotChallenge(res.data, url, res.headers?.["content-type"], true);
      return res.data;
    }, this.config.maxRetries);

    this.cache.set(key, data);
    return data;
  }

  protected companyUrl(symbol: string, mode: CompanyMode): string {
    const base = `${this.config.baseUrl}/company/${symbol.toUpperCase()}`;
    return mode === "consolidated" ? `${base}/consolidated/` : `${base}/`;
  }

  private applySessionAuth(auth: SessionAuth | string): void {
    this.clearExtraAuthHeaders();
    this.explicitCsrfToken = "";

    if (typeof auth === "string") {
      this.replaceCookieJar(auth);
      this.hasConfiguredAuth = this.cookieJar.size > 0;
      return;
    }

    if (auth.cookies !== undefined) {
      this.replaceCookieJar(auth.cookies);
    }

    if (auth.csrfToken) {
      this.explicitCsrfToken = auth.csrfToken;
    }

    if (auth.headers) {
      for (const [key, value] of Object.entries(auth.headers)) {
        const lower = key.toLowerCase();
        if (lower === "cookie") {
          this.mergeCookieString(value);
          this.syncCookieHeader();
        } else {
          if (lower === "x-csrftoken" && !this.explicitCsrfToken) {
            this.explicitCsrfToken = value;
          }
          this.extraAuthHeaders[key] = value;
          this.http.defaults.headers.common[key] = value;
        }
      }
    }

    this.hasConfiguredAuth =
      this.cookieJar.size > 0 ||
      Boolean(this.explicitCsrfToken) ||
      Object.keys(this.extraAuthHeaders).length > 0;
  }

  private clearExtraAuthHeaders(): void {
    for (const key of Object.keys(this.extraAuthHeaders)) {
      delete this.http.defaults.headers.common[key];
    }
    this.extraAuthHeaders = {};
  }

  private replaceCookieJar(cookieString: string): void {
    this.cookieJar.clear();
    this.mergeCookieString(cookieString);
    this.syncCookieHeader();
  }

  private mergeCookieString(cookieString: string): void {
    if (!cookieString) return;
    for (const part of cookieString.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim();
      if (name) {
        this.cookieJar.set(name, value);
      }
    }
  }

  private absorbSetCookies(rawHeader: string | string[] | undefined): void {
    const headers = normalizeSetCookies(rawHeader);
    if (headers.length === 0) return;

    let changed = false;
    for (const entry of headers) {
      const semiIdx = entry.indexOf(";");
      const pair = (semiIdx >= 0 ? entry.slice(0, semiIdx) : entry).trim();
      const eqIdx = pair.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = pair.slice(0, eqIdx).trim();
      const value = pair.slice(eqIdx + 1).trim();
      if (!name) continue;

      if (!value || /;\s*max-age=0(?:\s*;|$)/i.test(entry)) {
        if (this.cookieJar.delete(name)) changed = true;
      } else {
        this.cookieJar.set(name, value);
        changed = true;
      }
    }

    if (changed) {
      this.syncCookieHeader();
    }
  }

  private serializeCookieJar(): string {
    if (this.cookieJar.size === 0) return "";

    const ordered: string[] = [];
    const sessionId = this.cookieJar.get("sessionid");
    if (sessionId !== undefined) {
      ordered.push(`sessionid=${sessionId}`);
    }
    const csrf = this.cookieJar.get("csrftoken");
    if (csrf !== undefined) {
      ordered.push(`csrftoken=${csrf}`);
    }
    for (const [name, value] of this.cookieJar.entries()) {
      if (name === "sessionid" || name === "csrftoken") continue;
      ordered.push(`${name}=${value}`);
    }
    return ordered.join("; ");
  }

  private syncCookieHeader(): void {
    const serialized = this.serializeCookieJar();
    this.config.cookies = serialized;
    if (serialized) {
      this.http.defaults.headers.common["Cookie"] = serialized;
    } else {
      delete this.http.defaults.headers.common["Cookie"];
    }
  }
}

function parseProxyConfig(proxyUrl: string): AxiosProxyConfig | undefined {
  if (!proxyUrl) return undefined;
  const parsed = new URL(proxyUrl);
  const protocol = parsed.protocol.replace(/:$/, "");
  const defaultPort = protocol === "https" ? 443 : 80;
  return {
    protocol,
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : defaultPort,
    ...(parsed.username || parsed.password
      ? {
          auth: {
            username: decodeURIComponent(parsed.username),
            password: decodeURIComponent(parsed.password),
          },
        }
      : {}),
  };
}

function normalizeSetCookies(header: string | string[] | undefined): string[] {
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function extractCookieValue(cookies: string[], name: string): string | undefined {
  for (const cookie of cookies) {
    const semiIdx = cookie.indexOf(";");
    const pair = (semiIdx >= 0 ? cookie.slice(0, semiIdx) : cookie).trim();
    const eqIdx = pair.indexOf("=");
    if (eqIdx > 0 && pair.slice(0, eqIdx).trim() === name) {
      return pair.slice(eqIdx + 1).trim();
    }
  }
  return undefined;
}

function assertNotBotChallenge(
  payload: unknown,
  url: string,
  contentTypeHeader: unknown,
  expectJson: boolean,
): void {
  if (payload === null || payload === undefined) {
    throw new Error(`BOT_CHALLENGE: Screener.in returned a challenge or empty page for ${url}`);
  }

  if (typeof payload !== "string") {
    return;
  }

  const trimmed = payload.trim();
  const contentType = typeof contentTypeHeader === "string" ? contentTypeHeader.toLowerCase() : "";

  if (
    !trimmed ||
    hasChallengeMarkers(payload) ||
    (expectJson && (contentType.includes("text/html") || looksLikeHtml(trimmed)))
  ) {
    throw new Error(`BOT_CHALLENGE: Screener.in returned a challenge or empty page for ${url}`);
  }
}

function hasChallengeMarkers(html: string): boolean {
  return (
    html.includes("cf-browser-verification") ||
    html.includes("<title>Just a moment...</title>") ||
    html.includes("/cdn-cgi/challenge-platform") ||
    html.includes("cf_chl_")
  );
}

function looksLikeHtml(trimmed: string): boolean {
  return /^\s*(?:<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>])/i.test(trimmed);
}

async function loadSessionFromFile(filePath: string): Promise<SessionAuth | undefined> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return undefined;
    }
    throw err;
  }
  return parseSessionFileContent(raw, filePath);
}

function parseSessionFileContent(raw: string, filePath: string): SessionAuth | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("{") || trimmed.startsWith("[") || trimmed.startsWith('"')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(
        `Invalid session JSON in ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (typeof parsed === "string") {
      return parsed.trim() ? { cookies: parsed.trim() } : undefined;
    }

    if (Array.isArray(parsed)) {
      const pairs = parsed
        .filter(
          (item): item is { name: string; value: string } =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof (item as Record<string, unknown>).name === "string" &&
            typeof (item as Record<string, unknown>).value === "string",
        )
        .map((item) => `${item.name.trim()}=${item.value.trim()}`);
      return pairs.length > 0 ? { cookies: pairs.join("; ") } : undefined;
    }

    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      const csrfToken = typeof obj.csrfToken === "string" ? obj.csrfToken : undefined;
      const headers = isStringRecord(obj.headers) ? obj.headers : undefined;

      if (typeof obj.cookies === "string") {
        return { cookies: obj.cookies, csrfToken, headers };
      }
      if (isStringRecord(obj.cookies)) {
        const cookieStr = serializeRecordCookies(obj.cookies);
        return { cookies: cookieStr, csrfToken, headers };
      }
      if (typeof obj.cookie === "string") {
        return { cookies: obj.cookie, csrfToken, headers };
      }
      if (csrfToken || headers) {
        return { csrfToken, headers };
      }

      const cookieStr = serializeRecordCookies(obj);
      return cookieStr ? { cookies: cookieStr } : undefined;
    }

    return undefined;
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  return lines.length > 0 ? { cookies: lines.join("; ") } : undefined;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every((v) => typeof v === "string");
}

function serializeRecordCookies(record: Record<string, unknown>): string {
  return Object.entries(record)
    .filter(([, value]) => typeof value === "string" && value.length > 0)
    .map(([name, value]) => `${name}=${String(value)}`)
    .join("; ");
}
