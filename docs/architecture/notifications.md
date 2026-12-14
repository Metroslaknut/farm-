# Notifications

The web app provides in-app notifications and realtime updates. It does not send e-mail, SMS, or mobile push
notifications. Chat unread counts remain separate from the notification bell count.

## Storage and delivery

`services/api/src/models/notification.model.ts` stores the recipient, event type and category, safe rendered
title/body, actor, target path, optional grouping key, read time, and creation time. The `(userId, readAt, category)`
index supports unread and category queries. A TTL index expires notifications after 90 days; MongoDB TTL deletion is
asynchronous. The migration is `0008-notification-retention-90-days`.

Notification text must not contain private content such as chat messages or offer notes. Targets are application paths,
and opening them still goes through the destination's normal authorization checks. Realtime events are sent only to
the recipient's authenticated user channel. Unread chat-message notifications are excluded from the bell total because
the chat shortcut has its own unread count.

Stored categories are `orders`, `offers`, `farm`, `moderation`, `messages`, and `social`. The web inbox presents
`All`, `Orders`, `Market`, `Community`, `Farm`, and `System`; `Market`, `Community`, and `System` map to the stored
`offers`, `social`, and `moderation` categories. Orders and moderation notifications cannot be disabled in preferences.

Unread reactions on the same post are grouped; incoming chat messages are grouped by conversation. Other events are
individually stored and delivered. Preference controls currently cover in-app delivery only.

## Event coverage and limitations

Implemented event hooks include order and offer lifecycle events, listing/product moderation, reviews, wallet credits
and withdrawals, farm invitations and membership, new messages, community reactions/comments/shares/follows/friend
acceptance, explicit post/comment mentions, live starts for followers, login from a previously unseen user-agent, and
seven-day vaccination/health and expected-delivery reminders. Staff with `settings.manage` can publish an audited
system announcement; delivery resumes in idempotent chunks after API restarts.

Farm reminders run from API housekeeping because the worker has no scheduler or queue. Recipients are limited to
active farm members with the matching health-record or breeding read permission. Post mentions use explicitly selected
user IDs; a recipient is notified only if the post or video remains visible to them. System announcements target
active accounts and carry only administrator-authored text plus an optional in-app path.
Friend requests are represented by new-follower notifications; a mutual follow creates a friend-accepted notification.
Story mentions and farm reminders for events other than health follow-ups and expected delivery remain unsupported.
