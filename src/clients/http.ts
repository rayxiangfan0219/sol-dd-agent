import { setTimeout as sleep } from 'node:timers/promises';
import type { SourceRecord } from '../types/contracts.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class HttpError extends Error {
  constructor(readonly status: number, provider: string) {
    super(`${provider} returned HTTP ${status}`);
  }
}

type RequestSource = Pick<SourceRecord, 'provider' | 'endpoint' | 'tier' | 'sourceUrl'>;
type CachedResponse = { data: unknown; fetchedAt: string };

export class HttpClient {
  private readonly cache = new Map<string, { expiresAt: number; value: unknown }>();

  constructor(private readonly cacheTtlMs: number, private readonly fetch: FetchLike = globalThis.fetch) {}

  async get<T>(request: RequestSource, headers: Record<string, string> = {}): Promise<{ data: T; source: SourceRecord }> {
    const key = request.sourceUrl;
    const entry = this.cache.get(key);
    let value: CachedResponse;
    const cached = Boolean(entry && entry.expiresAt > Date.now());
    if (cached && entry) {
      value = entry.value as CachedResponse;
    } else {
      this.cache.delete(key);
      value = await this.fetchJson(request, headers);
      if (this.cacheTtlMs > 0) {
        for (const [url, item] of this.cache) {
          if (item.expiresAt <= Date.now()) this.cache.delete(url);
        }
        this.cache.set(key, { expiresAt: Date.now() + this.cacheTtlMs, value });
      }
    }

    return {
      data: value.data as T,
      source: { ...request, id: `${request.provider}:${key}`, fetchedAt: value.fetchedAt, cached },
    };
  }

  private async fetchJson(request: RequestSource, headers: Record<string, string>): Promise<CachedResponse> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetch(request.sourceUrl, {
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(8_000),
        });
      } catch {
        throw new Error(`${request.provider} request failed`);
      }
      if (response.ok) {
        try {
          return { data: await response.json(), fetchedAt: new Date().toISOString() };
        } catch {
          throw new Error(`${request.provider} returned invalid JSON`);
        }
      }
      await response.body?.cancel().catch(() => undefined);
      const retryable = response.status === 429 || [500, 502, 503, 504].includes(response.status);
      if (!retryable || attempt === 2) throw new HttpError(response.status, request.provider);

      const retryAfter = response.headers.get('retry-after');
      let requestedMs = 0;
      if (retryAfter) {
        const seconds = Number(retryAfter);
        requestedMs = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
      }
      await sleep(Math.min(2_000, Math.max(125 * 2 ** attempt, requestedMs || 0)));
    }
  }
}
