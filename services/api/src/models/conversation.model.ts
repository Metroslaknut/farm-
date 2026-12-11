import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import type { ChatSide } from '@farmplus/shared-types';

/**
 * Two kinds of conversation share this collection, the messages, unread counts, realtime, blocks and reports:
 * - `farm` (default; documents written before 2026-12-11 have no `kind`): a buyer and a farm's owners and managers.
 * - `direct`: two people who follow each other ("friends", the community chat panel). `buyerId` is the person who
 *   started it (side `buyer`), `peerId` the other one (side `seller`). There is no farm, so `farmId` holds the
 *   conversation's OWN id: a placeholder that keeps the existing unique indexes per (buyer, farm) for conversations and
 *   blocks valid without changing them. Never look a farm up by it: check `kind` first (`isDirect`).
 */
export type ConversationKind = 'farm' | 'direct';

export interface ConversationAttrs {
  _id: Types.ObjectId;
  kind?: ConversationKind;
  farmId: Types.ObjectId;
  /** The single buyer. The seller side is the farm's owners and managers, resolved live on every request. */
  buyerId: Types.ObjectId;
  /** `direct` only: the second person. */
  peerId?: Types.ObjectId | null;
  /** `direct` only: both user ids, sorted and joined, so a pair has one conversation whoever starts it. */
  pairKey?: string | null;
  subject?: { type: 'listing' | 'product'; id: Types.ObjectId; title: string } | null;
  /** Last assigned message number (atomic `$inc`); messages are ordered by it. */
  messageSeq: number;
  lastMessage?: { preview: string; side: ChatSide; at: Date } | null;
  lastMessageAt: Date;
  createdAt: Date;
}

const schema = new Schema<ConversationAttrs>(
  {
    kind: { type: String, enum: ['farm', 'direct'], default: 'farm' },
    farmId: { type: Schema.Types.ObjectId, required: true, ref: 'Farm' },
    buyerId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    peerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    pairKey: { type: String, default: null },
    subject: {
      type: new Schema(
        {
          type: { type: String, enum: ['listing', 'product'], required: true },
          id: { type: Schema.Types.ObjectId, required: true },
          title: { type: String, required: true, maxlength: 160 },
        },
        { _id: false },
      ),
      default: null,
    },
    messageSeq: { type: Number, default: 0 },
    lastMessage: {
      type: new Schema(
        {
          preview: String,
          side: { type: String, enum: ['buyer', 'seller'] },
          at: Date,
        },
        { _id: false },
      ),
      default: null,
    },
    lastMessageAt: { type: Date, default: Date.now },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: 'conversations' },
);
// One thread per buyer and farm: a second "contact seller" opens the same thread.
schema.index({ buyerId: 1, farmId: 1 }, { unique: true });
schema.index({ buyerId: 1, lastMessageAt: -1, _id: -1 });
schema.index({ farmId: 1, lastMessageAt: -1, _id: -1 });
// Direct conversations: one per pair, and the second person's list.
schema.index(
  { pairKey: 1 },
  { unique: true, partialFilterExpression: { pairKey: { $type: 'string' } } },
);
schema.index(
  { peerId: 1, lastMessageAt: -1, _id: -1 },
  { partialFilterExpression: { peerId: { $type: 'objectId' } } },
);

export const Conversation = model<ConversationAttrs>('Conversation', schema);
export type ConversationDoc = HydratedDocument<ConversationAttrs>;
export const isDirect = (conv: Pick<ConversationAttrs, 'kind'>): boolean => conv.kind === 'direct';
