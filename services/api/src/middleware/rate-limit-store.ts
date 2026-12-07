import type { ClientRateLimitInfo, IncrementResponse, Options, Store } from 'express-rate-limit';
import { sha256Hex } from '../lib/crypto';
import { RateLimitCounter } from '../models';

const isDuplicateKey = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Fixed-window counters in MongoDB (`rate_limits`), so a limit means the same with one API instance or ten (code review
 * M-20). One atomic update per counted request: it adds a hit inside the current window, or starts a new window.
 */
export class MongoRateLimitStore implements Store {
  readonly localKeys = false;
  private windowMs = 60_000;
  private name: string | undefined;

  /** Set once, before the first request (`rateLimits`): the counters of two limiters must never mix. */
  setName(name: string): void {
    this.name = name;
  }

  get prefix(): string {
    return `${this.name ?? ''}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private id(key: string): string {
    if (!this.name)
      throw new Error('Rate limiter used without a name (create it through rateLimits)');
    return sha256Hex(`${this.name}\n${key}`);
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const doc = await RateLimitCounter.findById(this.id(key)).lean();
    if (!doc || doc.resetAt <= new Date()) return undefined;
    return { totalHits: doc.hits, resetTime: doc.resetAt };
  }

  async increment(key: string): Promise<IncrementResponse> {
    const _id = this.id(key);
    const run = async () => {
      const now = new Date();
      const live = { $gt: ['$resetAt', now] };
      return RateLimitCounter.findOneAndUpdate(
        { _id },
        [
          {
            $set: {
              hits: { $cond: [live, { $add: ['$hits', 1] }, 1] },
              resetAt: { $cond: [live, '$resetAt', new Date(now.getTime() + this.windowMs)] },
            },
          },
        ],
        { upsert: true, returnDocument: 'after', updatePipeline: true },
      ).lean();
    };
    let doc;
    try {
      doc = await run();
    } catch (error) {
      // Two first hits at once: both upserted, one lost the insert. The document exists now, so count again.
      if (!isDuplicateKey(error)) throw error;
      doc = await run();
    }
    return { totalHits: doc!.hits, resetTime: doc!.resetAt };
  }

  async decrement(key: string): Promise<void> {
    await RateLimitCounter.updateOne(
      { _id: this.id(key), hits: { $gt: 0 } },
      { $inc: { hits: -1 } },
    );
  }

  async resetKey(key: string): Promise<void> {
    await RateLimitCounter.deleteOne({ _id: this.id(key) });
  }
}
