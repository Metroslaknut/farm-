# Authentication, roles & permissions (Part 03)

## Tokens and sessions

- **Access token**: JWT (HS256, 15 min default) with only `sub` and `sid`. On **every** request the API also
  checks the session row (not revoked/expired) and that the user is `active`, then resolves roles →
  permissions from the database. Nothing is cached, so logout, suspension and role changes apply immediately.
- **Refresh token**: 48 random bytes, stored only as SHA-256. Single-use rotation; presenting a used token
  revokes the whole session (theft detection). Sliding expiry (`REFRESH_TOKEN_TTL_DAYS`, 30 days default), capped
  by an **absolute lifetime** from sign-in (`SESSION_MAX_AGE_DAYS`, 90 days default, stored as `absoluteExpiresAt`):
  refreshing never extends a session past it, and after it the next refresh is refused and the session ends
  (`max_age`). Sessions created before the field existed count it from `createdAt`.
- Passwords: scrypt (N=2^15, r=8, p=1, per-user salt, parameters stored in the hash). Min 10 / max 128 chars.
- Responses go through `toPublicUser`; password hashes, token hashes and MFA secrets are never serialised.

## RBAC

Roles (`super_admin … buyer`) map to permissions in `role_permissions`. Defaults live in
`services/api/src/rbac/definitions.ts`. `farm_owner`, `seller`, `buyer` hold **no** global permissions:
their access is ownership-based (`requireOwnerOrPermission`, used now for `/users/:id`, reusable for
farms/animals/listings — the owner passes, anyone else needs the named bypass permission such as `farms.manage`).

### Privilege-escalation rules (role-service)

1. Self-registration yields only `buyer`; request bodies are `strict`, so extra fields (`roles`, `status`) are rejected.
2. Nobody can change their own roles.
3. Assigning/revoking needs `roles.manage` **and** the actor must hold every permission of the target role.
4. `super_admin` and `admin` can only be granted/revoked by a `super_admin`.
5. Changing a role's permissions needs `permissions.manage` and you may only add permissions you hold; `super_admin` is immutable.
6. Suspending/deactivating, and editing someone else's profile: not yourself (status), not someone with permissions
   you lack, not a protected-role holder (`super_admin`, `admin`) unless you are `super_admin`.
7. The last `super_admin` cannot be removed. The removal deletes the link and puts it back if nobody is left, so two
   simultaneous removals can never leave zero (one of them is refused with `LAST_SUPER_ADMIN`).

### MFA for administrators

**Only administrators use a second factor (since 29 Dec 2026).** One function decides, `requiresMfa(userId)` in
`services/api/src/rbac/access.ts`: true for anyone holding a role flagged `requiresMfa` or carrying any permission
(built-in and custom roles), read from the database at every sign-in, never taken from the client. Buyers, sellers,
farm owners and farm staff sign in with the password alone, even if they switched MFA on in the past.

| Account                                   | After the right password (or Google/Facebook, PIN, Face ID, passkey)               |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| Ordinary user, MFA never or previously on | signed in at once                                                                  |
| Administrator, enrolled                   | `mfa_required`, then `/auth/mfa/verify`                                            |
| Administrator, not enrolled               | signed in, admin permissions withheld; the admin pages lead to the setup           |
| Ordinary user promoted to administrator   | every session and quick unlock ends **before** the role is granted; signs in again |
| Administrator demoted to ordinary user    | sessions end; the next sign-in asks for no code                                    |

- The password is always checked first: a wrong one gives the same `INVALID_CREDENTIALS` for everybody, so nobody can
  find out which accounts are administrators. A `code` sent to `/auth/login` is accepted and ignored.
- `POST /auth/mfa/setup` and `/enable` answer `403 MFA_ADMIN_ONLY` to ordinary users: a secret planted with a stolen
  session would otherwise become live if the account were promoted later.
- Secrets and recovery codes of ordinary users who had enrolled stay stored (no migration) and apply again if the
  person becomes an administrator. If they lost both the app and the codes they cannot sign in then, and there is no
  reset tool yet.
- **Why:** the code step kept ordinary users out of their accounts. **Accepted risk:** an ordinary account is protected
  mainly by its password. Withdrawals and payout-account changes ask for that same password, so someone who has it can
  do both. What is left: rate limits, the account lock, the new-device notification and the audit log.

Admin roles (`super_admin, admin, registration_admin, finance_admin, moderator, support`) have `requiresMfa`.
Their permissions are **withheld** until the session is MFA-verified (TOTP, RFC 6238, replay-protected, plus
10 single-use recovery codes). Without MFA the API answers `403 MFA_REQUIRED` and `/auth/me` reports
`mfaRequired: true`. Holders of an admin role cannot disable MFA.

## Social sign-in (Google / Facebook)

Server-side OAuth 2.0 authorization-code flow with PKCE, under `/api/v1/auth/oauth`. Provider secrets stay on the API.

1. **Start** — `GET /:provider/start?returnTo=…&challenge=…`. The client first makes a random `verifier` and sends only
   `challenge = base64url(SHA-256(verifier))`. `returnTo` must equal one of `OAUTH_RETURN_URLS` exactly (no open
   redirect). The API stores a 10-minute flow (state hash, its own PKCE verifier, the client challenge) and redirects to
   the provider.
2. **Callback** — the provider returns to `<API_PUBLIC_URL>/api/v1/auth/oauth/:provider/callback`. The state is claimed
   atomically (single use, provider-bound), the code is exchanged server-to-server, and the browser is sent to
   `returnTo?ticket=…` or `returnTo?error=<code>` (`cancelled`, `provider_error`, `account_exists`,
   `account_suspended`, `account_deactivated`).
3. **Exchange** — `POST /exchange {ticket, verifier}` returns the same body as `POST /auth/login`. The ticket is
   single-use, lives 2 minutes and only works with the verifier behind the challenge from step 1, so a ticket seen in a
   URL, a browser history or another app's deep-link handler is useless elsewhere. Administrators with MFA still get
   `mfa_required`.

**Which account signs in**

| Situation                                                                                       | Result                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Provider account already linked                                                                 | that FARM+ account                                                                                                                                                                               |
| Google says the email is verified, and a FARM+ account with that email has **also** verified it | linked automatically (`auth.oauth_linked`)                                                                                                                                                       |
| Same email but the FARM+ account never verified it, or Facebook, or Google did not verify it    | refused: `account_exists` (sign in with the password) — prevents taking over, or handing over, a pre-registered address                                                                          |
| No matching account                                                                             | new active account with the buyer role (`auth.oauth_register`); a Google-verified email is bound and marked verified; a Facebook email is **not** bound (Facebook does not say it was confirmed) |

Social-only accounts have an unusable random password; with an email or phone they can set one through "forgot
password". Suspended/deactivated accounts are refused. Facebook Graph calls are signed with `appsecret_proof`.
`OAUTH_MOCK=true` (refused in production) replaces both providers with a stand-in for development and tests.

Setup: create a Google OAuth client ("Web application") and a Facebook Login app, register the two callback URLs, then
set the variables listed in `.env.example` / [environments](../ops/environments.md).

## Abuse protection

Rate limits: password sign-in 10 per 15 min **per client address + account** (so one person's mistakes on a shared
network do not lock others out) plus 100 per 15 min per address (one client cannot try account after account);
Google/Facebook sign-in has its own budget, 60 requests (20 sign-ins) per 15 min per address, never spent by password
attempts; MFA 10 per 15 min, register/reset/verify 10 per hour, refresh and tab hand-off 60 per 15 min per address;
account lock for 15 min after 10 failed attempts, constant-ish login timing for unknown accounts, generic
`INVALID_CREDENTIALS`, `forgot`/`resend` always 202, `Cache-Control: no-store` on auth routes.

## New tabs (tab hand-off)

The web keeps the refresh token in each tab's `sessionStorage`, so a link opened in a new tab used to land on the
sign-in page. A new tab without a session now asks the other FARM+ tabs of the same browser on a same-origin
`BroadcastChannel` (`apps/web/src/auth/tabHandoff.ts`): one signed-in tab offers, the new tab takes that offer, and
the signed-in tab calls `POST /auth/session/handoff`, which creates a **separate session** for the same person with the
same second-factor state (refresh tokens are single-use, so a tab never passes on its own). The new session is listed
and revocable under `/auth/sessions` and audited (`auth.session_handoff`). Signing out a handed-off tab ends only its
session. The new session records the signed-in session it came from (`parentSessionId`, always the root: a hand-off of
a hand-off belongs to the same root) and inherits that session's absolute end, so a hand-off can never outlive it.
Signing out of the root session, or revoking it under `/auth/sessions`, also ends its hand-offs (`parent_<reason>`).
At most 5 hand-offs per session are active; a new one ends the least recently used beyond that (`handoff_limit`).
No token is written to `localStorage` or cookies; a `farmplus.signedInTab` hint (no secret) only lets a guest's first
page skip waiting (400 ms) for an answer that will not come. Anything that could read `sessionStorage` (same-origin
script) could already use the session, so the channel adds no new exposure.

Signing out in one tab signs out every FARM+ tab of the browser: the tab announces it on a separate channel
(`farmplus.auth.signout`) and each other signed-in tab ends its own session with the API.

## Device quick unlock (mobile app: PIN or Face ID / fingerprint)

A 6-digit PIN, or the phone's own Face ID / Touch ID / Android BiometricPrompt, unlocks **a phone that was set up after a
normal sign-in**. It replaces the password on that phone only; it is not a new credential for the account.

- **Set up** (`POST /auth/devices`, signed in): needs a real sign-in (password, Google, …, or device + TOTP) at most
  5 minutes old, or the password in the body. A tab hand-off or another quick unlock does not count (`sessions.via`).
  The app sends two random 32-byte keys: `pinSecret` (sent with the PIN) and, if the user turns it on,
  `biometricSecret` (kept by the phone behind its biometric check, `requireAuthentication`). The server stores
  SHA-256 of both keys and an scrypt hash of the PIN in `user_devices`; nothing readable. At most 5 active devices.
  Easy PINs (repeats, runs, repeated pairs/triples) are refused (`isWeakPin` in `@farmplus/validation`).
- **Unlock** (`POST /auth/device-login`, public): `{ method: 'pin', deviceId, secret, pin }` or
  `{ method: 'biometric', deviceId, secret }`. A wrong or unknown device key answers `INVALID_CREDENTIALS` (same
  timing as a PIN check) and is **not** counted against the PIN. Wrong PINs are counted on the server: `INVALID_PIN`
  with `remainingAttempts`; 5 in a row lock the device for 15 minutes (`DEVICE_LOCKED`, 429); 10 since the last
  success switch quick unlock off on that device. Own rate limits per address and per device, never shared with
  `/login`. The answer is the same `LoginResponse` as `/login`: an administrator with MFA gets `mfa_required`, and the
  session starts with `mfaVerified=false`, so admin permissions stay withheld until TOTP.
- **Manage** (signed in, own devices only, others are 404): `GET /auth/devices`, `PATCH /auth/devices/:id` (rename;
  a new PIN or turning Face ID on needs `currentPin` or `password`; a wrong `currentPin` counts as a wrong PIN),
  `DELETE /auth/devices/:id` (also ends the other sessions running on that phone, `sessions.deviceId`; the one asking stays).
- **App lock** (`POST /auth/devices/:id/verify`, signed in, own device): the app locks itself after time in the
  background and asks for the PIN again. This checks the device key and PIN with the same wrong-PIN counting and locks
  as signing in, but starts no session. Face ID / fingerprint for the lock is checked on the phone alone (reading the
  biometric key), so it also works offline.
- **Ends with the sessions:** everything that calls `revokeAllSessions` (password change/reset, sign out everywhere,
  suspension, MFA switched off, admin role changes) also revokes every device.
- **Audit:** `auth.device_registered`, `auth.device_login` (method, success), `auth.device_locked`,
  `auth.device_revoked`, `auth.device_updated`. Never the PIN, keys or hashes.
- Quick unlock gives no extra rights: actions that ask for the password (change password, switch MFA off) still ask
  for it, and so do withdrawals and payout-account changes (see "Password step-up for money").

Threat model:

| Threat                                   | Mitigation                                                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Guessing the PIN                         | Needs the device key first; counted server-side (lock after 5, off after 10); own rate limits                                 |
| PIN seen over a shoulder, no phone       | Useless without the device key (Keychain/Keystore, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, not in backups)                          |
| PIN key extracted from the phone         | Still needs the PIN; it cannot be used for a "biometric" unlock, which needs the separate biometric key                       |
| Database leak                            | Only SHA-256 of 256-bit random keys and scrypt of the PIN; no biometric data exists on the server (PDPA)                      |
| Stolen access token used to add a device | Needs a real sign-in within 5 minutes or the password; hand-off and quick-unlock sessions do not qualify                      |
| Lost phone                               | Remove it under Security (ends its sessions too), or sign out everywhere / change the password                                |
| Skipping MFA                             | Device unlock replaces the password only: `mfa_required` for administrators as for `/login`, admin rights withheld until TOTP |

A key pair in the Secure Enclave / Android Keystore (challenge–response, nothing secret ever sent) would be stronger,
but needs a native module Expo Go does not have; it can replace the device keys later without changing the PIN rules.

## Passkeys (web)

Sign in on the web with a passkey (WebAuthn): Face ID, Touch ID, Windows Hello, a phone or a password manager keeps
the private key and unlocks it; the server keeps only the public key (`webauthn_credentials`). Library:
`@simplewebauthn/server` and `@simplewebauthn/browser` (v13).

- **Add** (account settings, signed in): `POST /auth/passkeys/register/options` needs a recent real sign-in (password,
  Google/Facebook, MFA or a passkey, at most 5 minutes old: `isRecentSignIn`) or `{ password }`; then
  `POST /auth/passkeys` with the browser's answer. Discoverable credentials (`residentKey: required`) and user
  verification required; attestation `none`; at most 10 per account; the user's other passkeys are excluded.
- **Sign in** (public, own rate limit): `POST /auth/passkeys/login/options` (no account named: the browser offers its
  passkeys) then `POST /auth/passkeys/login`. The answer must be signed by a registered passkey over that challenge,
  with user verification, from an allowed origin, with a counter that never goes backwards, and the user handle must
  be the passkey's account. The result is the same `LoginResponse` as `/login`: **MFA still applies to administrators** (one
  with MFA gets `mfa_required`; admin rights stay withheld until TOTP). The session starts with `via: 'passkey'`.
- **Challenges**: random, stored server-side (`webauthn_challenges`, TTL 5 minutes), taken once
  (`findOneAndDelete`), bound to their purpose and, for adding, to the signed-in user.
- **Origins / RP ID**: `WEBAUTHN_ORIGINS` (default `CORS_ORIGINS`) and `WEBAUTHN_RP_ID` (default: the first origin's
  host), validated at startup. With no origin configured, development and tests accept `http://localhost[:port]`
  only; anything else gets 403 `PASSKEYS_NOT_AVAILABLE`. No CSP change is needed (WebAuthn is not a fetch), and the
  `Permissions-Policy` header leaves `publickey-credentials-*` at their default (this origin).
- **Manage**: `GET /auth/passkeys`, `DELETE /auth/passkeys/:id` (own only, others 404). An ordinary password change keeps
  passkeys (independent credentials); a password **reset** (account recovery) removes them all, so a passkey added by
  someone who had the account does not survive it. Suspension blocks them like every sign-in.
- **Audit**: `auth.passkey_added`, `auth.passkey_login` (success / failure), `auth.passkey_removed`. Never keys.

## Audit

`audit_logs` records registration, login/failed login/lock, logout, password reset/change, MFA enable/disable,
refresh-token reuse, tab hand-off, role assign/revoke, role-permission changes (with diff), status changes (with reason),
admin profile edits and super-admin bootstrap.

## Password step-up for money

Changing the payout account (`PUT /wallet/payout-account`) and requesting a withdrawal (`POST /wallet/withdrawals`)
need the **current password** in the request body (`currentPassword`), checked like `/auth/password/change`
(`services/step-up.service.ts`). Without it the API answers `403 RECENT_SIGN_IN_REQUIRED`; a wrong password is
`403 INVALID_CREDENTIALS` and is audited (`auth.step_up_failed`). 403, not 401, so clients do not treat it as an expired
token and refresh/retry. The password is dropped before anything is stored. Accounts created through Google/Facebook
have no password of their own and set one with "forgot password" first. The web wallet page asks for it on both forms
and clears it after every attempt.

## Bootstrapping the first super admin

There is deliberately no API for it. With the API env configured:
`BOOTSTRAP_ADMIN_PASSWORD='<12+ chars>' pnpm --filter @farmplus/api admin:create -- --email you@example.com --name "Your Name"`
Then sign in and enrol TOTP; admin permissions only become active after that.

## Known limitations / follow-ups

- Email/SMS delivery is an interface (`Notifier`); dev logs to console, production default drops messages
  until a provider is wired. Verification-required mode (`AUTH_REQUIRE_VERIFICATION`) is only usable once delivery exists.
  **As of 24 Nov 2026 staging runs with it on and no provider**: e-mail/phone sign-ups cannot complete there (Google works).
- Rate-limit counters are stored in MongoDB (`rate_limits`, hashed keys, TTL-expired) and shared by every API instance;
  if the database cannot be reached a request is let through rather than refused.
- Refresh tokens are returned in the JSON body for both clients. For Web, an `httpOnly` cookie is stronger — revisit with the Web auth UI.
- Audit writes are not transactional with the change they describe (standalone MongoDB in tests; use a replica set + transactions for strict atomicity).
- `register` returns 409 for an existing email/phone (account enumeration is mitigated only by rate limiting).
- Concurrent refresh: a refresh token rotated less than 10 s ago may be exchanged once more (two tabs or a retried
  request refreshing at the same moment, audited as `auth.refresh_concurrent`); any other re-use still revokes the session.
- Web UI: sign-in (with "send the link again" when the API answers `ACCOUNT_NOT_VERIFIED`), register, check-email,
  verify-phone, `/farms/verify-email?token=`, `/farms/forgot-password` and `/farms/reset-password?token=` (the token is
  removed from the address bar on arrival). A real e-mail provider must build its links to exactly these two paths.
  Mobile has no forgot/reset screens yet.
