/**
 * Stories (Facebook/Instagram-style, 24h ephemeral). A story is one image or video, optionally with an overlaid
 * caption and stickers, owned by one user. The API only ever returns stories that have not expired; clients never
 * see another user's e-mail or internal moderation notes.
 */
import type {
  CommunityPostVisibility,
  ContentStatus,
  PublicAuthor,
  ReactionType,
} from './community';

export const STORY_MEDIA_KINDS = ['image', 'video'] as const;
export type StoryMediaKind = (typeof STORY_MEDIA_KINDS)[number];

/** A story lives for 24 hours; `STORY_TTL_MS` is the single source of truth shared by the API and clients. */
export const STORY_TTL_MS = 24 * 60 * 60 * 1000;

export const STORY_LIMITS = {
  caption: 500,
  sticker: 20,
  musicTitle: 100,
  /** A single story item (image or video) per user per `createdAt` bucket is allowed; clients group them. */
  durationSeconds: 60,
} as const;

export interface StoryTextOverlay {
  text: string;
  color?: string | undefined;
  background?: string | undefined;
  position?: 'top' | 'center' | 'bottom' | undefined;
}

/** One image/video frame of a story, as returned to clients. */
export interface StoryItemDTO {
  id: string;
  kind: StoryMediaKind;
  url: string;
  mediaId?: string | null;
  processingState?: 'processing' | 'ready' | 'failed' | undefined;
  mimeType?: string | null;
  caption?: string | null;
  textOverlay?: StoryTextOverlay | null;
  musicTitle?: string | null;
  /** Emoji / sticker overlays rendered on top of the media. */
  stickers: string[];
  /** Auto-advance delay in seconds (clamped to STORY_LIMITS.durationSeconds). */
  durationSeconds: number;
}

export interface StoryDTO {
  id: string;
  author: PublicAuthor;
  items: StoryItemDTO[];
  visibility: CommunityPostVisibility;
  status: ContentStatus;
  createdAt: string;
  /** When the story expires (createdAt + 24h). After this it is no longer returned. */
  expiresAt: string;
  viewCount: number;
  reactionCount: number;
  viewer: {
    viewed: boolean;
    isAuthor: boolean;
    /** The caller's reaction on this story, if any. */
    reacted: boolean;
    reactionType?: ReactionType | null;
  };
  moderationNotice?: string;
}

/** A single viewer of a story (author-only, for the "seen by" list). */
export interface StoryViewerDTO {
  id: string;
  name: string;
  avatarUrl?: string | null;
  viewedAt: string;
}

export interface StoryViewResult {
  viewed: boolean;
  viewCount: number;
}

export interface StoryReactionResult {
  reacted: boolean;
  type?: ReactionType | null;
  reactionCount: number;
}

/** Reply to a story: stored with the story and delivered to the author as a notification. */
export interface StoryReplyInput {
  body: string;
}

export interface StoryReplyResult {
  id: string;
  body: string;
  createdAt: string;
}
