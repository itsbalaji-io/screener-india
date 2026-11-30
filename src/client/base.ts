import axios, { AxiosInstance, AxiosProxyConfig } from "axios";
import crypto from "crypto";
import type { ClientConfig, CompanyMode, Meta } from "../types.js";
import { TtlCache } from "../utils/cache.js";
import { Throttle } from "../utils/throttle.js";
import { retryWithBackoff } from "../utils/retry.js";

const PARSER_VERSION = "1.1.0";
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export abstract class BaseClient {
  protected readonly http: AxiosInstance;
  protected readonly cache: TtlCache;
  protected readonly throttle: Throttle;
  protected readonly config: Required<ClientConfig>;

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
    };

    const defaultHeaders: Record<string, string> = {
      "User-Agent": DEFAULT_USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    };

    if (this.config.cookies) {
      defaultHeaders["Cookie"] = this.config.cookies;
    }

    const proxy = parseProxyConfig(this.config.proxyUrl);

    this.http = axios.create({
      timeout: this.config.timeoutMs,
      headers: defaultHeaders,
      ...(proxy ? { proxy } : {}),
    });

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
    const csrfFromCookie = extractCookieValue(setCookies, "csrftoken");
    const csrfMatch = String(getRes.data ?? "").match(
      /name=["']csrfmiddlewaretoken["']\s+value=["']([^"']+)["']/,
    );
    const csrfToken = csrfMatch?.[1] ?? csrfFromCookie ?? "";

    const body = new URLSearchParams({
      username: email,
      password,
      ...(csrfToken ? { csrfmiddlewaretoken: csrfToken } : {}),
    });

    await this.throttle.wait("auth");
    const postRes = await retryWithBackoff(
      () =>
        this.http.post<string>(loginUrl, body.toString(), {
          responseType: "text",
          maxRedirects: 0,
          validateStatus: (status) => status >= 200 && status < 400,
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: loginUrl,
            ...(csrfFromCookie ? { Cookie: `csrftoken=${csrfFromCookie}` } : {}),
          },
        }),
      this.config.maxRetries,
    );

    const authCookies = normalizeSetCookies(postRes.headers?.["set-cookie"]);
    const sessionId = extractCookieValue(authCookies, "sessionid");
    const newCsrf = extractCookieValue(authCookies, "csrftoken") ?? csrfFromCookie;

    if (!sessionId) {
      throw new Error("LOGIN_FAILED: Invalid credentials or missing sessionid cookie");
    }

    const cookieHeader = newCsrf
      ? `sessionid=${sessionId}; csrftoken=${newCsrf}`
      : `sessionid=${sessionId}`;

    this.config.cookies = cookieHeader;
    this.http.defaults.headers.common["Cookie"] = cookieHeader;
    this.cache.clear();
  }

  /**
   * Update session cookies at runtime (e.g. from an external session provider)
   * and clear cached responses so authenticated views are not shadowed by anonymous cache.
   */
  setCookies(cookies: string): void {
    this.config.cookies = cookies;
    if (cookies) {
      this.http.defaults.headers.common["Cookie"] = cookies;
    } else {
      delete this.http.defaults.headers.common["Cookie"];
    }
    this.cache.clear();
  }

  protected cacheKey(url: string): string {
    return crypto.createHash("sha256").update(url).digest("hex");
  }

  protected meta(url: string): Meta {
    return {
      sourceUrl: url,
      fetchedAt: new Date().toISOString(),
      parserVersion: PARSER_VERSION,
    };
  }

  protected async fetchHtml(url: string, scope = "default"): Promise<string> {
    const key = this.cacheKey(`html:${url}`);
    const cached = this.cache.get<string>(key);
    if (cached) return cached;

    await this.throttle.wait(scope);

    const html = await retryWithBackoff(async () => {
      const res = await this.http.get<string>(url, {
        responseType: "text",
        maxRedirects: 5,
      });
      // Detect login-wall: screener.in redirects protected pages to /register/ or /login/
      const finalUrl: string = (res.request?.res?.responseUrl as string) ?? "";
      if (finalUrl.includes("/register") || finalUrl.includes("/login")) {
        throw new Error(`LOGIN_REQUIRED: ${url} requires a screener.in account`);
      }
      const htmlStr = String(res.data ?? "");
      if (
        !htmlStr.trim() ||
        htmlStr.includes("cf-browser-verification") ||
        htmlStr.includes("<title>Just a moment...</title>")
      ) {
        throw new Error(`BOT_CHALLENGE: Screener.in returned a challenge or empty page for ${url}`);
      }
      return htmlStr;
    }, this.config.maxRetries);

    this.cache.set(key, html);
    return html;
  }

  protected async fetchJson<T>(url: string, scope = "default"): Promise<T> {
    const key = this.cacheKey(`json:${url}`);
    const cached = this.cache.get<T>(key);
    if (cached !== undefined) return cached;

    await this.throttle.wait(scope);

    const data = await retryWithBackoff(async () => {
      const res = await this.http.get<T>(url, {
        headers: { Accept: "application/json" },
        maxRedirects: 5,
      });
      const finalUrl: string = (res.request?.res?.responseUrl as string) ?? "";
      if (finalUrl.includes("/register") || finalUrl.includes("/login")) {
        throw new Error(`LOGIN_REQUIRED: ${url} requires a screener.in account`);
      }
      return res.data;
    }, this.config.maxRetries);

    this.cache.set(key, data);
    return data;
  }

  protected companyUrl(symbol: string, mode: CompanyMode): string {
    const base = `${this.config.baseUrl}/company/${symbol.toUpperCase()}`;
    return mode === "consolidated" ? `${base}/consolidated/` : `${base}/`;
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
    const match = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    if (match) return match[1];
  }
  return undefined;
}
