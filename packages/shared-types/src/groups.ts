import type { CursorPage, PublicAuthor } from './community';

export const GROUP_VISIBILITIES = ['public', 'private'] as const;
export type GroupVisibility = (typeof GROUP_VISIBILITIES)[number];
export const GROUP_MEMBER_ROLES = ['owner', 'moderator', 'member'] as const;
export type GroupMemberRole = (typeof GROUP_MEMBER_ROLES)[number];
export const GROUP_ASSIGNABLE_ROLES = ['moderator', 'member'] as const;
export const GROUP_MEMBER_STATES = ['active', 'pending', 'rejected'] as const;
export type GroupMemberState = (typeof GROUP_MEMBER_STATES)[number];

export interface GroupDTO {
  id: string;
  name: string;
  description: string;
  rules: string[];
  visibility: GroupVisibility;
  requirePostApproval: boolean;
  memberCount: number;
  owner: PublicAuthor;
  createdAt: string;
  updatedAt: string;
  viewer: {
    member: boolean;
    state: GroupMemberState | null;
    role: GroupMemberRole | null;
    canModerate: boolean;
  };
}

export interface GroupMemberDTO {
  user: PublicAuthor;
  role: GroupMemberRole;
  state: GroupMemberState;
  joinedAt: string;
}

export type GroupPage<T> = CursorPage<T>;
