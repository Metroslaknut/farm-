# Prompt — ตรวจ code ทั้งระบบ FARM+ (Code Review / Audit)

วันที่: 30 พ.ย. 2026 · repo: farm+ (pnpm monorepo) · ทำตาม CLAUDE.md ทุกข้อ

## 0. กติกา

- **งานนี้เป็นการตรวจอย่างเดียว ห้ามแก้ code** ผลลัพธ์คือรายงาน ถ้าเจอปัญหาร้ายแรง (Critical) ให้เสนอวิธีแก้และรอ approval ก่อน
- ห้ามรันอะไรกับ MongoDB Atlas หรือ staging/production (test ใช้ mongodb-memory-server เท่านั้น) และห้าม load test กับระบบจริง
- ห้ามพิมพ์ค่า secret ใดๆ ในรายงาน (`.env`, token, key) ให้ระบุแค่ไฟล์/บรรทัดและชนิดของปัญหา
- อย่า scan ทั้ง repo แบบไม่จำเป็น ไม่ต้องอ่าน `node_modules`, `dist`, `build`, `coverage`, `.git` หรือไฟล์ที่ generate เช่น `help-index.json`
- ใช้ skill ที่เกี่ยวข้องใน `.claude/skills/`: `/performance-optimization`, `/mongodb-optimization`, `/backend-optimization`, `/frontend-optimization` (อ่าน SKILL.md ก่อน และเลือกใช้เฉพาะที่ตรงหัวข้อ)
- งานใหญ่ให้แบ่ง subagent ตามพื้นที่ (API / Web / Mobile / Packages+CI) แล้วรวมผลเป็นรายงานเดียว ห้ามรายงานซ้ำซ้อน

## 1. เตรียมตัว

1. อ่าน `README.md` (Parts, ส่วนที่ stub/ยังไม่ทดสอบ), `docs/architecture/overview.md`, `auth.md`, `farms.md`, `records.md`, `marketplace.md`, `orders.md`, `finance.md`, `community.md`, `video.md`, `mobile.md`, `docs/ops/migrations.md`, `docs/ops/environments.md`
2. อ่านรายงาน QA ก่อนหน้าใน `docs/qa/` เพื่อไม่รายงานซ้ำ และยืนยันว่าข้อที่บอกว่าแก้แล้วแก้จริง
3. รัน baseline แล้วบันทึกผลจริง (ห้ามอ้างว่าผ่านถ้าไม่ได้รัน): `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, `pnpm build`, `pnpm qa:audit`, `pnpm --filter @farmplus/api env:check` (ถ้าไม่มี `.env` ให้ข้าม)

## 2. หัวข้อที่ต้องตรวจ

### 2.1 ความปลอดภัย (สำคัญที่สุด)

- **Authorization / BOLA:** ทุก handler ใต้ `/farms/:farmId/...` ผ่าน `modules/farms/farm-access.ts` ก่อนเข้าถึงข้อมูล; ทุก resource ที่มี owner (post, comment, listing, offer, order, wallet, media, live, chat) ตรวจความเป็นเจ้าของฝั่ง server; query ต้องมี scope (เช่น `farmId`/`userId`) ไม่ใช่ค้นด้วย `_id` อย่างเดียว
- **Admin RBAC:** route แอดมินทุกตัวมี permission จาก `src/rbac/definitions.ts`; บังคับ MFA สำหรับแอดมิน; ตรวจ `authz-allowlists.ts` ว่าเหตุผลของ route ที่เปิดกว้างยังถูกต้อง
- **Auth:** JWT (อายุ, algorithm, secret จาก env), refresh token rotation + reuse detection, logout/revoke, OAuth (PKCE, state ใช้ครั้งเดียว, `returnTo` ต้องตรง allowlist, ticket 2 นาที), rate limit ของ login/OAuth/OTP/reset password (ข้อค้าง #13: OAuth ใช้ limiter ร่วมกับ login)
- **Input validation:** ทุก body/query/params ผ่าน Zod; ไม่มี mass assignment (ห้าม spread `req.body` ลง model); NoSQL injection (`$where`, operator ใน query จาก user); regex จาก user ต้อง escape หรือจำกัดความยาว (ReDoS); URL จาก user ต้องเป็น https เท่านั้น (SSRF)
- **ไฟล์/สื่อ:** ตรวจชนิดและขนาดฝั่ง server, upload URL ใช้ครั้งเดียว, ไม่ส่ง asset id/token ของ provider ให้ client, webhook ตรวจ signature + กัน replay
- **เงิน:** wallet/commission/orders เป็นจำนวนเต็ม satang, ใช้ transaction หรือ atomic update, idempotency key, กัน race condition (จ่ายซ้ำ/ถอนซ้ำ)
- **ข้อมูลส่วนบุคคล (PDPA):** ไม่ log เบอร์โทร/อีเมล/token, response ไม่ส่ง field ที่ไม่ควรเห็น (passwordHash, mfaSecret, refresh token, เอกสารยืนยันตัวตน), audit log ไม่มีข้อมูลลับ
- **Web:** CSP (`apps/web/scripts/render-headers.mjs`), ห้ามใช้ `dangerouslySetInnerHTML` โดยไม่ sanitize, เก็บ token ให้ปลอดภัย (refresh ใน sessionStorage, access ใน memory), ป้องกัน open redirect
- **Mobile:** token เก็บใน SecureStore, production บังคับ https, deep link (`farmplus://`) ตรวจ input
- **Secrets & dependencies:** มี secret ถูก commit ไหม (`.env*`, key ใน code/test), dependency ที่มีช่องโหว่ (`pnpm audit`), license

### 2.2 Backend / API

- ทำตาม module pattern (`routes → controller → service`), error ใช้ helper ใน `src/lib/errors.ts` และมี `code` คงที่, ไม่ปล่อย stack trace ให้ client
- async error ทุกตัวถูกจับ (ไม่มี unhandled promise), timeout ของการเรียก provider ภายนอก (payment, video, AI, shipping)
- `AppContext` ใช้ provider ผ่าน interface; มี mock สำหรับ dev/test
- Realtime/chat: auth ของ socket, ห้องตามสิทธิ์, cleanup เมื่อ disconnect
- Rate limit เก็บใน memory (single instance) — ระบุความเสี่ยงถ้า scale

### 2.3 Database (MongoDB / Mongoose)

- ทุก model อยู่ใน `src/db/registry.ts`; index ที่ประกาศตรงกับ query ที่ใช้จริง (`db indexes`); ไม่มี index ซ้ำ/ไม่ได้ใช้
- N+1 query, `find` ที่ไม่มี limit/pagination, cursor pagination ถูกต้อง, `lean()` เมื่ออ่านอย่างเดียว, projection
- Migration ใน `src/db/migrations/index.ts` เป็น forward-only, idempotent, expand→migrate→contract และไม่แก้ migration ที่ apply แล้ว
- Denormalized counters (reactions, comments, views) มีโอกาสคลาดเคลื่อน — มี reconciliation ไหม
- Soft delete/status ใช้สม่ำเสมอ (`deleted`/`hidden`/`removed`) และทุก query ที่ผู้ใช้เห็นกรองสถานะเหล่านี้ออก

### 2.4 Web (React 19 + Vite)

- State ข้ามหน้า: component ที่ใช้ซ้ำใน route ต่างกันต้องมี `key` หรือ reset (บทเรียนจาก bug จอว่างตอนสลับหน้าบันทึกฟาร์ม), มี ErrorBoundary ทุก area
- Hook: dependency ของ `useEffect`/`useAsync` ครบ, ยกเลิก request เมื่อ unmount (AbortController), memory leak (listener, interval, IntersectionObserver, MediaStream ของไลฟ์ต้อง stop track)
- Loading / empty / error state ครบทุกหน้า
- i18n: ไม่มี hard-code ข้อความ, TH/EN key ตรงกัน, enum/ค่าดิบถูก map เป็นภาษาไทย, วันที่/เงินใช้ formatter ของ `@farmplus/i18n`
- A11y: label, focus ใน dialog, keyboard, contrast, touch target ≥ 44px ที่ < 768px
- Bundle: route-level lazy loading, chunk แปลกๆ (ข้อค้าง #20: formatter อยู่ใน chunk `PasswordInput`), dependency หนักที่ไม่จำเป็น
- Responsive: ตาราง/ฟอร์มที่ล้นจอ (ตะกร้า `/shop/cart`)

### 2.5 Mobile (Expo)

- ตรวจว่าการเลือก API URL (`src/config/api-url.ts`) กับ OAuth (`src/auth/oauth.ts`, `OAUTH_RETURN_URLS`, `API_PUBLIC_URL`) ทำงานได้บน iOS simulator, Android emulator และเครื่องจริง (ปัญหาที่พบ: Google sign-in บน iOS simulator เปิด `http://192.168.1.137:4000` แล้วต่อไม่ได้)
- Permission (กล้อง, คลังรูป, ไมค์) มีข้อความไทยและรองรับกรณีปฏิเสธ, ใช้ safe area, offline (NetInfo), deep link
- Feature parity กับเว็บ: ระบุฟีเจอร์ที่ยังไม่มี (ลืมรหัสผ่าน, บันทึกฟาร์ม, ร้านค้า ฯลฯ) และการ์ด "การเชื่อมต่อ" ในหน้าแรก

### 2.6 Shared packages

- `validation`: schema ตรงกับ model/API, ข้อความ error แปลไทยได้
- `api-client`: ทุก response ผ่าน schema, จัดการ 401/refresh เพียงที่เดียว, ไม่ retry request ที่ไม่ idempotent
- `config`: ค่าที่ client อ่านได้ไม่มี secret; `server.ts` validate env ครบ
- `shared-types`/`shared-utils`: dead code, type ที่ซ้ำกัน

### 2.7 Test, CI และคุณภาพ code

- Coverage ของ path สำคัญ (auth, farm access, เงิน, orders, moderation), test ที่ผ่านบ้างไม่ผ่านบ้าง (เช่น `inbox-ui` ใน PR #32), test ที่ข้ามไว้ (3 skips)
- QA gates ใน `services/api/test/qa/` ยังครอบคลุม route ใหม่ (community video/live, assistant, admin farms/reports)
- CI: `.github/workflows/ci.yml` และ `release.yml` (สิทธิ์ของ token, secret, `DB_RELEASE_FROM_CI`, คำเตือนเรื่อง Node 20 actions, git exit 128 ที่เกิดในทุก run)
- Code smell: ฟังก์ชันยาวเกิน, ซ้ำซ้อน, `any`, `@ts-ignore`, `eslint-disable`, TODO/FIXME, console.log ที่หลุด, dead code และ export ที่ไม่ได้ใช้
- เอกสาร `docs/architecture/*` ตรงกับ code จริงไหม

## 3. รูปแบบรายงาน

บันทึกเป็น `docs/qa/code-review-2026-11-30.md` (ภาษาไทย ส่วนชื่อไฟล์/ฟังก์ชันคงเป็นภาษาอังกฤษ):

1. **สรุปผู้บริหาร:** ภาพรวมคุณภาพ, จำนวนปัญหาตามระดับ, 5 เรื่องที่ต้องแก้ก่อน
2. **ผล baseline:** แต่ละคำสั่งผ่าน/ไม่ผ่าน พร้อมตัวเลขจริง
3. **ตารางปัญหา:** `# | ระดับ (Critical/High/Medium/Low/Info) | หมวด | ไฟล์:บรรทัด | ปัญหา | ผลกระทบ/วิธีทำให้เกิด | วิธีแก้ที่แนะนำ | ประมาณงาน (S/M/L)`
   - Critical = ข้อมูลรั่ว ข้ามสิทธิ์ เงินผิด หรือข้อมูลเสียหาย
   - ทุกข้อต้องมีหลักฐานจาก code (อ้างบรรทัด) ห้ามเดา ถ้าไม่แน่ใจให้ระบุว่า "ต้องยืนยัน"
4. **สิ่งที่ทำได้ดี:** สั้นๆ เพื่อรักษาแนวทางเดิม
5. **ข้อค้างจาก QA เดิม:** สถานะ (แก้แล้ว / ยังไม่แก้ / แก้บางส่วน)
6. **แผนแก้:** จัดกลุ่มเป็น PR ขนาดเล็ก เรียงตามความเสี่ยง โดยแต่ละ PR ระบุไฟล์ที่แตะและ test ที่ต้องเพิ่ม
7. **ข้อจำกัดของการตรวจ:** สิ่งที่ไม่ได้ตรวจและเหตุผล

ท้ายสุดให้รายงานตาม CLAUDE.md ข้อ 8 (สรุป, ไฟล์ที่สร้าง, test ที่รัน, ปัญหาที่เหลือ)
