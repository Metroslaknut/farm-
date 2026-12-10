import { Schema, model } from 'mongoose';

/**
 * One fixed-window rate-limit counter (`middleware/rate-limit-store.ts`), shared by every API instance. The `_id` is a
 * SHA-256 of the limiter name and the client key (IP, IP + account…), so no address or e-mail is stored. Expired
 * windows are removed by the TTL index.
 */
export interface RateLimitCounterAttrs {
  _id: string;
  hits: number;
  resetAt: Date;
}

const schema = new Schema<RateLimitCounterAttrs>(
  {
    _id: { type: String, required: true },
    hits: { type: Number, required: true },
    resetAt: { type: Date, required: true },
  },
  { collection: 'rate_limits', versionKey: false },
);
schema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimitCounter = model<RateLimitCounterAttrs>('RateLimitCounter', schema);
