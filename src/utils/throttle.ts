export class Throttle {
  private lastCallAt = new Map<string, number>();
  private chains = new Map<string, Promise<void>>();

  constructor(private readonly defaultIntervalMs: number) {}

  async wait(scope = "default", intervalMs?: number): Promise<void> {
    const interval = intervalMs ?? this.defaultIntervalMs;
    const prev = this.chains.get(scope) ?? Promise.resolve();

    const next = prev.then(async () => {
      if (interval <= 0) {
        this.lastCallAt.set(scope, Date.now());
        return;
      }
      const last = this.lastCallAt.get(scope) ?? 0;
      const elapsed = Date.now() - last;
      if (elapsed < interval) {
        await sleep(interval - elapsed);
      }
      this.lastCallAt.set(scope, Date.now());
    });

    // Keep chain alive even if a waiter rejects downstream
    this.chains.set(scope, next.catch(() => {}));
    return next;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
