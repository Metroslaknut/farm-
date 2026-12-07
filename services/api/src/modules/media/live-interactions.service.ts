import type { Types } from 'mongoose';
import type { CursorPage, LiveCommentDTO } from '@farmplus/shared-types';
import type { CreateLiveCommentInput, LiveCommentListQuery } from '@farmplus/validation';
import type { Actor } from '../../context';
import { conflict, notFound } from '../../lib/errors';
import { LiveComment, LiveSession, LiveViewer } from '../../models';
import { REALTIME_EVENTS } from '@farmplus/shared-types';
import { authorOf, authorsById, decodeCursor, encodeCursor } from '../community/shared';
import { hub } from '../realtime/hub';
import { loadVisibleLive } from './live-access';

const VIEWER_ACTIVE_MS = 60_000;

function isInteractive(state: string, status: string): boolean {
  return state === 'live' && status === 'published';
}

async function viewerCounts(liveId: Types.ObjectId, hostId: Types.ObjectId) {
  const activeSince = new Date(Date.now() - VIEWER_ACTIVE_MS);
  const [row] = await LiveViewer.aggregate<{ count: number }>([
    {
      $match: {
        liveSessionId: liveId,
        userId: { $ne: hostId },
        lastSeenAt: { $gte: activeSince },
      },
    },
    { $count: 'count' },
  ]);
  return row?.count ?? 0;
}

async function publishViewerCount(liveId: Types.ObjectId, hostId: Types.ObjectId) {
  const count = await viewerCounts(liveId, hostId);
  const live = await LiveSession.findOneAndUpdate(
    { _id: liveId },
    { $set: { viewerCount: count }, $max: { peakViewerCount: count } },
    { returnDocument: 'after' },
  ).select('viewerCount peakViewerCount');
  if (!live) throw notFound('Live stream not found');
  const payload = {
    liveId: String(liveId),
    viewerCount: count,
    peakViewerCount: live.peakViewerCount,
  };
  hub.toLive(String(liveId), REALTIME_EVENTS.liveViewers, payload);
  return payload;
}

export async function listLiveComments(
  actor: Actor,
  id: Types.ObjectId,
  query: LiveCommentListQuery,
): Promise<CursorPage<LiveCommentDTO>> {
  const live = await loadVisibleLive(actor, id);
  const cursor = decodeCursor(query.cursor);
  const filter: Record<string, unknown> = { liveSessionId: live._id };
  if (cursor) {
    filter.$or = [
      { createdAt: { $lt: new Date(cursor.k) } },
      { createdAt: new Date(cursor.k), _id: { $lt: cursor.id } },
    ];
  }
  const rows = await LiveComment.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const authors = await authorsById(page.map((comment) => comment.authorId));
  const items = page
    .map((comment): LiveCommentDTO => ({
      id: String(comment._id),
      liveId: String(live._id),
      author: authorOf(authors, comment.authorId),
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
    }))
    .reverse();
  return {
    items,
    ...(rows.length > query.limit && last
      ? { nextCursor: encodeCursor(last.createdAt.getTime(), last._id) }
      : {}),
  };
}

export async function createLiveComment(
  actor: Actor,
  id: Types.ObjectId,
  input: CreateLiveCommentInput,
): Promise<LiveCommentDTO> {
  const live = await loadVisibleLive(actor, id);
  if (!isInteractive(live.state, live.status))
    throw conflict('Live chat is not open', 'CONTENT_LOCKED');
  const comment = await LiveComment.create({
    liveSessionId: live._id,
    authorId: actor.userId,
    body: input.body,
  });
  const authors = await authorsById([comment.authorId]);
  const dto: LiveCommentDTO = {
    id: String(comment._id),
    liveId: String(live._id),
    author: authorOf(authors, comment.authorId),
    body: comment.body,
    createdAt: comment.createdAt.toISOString(),
  };
  hub.toLive(String(live._id), REALTIME_EVENTS.liveComment, dto);
  return dto;
}

export async function heartbeatLiveViewer(
  actor: Actor,
  id: Types.ObjectId,
): Promise<{ liveId: string; viewerCount: number; peakViewerCount: number }> {
  const live = await loadVisibleLive(actor, id);
  if (!isInteractive(live.state, live.status))
    throw conflict('This live stream is not accepting viewers', 'CONTENT_LOCKED');
  if (actor.userId !== String(live.hostId)) {
    const now = new Date();
    await LiveViewer.updateOne(
      { liveSessionId: live._id, userId: actor.userId },
      { $set: { lastSeenAt: now }, $setOnInsert: { joinedAt: now } },
      { upsert: true },
    );
  }
  return publishViewerCount(live._id, live.hostId);
}

export async function leaveLiveViewer(
  actor: Actor,
  id: Types.ObjectId,
): Promise<{ liveId: string; viewerCount: number; peakViewerCount: number }> {
  const live = await loadVisibleLive(actor, id);
  await LiveViewer.updateOne(
    { liveSessionId: live._id, userId: actor.userId },
    { $set: { lastSeenAt: new Date(Date.now() - VIEWER_ACTIVE_MS - 1) } },
  );
  return publishViewerCount(live._id, live.hostId);
}
