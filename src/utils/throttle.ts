export class Throttle {
  private lastGlobalCallAt = 0;
  private lastCallAt = new Map<string, number>();
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly defaultIntervalMs: number) {}

  async wait(scope = "default", intervalMs?: number): Promise<void> {
    const interval = intervalMs ?? this.defaultIntervalMs;
    const prev = this.chain;

    const next = prev.then(async () => {
      if (interval <= 0) {
        const now = Date.now();
        this.lastGlobalCallAt = now;
        this.lastCallAt.set(scope, now);
        return;
      }
      const last = Math.max(this.lastGlobalCallAt, this.lastCallAt.get(scope) ?? 0);
      const elapsed = Date.now() - last;
      if (elapsed < interval) {
        await sleep(interval - elapsed);
      }
      const now = Date.now();
      this.lastGlobalCallAt = now;
      this.lastCallAt.set(scope, now);
    });

    // Keep chain alive even if a waiter rejects downstream
    this.chain = next.catch(() => {});
    return next;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
