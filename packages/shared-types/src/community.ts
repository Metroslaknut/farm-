/**
 * Community feed (Part 09). Everything here is what the API returns / accepts; clients never see e-mails or
 * internal moderation notes of other users.
 */

export const POST_VISIBILITIES = ['public', 'followers', 'private'] as const;
export type PostVisibility = (typeof POST_VISIBILITIES)[number];
export const COMMUNITY_POST_VISIBILITIES = ['public', 'followers', 'private', 'custom'] as const;
export type CommunityPostVisibility = (typeof COMMUNITY_POST_VISIBILITIES)[number];

/** `published` is the only status shown to others. `hidden`/`removed` are set by moderators, `deleted` by the author. */
export const CONTENT_STATUSES = ['published', 'hidden', 'removed', 'deleted'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const POST_MEDIA_KINDS = ['image', 'video'] as const;
export type PostMediaKind = (typeof POST_MEDIA_KINDS)[number];
export const POST_KINDS = ['standard', 'live', 'share', 'poll'] as const;
export type PostKind = (typeof POST_KINDS)[number];
export const POST_PUBLICATION_STATES = ['published', 'processing', 'failed'] as const;
export type PostPublicationState = (typeof POST_PUBLICATION_STATES)[number];

export const REACTION_TYPES = ['like', 'love', 'haha', 'wow', 'sad', 'angry'] as const;
export type ReactionType = (typeof REACTION_TYPES)[number];

export const FEED_SCOPES = ['all', 'following', 'videos', 'saved'] as const;
export type FeedScope = (typeof FEED_SCOPES)[number];
/** `recent`: newest first. `trending`: last 7 days by engagement. `relevant`/`recommended`: ranked discovery feeds. */
export const FEED_SORTS = ['recent', 'trending', 'relevant', 'recommended'] as const;
export type FeedSort = (typeof FEED_SORTS)[number];

export const COMMENT_SORTS = ['oldest', 'newest', 'popular'] as const;
export type CommentSort = (typeof COMMENT_SORTS)[number];

export const PROFILE_PRIVACIES = ['public', 'followers', 'private'] as const;
export type ProfilePrivacy = (typeof PROFILE_PRIVACIES)[number];

export const REPORT_TARGETS = ['post', 'comment', 'video', 'live', 'story'] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];
export const REPORT_REASONS = [
  'spam',
  'abuse',
  'misinformation',
  'animal_cruelty',
  'illegal',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_STATUSES = ['open', 'actioned', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
/** What a moderator may do when resolving a report. */
export const MODERATION_ACTIONS = ['dismiss', 'hide', 'remove'] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export const POST_LIMITS = {
  body: 2000,
  media: 4,
  comment: 1000,
  caption: 200,
  location: 120,
  pollQuestion: 200,
  pollOption: 100,
} as const;

/** Public profile text (sign-up, profile edit and the user model share these). */
export const PROFILE_LIMITS = { displayName: 80, bio: 300 } as const;

export interface CursorPage<T> {
  items: T[];
  /** Pass back as `cursor` to get the next page; absent on the last page. */
  nextCursor?: string;
}

export interface PublicAuthor {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
}

export interface PostMedia {
  id: string;
  kind: PostMediaKind;
  url: string;
  mediaId?: string | null;
  processingState?: 'processing' | 'ready' | 'failed' | undefined;
  mimeType?: string | null;
  caption?: string | null;
}

export interface ModerationEntry {
  at: string;
  by: string;
  action: string;
  reason?: string | null;
}

export interface ViewerState {
  reacted: boolean;
  reactionType?: ReactionType | null;
}

export interface PostPollOptionDTO {
  id: string;
  text: string;
  voteCount: number;
}

export interface PostPollDTO {
  question: string;
  options: PostPollOptionDTO[];
  totalVotes: number;
  allowMultiple: boolean;
  expiresAt?: string | null;
  viewerVotedOptionIds: string[];
}

export interface PostDTO {
  id: string;
  author: PublicAuthor;
  body: string;
  kind?: PostKind | undefined;
  publicationState?: PostPublicationState | undefined;
  liveSessionId?: string | null | undefined;
  liveState?: 'live' | 'ended' | 'interrupted' | undefined;
  media: PostMedia[];
  visibility: CommunityPostVisibility;
  status: ContentStatus;
  location?: { name: string } | null;
  taggedUsers?: PublicAuthor[];
  hashtags?: string[];
  sharedPostId?: string | null;
  group?: { id: string; name: string } | null;
  groupPostState?: 'pending' | 'approved' | 'rejected';
  sharedPost?: Omit<PostDTO, 'sharedPost'> | null;
  poll?: PostPollDTO | null;
  reactionCount: number;
  reactionSummary?: Partial<Record<ReactionType, number>>;
  commentCount: number;
  shareCount?: number;
  pinnedAt?: string | null;
  createdAt: string;
  editedAt?: string | null;
  viewer: ViewerState & {
    isAuthor: boolean;
    followsAuthor: boolean;
    saved?: boolean;
    hidden?: boolean;
  };
  /** Only for the author: why their post is not visible (never other users' internal notes). */
  moderationNotice?: string;
}

export interface CommentDTO {
  id: string;
  postId: string;
  parentId?: string | null;
  author: PublicAuthor;
  body: string;
  mediaUrl?: string | null;
  mentions?: PublicAuthor[];
  status: ContentStatus;
  reactionCount: number;
  reactionSummary?: Partial<Record<ReactionType, number>>;
  replyCount: number;
  createdAt: string;
  editedAt?: string | null;
  viewer: ViewerState & { isAuthor: boolean };
}

export interface ReactionResult {
  reacted: boolean;
  type?: ReactionType | null;
  reactionCount: number;
  reactionSummary?: Partial<Record<ReactionType, number>>;
}

export interface ReactorDTO {
  user: PublicAuthor;
  type: ReactionType;
  createdAt: string;
}

export interface UserProfileDTO {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  coverUrl?: string | null;
  bio?: string | null;
  profilePrivacy?: ProfilePrivacy;
  joinedAt: string;
  postCount: number;
  videoCount: number;
  photoCount?: number;
  storyCount?: number;
  followerCount: number;
  followingCount: number;
  isSelf: boolean;
  isFollowing: boolean;
  isOnline?: boolean;
}

export interface HashtagTrendDTO {
  tag: string;
  postCount: number;
  lastUsedAt: string;
}

export interface SuggestedUserDTO extends PublicAuthor {
  bio?: string | null;
  followerCount: number;
  isFollowing: boolean;
}

export interface OnlineFriendDTO extends PublicAuthor {
  isOnline: boolean;
  lastSeenAt?: string | null;
}

export interface FollowResult {
  following: boolean;
  followerCount: number;
}

export interface ReportDTO {
  id: string;
  targetType: ReportTarget;
  targetId: string;
  /** Id of the post/video the reported content belongs to (the target itself for posts, videos, live). */
  postId: string;
  containerType: 'post' | 'video' | 'live' | 'story';
  reason: ReportReason;
  details?: string | null;
  status: ReportStatus;
  createdAt: string;
  reporter: PublicAuthor;
  /** What was reported, as it was when reported — evidence even if the author edits or deletes it later. */
  snapshot: { body: string; author: PublicAuthor; media: PostMedia[] };
  targetStatus: ContentStatus;
  /** How many open reports exist for the same target. */
  reportsOnTarget: number;
  resolution?: {
    action: ModerationAction;
    note?: string | null;
    by: string;
    at: string;
  };
}

export interface ModerationHistoryDTO {
  entries: (ModerationEntry & { byName: string })[];
}
