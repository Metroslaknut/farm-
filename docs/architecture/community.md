# Community feed (Part 09)

API: `services/api/src/modules/community/` · Collections: `posts`, `comments`, `reactions`, `follows`, `content_reports`.
Web: `apps/web/src/pages/community/` (route `/community`) and the moderation queue `apps/web/src/pages/admin/moderation/` (`/admin/moderation`).
The web feed always asks for `scope=all&sort=recent` (the "show" and "order by" filters were removed on 2026-12-11; the
API keeps every scope and sort for the apps). The one other list is "Saved posts" (`?scope=saved`) from the shortcuts.
Layout: search and the shortcuts (feed, groups, profile, saved — short labels, full names as `aria-label`) are one row
above the stories, ending in a red "Live" button that opens the composer's start-a-live popup (with a count of lives on
now). At 1200px and up the feed fills the width next to the chat panel (`clamp(360px, 28vw, 440px)` wide), which is
sticky under the header and exactly as tall as the rest of the screen (`--site-header-h`, measured by `SiteHeader`);
lists and messages scroll inside it. Below 1200px it is one column and chat is the `/farms/messages` page
(`/messages/*` remains a redirect for older links). `/community/*` and chat have no desktop site footer; the mobile
layout suppresses the site footer on every route and keeps its utility links in the bottom-bar Menu tab.
Mobile: `apps/mobile/app/community/**`, `src/components/community/**` (entry card on the Home tab).

## Model

| Collection                | Notes                                                                                                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `posts`                   | author, text (≤ 2000), ≤ 4 images or one provider video (`mediaId`), `kind` (`standard`/`live`), optional `liveSessionId`, optional `groupId` and approval state, publication state, `visibility`, `status`, counters, `edits[]`, `moderation[]` |
| `comments`                | `postId`, `parentId` (replies are one level deep: a reply to a reply attaches to the top-level comment), status, counters, history                                                                                                               |
| `reactions`               | one row per `(targetType, targetId, userId)` — **unique index**; target is a post or a comment                                                                                                                                                   |
| `follows`                 | unique `(followerId, followeeId)`                                                                                                                                                                                                                |
| `content_reports`         | reporter, target, reason, **snapshot of the reported content**, status, resolution; unique open report per `(reporter, target)`                                                                                                                  |
| `stories`                 | author, media items, visibility, status and `expiresAt` (24 hours); expiry is enforced by reads, not physical document deletion                                                                                                                  |
| `story_views`             | unique `(storyId, userId)` so each signed-in viewer is counted once                                                                                                                                                                              |
| `story_reactions`         | unique `(storyId, userId)` with one reaction type per viewer                                                                                                                                                                                     |
| `story_replies`           | story, author, body and creation time; a reply creates an in-app notification                                                                                                                                                                    |
| `community_groups`        | owner, description, rules, visibility, post-approval setting, lifecycle status and member count                                                                                                                                                  |
| `community_group_members` | unique `(groupId, userId)`, role (`owner`/`moderator`/`member`), state (`active`/`pending`/`rejected`) and join time                                                                                                                             |

Content `status`: `published` (visible), `hidden` / `removed` (set by moderators), `deleted` (set by the author; soft delete). Nothing is ever physically removed, so
moderators keep the evidence and every status change is appended to `moderation[]` (who, when, why).

## Rules enforced by the API

- Public discovery uses `GET /posts/public`: guests see published public posts only; sign-in-specific state is optional. Mutations and private/follower views still require authentication. Public author data is only `id`, `displayName`, `avatarUrl` (never e-mail/phone).
- **Visibility** (`public` / `followers` / `private`) is decided in one function (`loadVisiblePost`). Feed, by-id read, comments, reactions and reports all go through
  it, so a post the caller may not see is `404` everywhere (indistinguishable from missing). Unfollowing removes access immediately.
- **Edit/delete only your own content** (`404` for anyone else, even the post owner for comments, even moderators). Edits keep the previous text (last 10) and mark `editedAt`.
  Moderated content is locked for the author (`409 CONTENT_LOCKED`); the author can still delete it. A moderator can never resurrect something the author deleted.
- **No mass assignment**: strict schemas reject `authorId`, `status`, counters, etc.
- **Media**: legacy external `https` URLs still use `MEDIA_ALLOWED_HOSTS`. Community photos are magic-byte checked, temporarily stored through existing photo storage, claimed by one author/post, then cleaned up if abandoned. Videos reference an owned `mediaId`, may be attached once, and expose no provider asset identifier; clients request short-lived playback URLs only when needed. A post with a processing video is visible only to its author until ready. FARM+ never stores video bytes.
- **Story videos**: stories referencing a missing, hidden, removed, deleted, or not-ready video are omitted from feeds and return `404` on direct reads, without preventing other stories from loading.
- **Reactions are idempotent**: the unique index decides; the counter only moves when a row was really inserted/removed (30 parallel likes → 1 row, count 1).
- **Follows**: idempotent; not yourself; target must be an active user. `GET /users/:id/profile` shows counts of _public_ posts only.
- **Notifications**: post reactions (grouped while unread), comments, comment replies, explicit post/comment mentions and new followers create in-app notifications and realtime notification events; actor-triggered self-notifications are excluded. Mention recipients are checked against the post/video visibility rules. Starting a live notifies followers.
- **Reports**: only on content you can see, not your own, one open report per reporter/target (`409 ALREADY_REPORTED`). Moderators resolve with `dismiss` / `hide` / `remove`;
  an action settles every open report on the same content. Self-moderation (own content, own report) is refused.
- **Moderation permission** `content.moderate` (roles `moderator`, `admin`, `super_admin` by default; MFA-protected like every staff permission → `403 MFA_REQUIRED` without it).
- **Audit log**: post/comment create/update/delete, reports, resolutions, moderation changes, follow/unfollow — metadata never contains post text.
- **Rate limits** (per IP, in-memory): 30 posts/h, 120 comments/h, 600 reactions/h, 120 follows/h, 30 reports/h.

## Feed & ranking

`GET /api/v1/posts?scope=all|following|videos|saved&sort=recent|trending|relevant|recommended&authorId&hashtag&q&limit&cursor`
returns `{ items, nextCursor? }`. Hashtags are extracted from post text and normalized; body search escapes user input
before matching. Trending hashtags include only public, published posts from the last 30 days.
Search (`q`) is an unanchored, case-insensitive match, so it is bounded: the query may run for at most 2 s (`503 TIMEOUT`
after that), and on the public feed (`/posts/public`, open to guests) a term shorter than 2 characters returns no posts.
The per-user lists that feed `$in` / `$nin` are capped to the newest 2,000 follows and 1,000 hidden posts.
`scope=saved` is its own path (`listSaved`): newest **save** first, read from `saved_posts` in batches of 100 (at most 10
per request, index `(userId, createdAt, _id)`); the cursor points at a save, so a page that only skipped still returns a
cursor. A saved post is shown only while it is published, outside groups, in the caller's audience, not hidden by the
caller and by an active author (deleted, moderated, lost access or suspended author → silently left out). Saving is
idempotent (`POST`/`DELETE /posts/:id/saved`); `viewer.saved` is only present for signed-in callers. Web: "🔖 Save post /
Unsave" in every card's ⋯ menu (optimistic, "Saved · View saved" notice); a guest is asked to sign in and the post is
saved once they are back (`pendingSave.ts`, this tab only).

**Sharing.** "Share" opens the share sheet (`ShareSheet.tsx`; a popup, a bottom sheet on phones): the FARM+ reshare,
send the link in a chat, Facebook / LINE / X / WhatsApp share links (Messenger's app link on touch screens), Instagram
and TikTok through `navigator.share` (with the first photo or video as a file when `canShare({ files })`; without a
system share sheet: copy link + download + instructions), "another app" (`navigator.share`) and copy link. Links are
`/community/posts/:id?utm_source=<platform>&utm_medium=social`. A signed-in user's share is reported with
`POST /posts/:id/shares` (`post_shares`, unique `(postId, userId, platform, day)`): `shareCount` goes up once per user,
post, platform and UTC day; guests' shares are not counted. `/community/posts/:id` is open to guests (public read; other
posts ask them to sign in) and gets link-preview tags from the web Worker (`apps/web/worker/og.mjs`, see
`docs/ops/deploy-render-cloudflare.md`). Brand marks: Simple Icons (CC0), unaltered, in brand colours.

**Friends** are mutual follows (decided 2026-12-11; follows still drive the feeds). From the caller's side a person is
`none`, `requested` (you follow them), `incoming` (they follow you: a friend request) or `friend` (both); "Add friend" /
"Accept" follow, "Cancel request" / "Unfriend" unfollow. Declining sets `follows.declinedAt` on their follow: the request
leaves the list, the follow stays (index `(followeeId, createdAt, _id)`). A follow back notifies
`social.friend_accepted` instead of `social.follower_new`. `GET /users/search` matches display names and the names of
farms people own (escaped, case-insensitive, ≥ 2 characters, 2 s max, rate limited), never e-mail or phone; it returns
public fields, the owned farm's name and province, and the relationship, and leaves out suspended accounts, yourself and
both sides of a person-to-person chat block. Web: the chat panel has one search box (chats by name or last message,
friends by name; 300 ms debounce, matches marked), a "Friend requests" block with a count badge on the Friends tab,
"➕ Add friend" (`FindFriendsDialog`), `FriendActions` on profiles (adds `followsYou` to the profile) and "👤 Add friend" in
a post's ⋯ menu. The feeds are served by the `post_feed_recent` / `post_feed_engagement`
indexes (migration `0006`; `test/qa/query-plans.test.ts` fails on a COLLSCAN or in-memory SORT).

Poll ballots are stored once per `(postId, userId)` with selected option IDs. Existing single-option vote records are
backfilled by migration `0005-poll-one-ballot-per-user`; review the migration dry run and apply database migrations
through the documented release process before enabling this deployment.

- Cursor pagination, opaque and validated (a forged cursor is `400`). `recent`: `(createdAt, _id)` descending — stable while new posts arrive.
  `trending`: posts of the last 7 days ordered by `engagement` (= reactions + 2 × comments, maintained with the counters) then `_id`. It is deliberately simple:
  no time decay inside the window, no personalisation.
- `following` = people you follow plus yourself. Followers-only posts reach followers only; private posts are only returned to the author.
- Comments: oldest first, top-level (`parentId` omitted) or replies of one comment (`?parentId=`), also cursor-paginated.
  `?sort=newest` reads newest first (the two-comment preview under a feed card). Visitors may read
  `GET /posts/:id/comments` of a published public post outside groups (`loadPublicPost`, the same set as the public
  feed; everything else is `404`, no viewer state). Writing, reacting and reporting still need an account. On the web,
  feed cards show the latest two comments and open the full thread under the card; the post page keeps its own thread.

## API summary

| Method           | Path                                          | Notes                                             |
| ---------------- | --------------------------------------------- | ------------------------------------------------- |
| GET / POST       | `/posts`                                      | member feed / create                              |
| GET              | `/posts/public`                               | public read-only feed (optional auth)             |
| GET              | `/posts/hashtags/trending`                    | public-post trends; authenticated                 |
| POST / DELETE    | `/posts/photos`, `/posts/photos/:key`         | temporary author-owned community photo upload     |
| GET/PATCH/DELETE | `/posts/:id`                                  | read / edit (author) / soft-delete (author)       |
| POST / DELETE    | `/posts/:id/reactions`                        | like / unlike                                     |
| POST             | `/posts/:id/poll-votes`                       | one ballot per user; multi-option polls supported |
| POST / DELETE    | `/posts/:id/saved`                            | save / unsave a visible post                      |
| POST / DELETE    | `/posts/:id/hide`                             | hide from / restore to the caller's feed          |
| POST             | `/posts/:id/share`                            | create a captioned post linking to the original   |
| POST             | `/posts/:id/shares`                           | share sheet: record a share (`platform`)          |
| GET              | `/posts/:id/public`                           | one public post, also for guests (else 404)       |
| GET              | `/users/search?q=`                            | add-friend search (name / owned farm name)        |
| GET              | `/users/me/friend-requests`                   | followers not followed back (not declined)        |
| POST             | `/users/me/friend-requests/:userId/decline`   | hide a request (their follow stays)               |
| GET / POST       | `/posts/:id/comments`                         | list (`?parentId`) / create (`{body, parentId?}`) |
| PATCH / DELETE   | `/comments/:id`                               | author only                                       |
| POST / DELETE    | `/comments/:id/reactions`                     |                                                   |
| POST             | `/posts/:id/reports`, `/comments/:id/reports` | `{reason, details?}`                              |
| POST / DELETE    | `/users/:id/follow`                           | follow / unfollow                                 |
| GET              | `/users/:id/profile`                          | public profile + counts + `isFollowing`           |
| GET              | `/moderation/reports?status&cursor`           | `content.moderate`                                |
| GET              | `/moderation/reports/:id`                     | `content.moderate`                                |
| POST             | `/moderation/reports/:id/resolve`             | `{action: dismiss\|hide\|remove, note?}`          |
| POST             | `/moderation/:post\|comment/:id/status`       | `{status: published\|hidden\|removed, reason}`    |
| GET              | `/moderation/:post\|comment/:id/history`      | who/when/why                                      |

## Stories

Stories are stored separately from feed posts. Their `expiresAt` is set to 24 hours after creation, and all discovery and
by-id reads filter out expired stories. Story photos use the existing temporary community-photo flow and are cleaned up
after expiry; videos reference an owned, ready media record and return a short-lived signed playback URL.

| Method       | Path                     | Notes                                                     |
| ------------ | ------------------------ | --------------------------------------------------------- |
| GET          | `/stories/public`        | Anonymous, public, published, unexpired stories only      |
| GET          | `/stories`               | Signed-in stories visible to the caller                   |
| POST         | `/stories`               | Create with owned photo keys and/or owned ready video IDs |
| GET / DELETE | `/stories/:id`           | Read if visible / delete own story                        |
| POST         | `/stories/:id/views`     | Record a viewer (signed-in users)                         |
| GET          | `/stories/:id/viewers`   | Viewers of the caller's own story only                    |
| POST/DELETE  | `/stories/:id/reactions` | Set or remove the caller's reaction                       |
| POST         | `/stories/:id/replies`   | Reply and notify the story owner                          |

The web feed renders `StoryCarousel` with a full-screen-style viewer, timed progress, navigation, pause/resume, reactions,
replies, and an owner-only viewer list. The composer supports public/followers/private visibility. Custom recipient IDs
are accepted by the API but the recipient picker is not yet implemented. Replies create in-app notifications; they do
not start a chat conversation. Music is stored and shown as a title only; no music playback provider is connected.
Stories are not physically deleted at expiry, and expired-story retention cleanup is not currently scheduled.

## Groups

Groups use the existing `User` identity. A group has an owner, public/private visibility, rules, member count and an
optional post-approval requirement. Membership requests for private groups remain `pending` until an owner or moderator
approves them. Only active members can post or interact with group posts. Public group posts can be read without joining,
but remain excluded from personal and public social feeds; private group posts and pending posts are not returned to
non-members. An author can see their own pending or rejected post in that group's feed. Moderators can approve/reject
pending posts; only the owner can change moderator roles, group settings or archive the group. Group archival is soft and
preserves its content and audit history.

| Method         | Path                                         | Notes                                                        |
| -------------- | -------------------------------------------- | ------------------------------------------------------------ |
| GET / POST     | `/groups`                                    | Discover active public groups / create a group               |
| GET / PATCH    | `/groups/:id`                                | Read visible details / owner updates settings                |
| POST           | `/groups/:id/archive`                        | Owner archives the group                                     |
| POST / DELETE  | `/groups/:id/join`, `/groups/:id/membership` | Join public / request private membership; leave active group |
| GET            | `/groups/:id/members?state=active            | pending`                                                     | Active list / pending requests for owner or moderator |
| POST           | `/groups/:id/members/:userId/approve         | reject`                                                      | Review private-group join request                     |
| PATCH / DELETE | `/groups/:id/members/:userId`                | Owner changes member role; moderators may remove members     |
| GET / POST     | `/groups/:id/posts`                          | Read group feed / create a member post                       |
| GET            | `/groups/:id/pending-posts`                  | Owner/moderator moderation queue                             |
| POST           | `/groups/:id/posts/:postId/approve           | reject`                                                      | Review a pending group post                           |

Group IDs are references on existing `posts`; media, reactions, comments and authors are not duplicated. Indexes cover
group discovery, membership lookups and group-feed approval/pagination. New collections are registered for index
management and backup/restore. There is no group invite workflow, group event/story/live feature or notification for
membership requests yet.

Errors: `404` (not found / not visible / not yours), `409 CONTENT_LOCKED`, `ALREADY_REPORTED`, `ALREADY_RESOLVED`, `ALREADY_DELETED`, `CANNOT_REPORT_OWN`,
`403 SELF_MODERATION`, `400 CANNOT_FOLLOW_SELF`, `400 VALIDATION_ERROR`.

## Known limitations

- Hashtag search, escaped body search, polling, saving/hiding posts and captioned reshares are available on web. Mention
  resolution, user discovery search, story-mention notifications, link previews and blocking/muting remain
  unimplemented.
- Posts of an author who is later suspended stay in feeds until moderated (their profile and follow button do disappear). Moderators act on content, not on accounts, here;
  suspending the account is an Admin → Users action.
- Trending is a simple engagement sort (see above); counters are denormalised and could drift after a manual database edit (no reconciliation job yet).
- Rate limits are per IP and in-memory (single instance); use a shared store before running several API instances.
- Video posts and live posts are linked to the existing media/live-session lifecycle; no video recording is created for a live stream.
- Video playback: web uses `<video>`; mobile uses the installed `expo-video` player and signed playback endpoint. Native community posts can attach photos from the image picker; mobile editing of a post's text/media/visibility remains deferred.
- Existing databases: new permission `content.moderate` is added at startup; the default `moderator`/`admin` roles only receive it when a role is first created, so an admin must grant
  it to already existing roles (super_admin gets it automatically).
