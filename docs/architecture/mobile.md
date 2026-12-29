# Mobile app (Part 06) — `apps/mobile`

Expo SDK 57 · React Native 0.86 · Expo Router (file-based) · TypeScript. iOS + Android (Expo web is only a dev aid).

## Structure

```
app/                     Expo Router routes (spec layout)
  _layout.tsx            providers, splash gate, root Stack
  (auth)/                sign-in, register (modal group)
  (tabs)/                Home · Market · Community · My Farm · Profile
  farm/ animal/ videos/ live/ marketplace/ product/ wallet/ chat/ notifications/   detail + feature stubs
  +native-intent.tsx     deep-link allow-list;  +not-found.tsx
src/
  theme/                 palette.ts (only hex values) → theme.ts (semantic roles) → useTheme()
  config/                api-url.ts (pure resolver) · env.ts (EXPO_PUBLIC_* only)
  api/                   client.ts (authenticated, shared) · public.ts · errors.ts
  auth/                  token-storage · session-manager · AuthProvider · RequireAuth
  network/               NetworkProvider (NetInfo) · hooks/useAsync (loading/error/offline)
  components/ui/         Text Button TextField Card StatusBadge Screen StateView OfflineBanner PlaceholderScreen
  lib/                   deep-links.ts · permissions.ts
```

Community/video/live feature screens remain native Expo routes. As on the web (2026-12-01): the **Home** tab is the
web home page (areas, offers, latest animals, a community card, why FARM+; shop and selling open on the website via
`EXPO_PUBLIC_WEB_BASE_URL` and are hidden without it), and the **Community** tab, in the middle, is the Facebook-like
feed: its own bar (title · search · messages), sections Feed / Videos (`/videos`, formerly a tab) / Live, "What's
happening on your farm?" with Photo · Video · Go live, who is live now, cards edge to edge, pull to refresh, skeleton
and empty states. Guests read the public feed. Photo posts use the existing community photo endpoint; video upload keeps
the existing direct-upload flow and native playback uses `expo-video`. Live hosting opens the configured web
`/live/host` route because Expo Go cannot load a native broadcaster (WebRTC needs a development build).

## Theme (white + red)

All colours live in `src/theme/palette.ts`; components only use semantic roles from `theme.ts` (`primary`, `surface`, `success`, …).
Re-branding = edit the palette. Tests enforce: white background, red brand, neutral-gray secondary surfaces, WCAG AA contrast for every
text pair (3:1 for control outlines), and **no hex colours anywhere else**. `error` is a separate role from brand red and every status
shows icon + text, not colour alone. App is light-only (`userInterfaceStyle: light`).

## API client

One shared `@farmplus/api-client` instance (`src/api/client.ts`): base URL from `config/env.ts`, access token attached from memory, one automatic
refresh + retry on 401. URL resolution (`api-url.ts`): explicit `EXPO_PUBLIC_API_BASE_URL` wins (Android emulator only: `localhost`→`10.0.2.2`);
in dev with no value the Android emulator uses `10.0.2.2`, a real device the LAN address of the machine serving the bundle (never an
`*.exp.direct` tunnel host), and the iOS simulator — which JavaScript cannot tell from an iPhone without `expo-device` — the LAN
address too (set `EXPO_PUBLIC_API_BASE_URL=http://localhost:4000` to pin it; see `docs/ops/environments.md`); production **requires** an `https://` URL and never falls
back to localhost — otherwise the app shows a configuration-error screen instead of failing mysteriously. Only `EXPO_PUBLIC_*` variables exist
in the bundle (anyone with the app can read them): a test fails if mobile code references server secrets.
Expo reads env files from `apps/mobile/` (not the repo-root `.env`).

## Authentication storage

- Access token: **memory only**. Refresh token: **iOS Keychain / Android Keystore** via `expo-secure-store`
  (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`: not backed up, not migrated, unreadable while locked). Never AsyncStorage/localStorage (test-enforced).
- No secure store (Expo web) → memory-only fallback: the user signs in again next launch; nothing readable at rest.
- Refresh is single-flight (tokens are single-use). Only a definitive server rejection (4xx) ends the session; being offline or a 5xx keeps the
  stored token. Sign-out revokes the session server-side first, then wipes the device.
- Splash stays up until the saved session has been checked (no signed-out flash).

## Quick unlock with a PIN

Design, API and threat model: [auth.md, "Device quick unlock"](auth.md). On the phone (`src/auth/quick-unlock.ts`, Expo
bindings in `quick-unlock-native.ts`):

- After a sign-in (password, Google/Facebook, or with MFA), the user is offered once per account on this phone to
  set a 6-digit PIN (`/pin-setup?offer=1`, "Not now" possible). Profile → "Sign in with a PIN" sets it up or turns it
  off later. The PIN is typed twice and easy PINs are refused (`checkNewPin`, the API checks again).
- Stored on the phone: the device id and a random 32-byte device key, in the Keychain / Keystore with
  `WHEN_UNLOCKED_THIS_DEVICE_ONLY` (keys `farmplus.device`, `farmplus.device.pin_key`). **Never the PIN.**
- When a PIN is set up, the sign-in screen opens the PIN screen (`/unlock`) instead, with "Use password instead" and
  "Forgot PIN?" (forgets the device key here, back to the password). An administrator with MFA continues with the
  authenticator code after the PIN.
- The PIN screen shows how many tries are left, or until when the device is locked. When the API no longer accepts the
  device (removed, password changed, signed out everywhere, too many wrong PINs) the key is forgotten here and the
  user signs in with the password.
- Turning it off removes the device on the server (best effort) and forgets the key; the current session stays.
- **Face ID / Touch ID / fingerprint** (`expo-local-authentication` for what the phone supports; the key itself is
  read through `expo-secure-store` with `requireAuthentication`, so the OS enforces the check): offered while setting
  the PIN when the phone supports it and has it set up, or later under Security (needs the current PIN). The PIN
  screen asks for it straight away; cancelling or a failure leaves the PIN pad. Labels follow the phone ("Face ID",
  "Touch ID", "fingerprint", …). If faces/fingers change and the phone no longer releases the key, the PIN is used.
- **App lock** (`src/auth/AppLock.tsx`): with a PIN set up, the app asks again for the PIN or face when it comes back
  after the chosen time in the background (default 5 minutes; immediately / 1 / 5 / 15 minutes / never) and when it
  starts with a saved session. Only `background` counts (the Face ID prompt makes the app `inactive`). The session
  stays; "Sign out and use the password" is always offered.
- **Profile → Security** (`app/security.tsx`): PIN on/off and change, Face ID on/off, the app-lock time, the devices
  with quick unlock (this one marked, remove others) and "Sign out everywhere".
- Face ID cannot be fully tested in Expo Go: use a development build (`npx expo run:ios`) and the simulator's
  Features → Face ID → Enrolled / Matching Face / Non-matching Face; Android emulator: Extended controls →
  Fingerprint.

## Loading / offline / error

`useAsync` aborts stale requests and refetches on reconnect; `StateView` (loading · empty · error + retry); `OfflineBanner` appears app-wide
via NetInfo; `toViewError` maps "no response" → "Can't connect", 401 → session expired, 5xx → server trouble, otherwise a safe generic message.

## Deep links

Scheme `farmplus://`. Routes: `farm/:id animal/:id videos/:id live/:id marketplace/:id product/:id chat[/:id] wallet notifications` + tabs.
Every incoming URL passes `+native-intent.tsx` → `toRoute()` allow-list (ids `[A-Za-z0-9_-]{1,64}`); anything else (other paths, traversal,
other schemes, `http://`) opens Home. `https://` links are accepted only from `FARMPLUS_LINK_HOST` (exposed to the app as
`extra.linkHost`), and the Expo Go form `exp://host/--/path` only in development (`__DEV__`). Post-login return targets go through
`safeRedirect()` (internal paths only — open-redirect safe). Screens needing an account use `RequireAuth` (sign-in prompt that returns the user).
HTTPS universal/app links: set `FARMPLUS_LINK_HOST` at build time (adds `associatedDomains` / Android `intentFilters`) and host
`/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` on that domain (not done here).

## Permissions

`app.json` declares only the photo-library purpose string (Thai + English, through the `expo-image-picker` plugin) and blocks the
legacy storage permissions. Camera and microphone are not declared: native live hosting is deferred, `expo-camera` is not installed, and
the picker plugin's `cameraPermission: false` / `microphonePermission: false` remove Android `CAMERA` / `RECORD_AUDIO` from every
library's manifest. Photos and videos are chosen with the system picker, which needs no runtime permission, so none is requested;
picker failures show a message. `src/lib/permissions.ts` keeps `openAppSettings()` for a future feature that needs a permission
(results map to `granted | denied | blocked`). The combined Thai + English purpose string stays in one value: per-language strings
would need `expo.locales` files.

## Native live hosting proposal

The candidate is `react-native-webrtc` with the Expo community config plugin and a WHIP signaling adapter. It requires an Expo development build; it cannot run in Expo Go. Do not add it until a version pair is verified for this repo's Expo SDK 57 / React Native 0.86. It adds native WebRTC binaries (bundle growth varies by platform/build configuration), camera and microphone usage strings, Android `CAMERA` and `RECORD_AUDIO` permissions, and a rebuild whenever native dependencies change. Camera and microphone purpose strings must be added back with it (they were removed while unused). RTMP would need a separate native encoder and should be evaluated only if WHIP is unavailable; no RTMP library is selected. Until then, live starts in the system browser. See [Expo's custom native code guide](https://docs.expo.dev/workflow/customizing/) and [react-native-webrtc](https://github.com/react-native-webrtc/react-native-webrtc).

## Verified / not verified

Verified: unit tests (117), typecheck, lint, Metro bundles for iOS + Android + web; **run on an iPhone 17 Pro simulator** (Expo Go) — Home, API
connection via LAN auto-detection, deep links (`videos/9` opens the video route, `farm/42` asks to sign in, `admin/users` falls back to Home);
interactive Expo-web run through tabs, register/sign-in/out, redirect safety, offline banner, API-down error + retry.
**Not verified:** any Android device/emulator (none available), physical devices, camera/mic/photo prompts, Keychain/Keystore behaviour
on a device (only the storage logic is unit-tested), HTTPS universal links, release (EAS) builds, screen readers.

## Known limitations

- iOS Keychain items survive app uninstall; a stale refresh token may remain until it expires/rotates (a first-run cleanup is a follow-up).
- Icon/splash images are Expo placeholders; no push notifications, no EAS config.
- No component-level (React Native renderer) tests; UI behaviour was verified on the simulator/web runs above.
