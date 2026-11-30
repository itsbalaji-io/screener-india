import axios from "axios";

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxRetries: number,
  onRetry?: (attempt: number) => Promise<void> | void,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!shouldRetry(err) || attempt === maxRetries) break;
      const delay = computeDelayMs(err, attempt);
      await sleep(delay);
      await onRetry?.(attempt + 1);
    }
  }
  throw lastError;
}

function shouldRetry(err: unknown): boolean {
  // Never retry login/auth or bot-challenge errors — they won't resolve with more attempts
  if (
    err instanceof Error &&
    (err.message.startsWith("LOGIN_REQUIRED") || err.message.startsWith("BOT_CHALLENGE"))
  ) {
    return false;
  }
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    return !status || status === 429 || status >= 500;
  }
  return true; // network error
}

function computeDelayMs(err: unknown, attempt: number): number {
  const retryAfterMs = parseRetryAfterMs(err);
  if (retryAfterMs !== undefined) return retryAfterMs;
  const base = Math.pow(2, attempt) * 1000; // 1s, 2s, 4s…
  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}

function parseRetryAfterMs(err: unknown): number | undefined {
  if (!axios.isAxiosError(err)) return undefined;
  const header = err.response?.headers?.["retry-after"];
  if (!header) return undefined;
  const raw = Array.isArray(header) ? header[0] : String(header);
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(raw);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
