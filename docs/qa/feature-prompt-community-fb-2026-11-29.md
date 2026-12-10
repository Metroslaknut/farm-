# Feature prompt — ชุมชนแบบ Facebook (อัปวิดีโอ + ไลฟ์) และหน้า Home มือถือแบบ Facebook

วันที่: 29 พ.ย. 2026 · ใช้กับ repo farm+ (pnpm monorepo) · ทำตาม CLAUDE.md ทุกข้อ

## 0. ก่อนเริ่ม (บังคับ)

1. อ่าน `docs/architecture/community.md`, `docs/architecture/video.md`, `docs/architecture/mobile.md`, `docs/architecture/design-system.md` และ README ส่วน Part 10
2. อ่านโค้ดที่เกี่ยวข้อง:
   - เว็บ: `apps/web/src/pages/community/*` (FeedPage, PostComposer, PostCard, MediaViewer), `pages/videos/*` (UploadPage, `uploadFile.ts`, Player), `pages/live/*` (LiveHostPage, LiveViewerPage), หน้า Home (`<Route path="/" element={<App />}>` ใน `main.tsx`)
   - API: `services/api/src/modules/community/*` (`posts.service.ts`: `checkMedia` รับเฉพาะลิงก์ https), `modules/media/*` (VideoProvider, direct upload, live input, webhooks, cleanup)
   - แอป: `apps/mobile/app/(tabs)/*`, `app/community/*`, `app/videos/upload.tsx`, `app/live/*`
3. **เสนอแผนและรอ approval ก่อนลงมือ** เพราะงานนี้เปลี่ยน architecture (schema ของ post, การไลฟ์จาก browser, layout ของ Home บนมือถือ) แผนต้องมี: ไฟล์ที่จะแตะ, schema/migration, route ใหม่, permission, ความเสี่ยง, และ mockup หน้าจอแบบข้อความหรือรูป
4. สิ่งที่มีอยู่แล้วและต้องใช้ซ้ำ ห้ามเขียนใหม่:
   - การอัปโหลดวิดีโอตรงไป provider (one-time URL, XHR progress, สถานะ `pending_upload → processing → ready|failed`)
   - Live session (`POST /live`, สิทธิ์ host = `farm_owner`/`seller`, webhooks, `/live/:id/playback`)
   - Reactions/comments/follows/reports/moderation ของชุมชน, `components/ui/Modal.tsx`, i18n `useT()`

## 1. เมนูชุมชนแบบ Facebook: โพสต์วิดีโอและไลฟ์ได้

### 1.1 UX (เว็บ: desktop + mobile)

- **กล่องสร้างโพสต์ด้านบน feed:** รูปโปรไฟล์ + ช่อง "คุณกำลังคิดอะไรอยู่?" แตะแล้วเปิด **popup สร้างโพสต์** (Modal; บนมือถือเป็นแบบเต็มจอ) ใต้ช่องมีปุ่มลัด 3 ปุ่ม: **รูปภาพ**, **วิดีโอ**, **ไลฟ์สด**
- **Popup สร้างโพสต์:** ข้อความ (≤ 2000), แนบรูปได้สูงสุด 4 รูป **หรือ**วิดีโอ 1 ไฟล์ (เลือกไฟล์หรือลากวาง), preview, แถบความคืบหน้าการอัปโหลด, ยกเลิกการอัปโหลดได้, เลือกผู้มองเห็น (สาธารณะ/ผู้ติดตาม), ปุ่ม "โพสต์"
- **โพสต์วิดีโอใน feed:** เล่นในการ์ด (ปิดเสียงเป็นค่าเริ่มต้น, autoplay เมื่ออยู่ในจอ ≥ 50% และหยุดเมื่อเลื่อนออก, เคารพ `prefers-reduced-motion`/โหมดประหยัดข้อมูล), แตะแล้วเปิด MediaViewer เต็มจอ ระหว่างที่วิดีโอยังประมวลผล ให้ผู้เขียนเห็นป้าย "กำลังประมวลผลวิดีโอ…" ส่วนคนอื่นยังไม่เห็นโพสต์จนกว่าจะ `ready` ถ้า `failed` ให้ผู้เขียนเห็นปุ่ม "ลองใหม่/ลบ"
- **ไลฟ์ในชุมชน:**
  - ปุ่ม "ไลฟ์สด" เปิด popup ตั้งค่าไลฟ์ (ชื่อ, ผู้มองเห็น) → เริ่มไลฟ์
  - เมื่อสถานะเป็น `live` ระบบสร้าง **โพสต์ไลฟ์** ใน feed ให้อัตโนมัติ มีป้ายแดง "กำลังไลฟ์" และเล่นในการ์ดได้ แตะแล้วเข้าหน้าผู้ชมเดิม (`/live/:id`)
  - เมื่อไลฟ์จบ โพสต์เปลี่ยนเป็น "ไลฟ์จบแล้ว" (ตอนนี้ไม่มีการบันทึกวิดีโอ ห้ามแสดงปุ่มเล่นย้อนหลัง)
  - ผู้ไม่มีสิทธิ์ host: ปุ่มไลฟ์แสดงคำอธิบายพร้อมลิงก์ "สมัครเป็นผู้ขาย/ขอสิทธิ์เจ้าของฟาร์ม" ห้ามซ่อนเงียบ
- **แถบ "กำลังไลฟ์" ด้านบน feed** (แบบ stories): รูปวงกลมของคนที่กำลังไลฟ์และเรามองเห็นได้ เลื่อนแนวนอนได้ ถ้าไม่มีใครไลฟ์ให้ซ่อน
- **Action ของการ์ด:** ถูกใจ, แสดงความคิดเห็น, แชร์ (คัดลอกลิงก์/Web Share API) ใช้ของเดิม ห้ามสร้างระบบ reaction ใหม่

### 1.2 Backend

- **Schema post (expand → migrate → contract ตาม `docs/ops/migrations.md`):**
  - เพิ่มชนิด media ใหม่ที่อ้างถึง `media` (วิดีโอที่อัปโหลด) ด้วย `mediaId` (ObjectId) แทนลิงก์ https; ลิงก์ https เดิมต้องยังใช้ได้ (backward compatible)
  - เพิ่มประเภทโพสต์ `kind: 'standard' | 'live'` + `liveSessionId` (ไม่ระบุ = `standard` เพื่อให้ข้อมูลเดิมใช้ได้)
  - ห้ามเปลี่ยนชื่อฟิลด์เดิม และห้ามลบข้อมูล ทุก index ใหม่ประกาศใน model และ registry
- **การตรวจ:**
  - `mediaId` ต้องเป็นของผู้โพสต์ และเป็นวิดีโอสถานะ `processing|ready` เท่านั้น
  - ห้ามใช้ media เดียวกันซ้ำหลายโพสต์ (unique partial index)
  - ขนาดและความยาวไฟล์ใช้ค่าจาก `VIDEO_MAX_*` เดิม
  - feed/detail ส่ง playback URL แบบอายุสั้นจาก provider เท่านั้น ห้ามส่ง asset id หรือ token
- **การมองเห็น:** โพสต์ที่วิดีโอยังไม่ `ready` → เห็นเฉพาะผู้เขียน; เมื่อ webhook เปลี่ยนเป็น `ready` โพสต์จะแสดงใน feed; ถ้า `failed` โพสต์ยังไม่เผยแพร่
- **โพสต์ไลฟ์:** สร้างแบบ idempotent เมื่อ session เข้าสถานะ `live` ครั้งแรก (unique `liveSessionId`) และอัปเดตเมื่อ `ended`; visibility เท่ากับของ session; มีระบบ moderation ร่วมกัน (ซ่อน/ลบไลฟ์ → ซ่อนโพสต์ไลฟ์ด้วย และกลับกัน)
- **ไลฟ์จาก browser/มือถือ (ไม่ต้องใช้ OBS):** ตอนนี้ต้องใช้ RTMPS encoder
  - เสนอใช้ **WHIP (WebRTC)** ผ่าน `VideoProvider` (Cloudflare Stream live input รองรับ WHIP; เพิ่มเมธอดใน interface และ mock ให้ทำงานใน dev/test)
  - ฝั่งเว็บ: ขอสิทธิ์กล้อง/ไมค์ → preview → เลือกกล้องหน้า/หลัง, ปิดเสียง/ปิดกล้อง → "เริ่มไลฟ์" / "จบไลฟ์" (ยืนยันด้วย popup)
  - ยังให้ RTMPS key สำหรับ OBS เป็นทางเลือก "ขั้นสูง" (กฎเดิม: แสดงครั้งเดียวและซ่อนหลัง 60 วิ)
  - **ต้องได้ approval ก่อน** และระบุใน README/`video.md` ว่า adapter ยังไม่ได้ทดสอบกับบัญชีจริง
- **Route ใหม่:** ทุก route ผ่าน auth + rate limit; อัปเดต `routes.snapshot.txt` และ permission matrix ด้วย `UPDATE_QA_SNAPSHOTS=1` หลังรีวิวสิทธิ์ พร้อมอธิบายเหตุผลในรายงาน
- **Audit:** `post.created` (มี media type), `live.started` และ `live.ended` ใช้ของเดิม ห้ามใส่ stream key/URL ใน audit
- **Rate limit:** การสร้างโพสต์วิดีโอใช้ขีดจำกัดอัปโหลดเดิม (≤ 5 open, ≤ 30/วัน) ห้ามสร้างขีดจำกัดใหม่ที่ขัดกัน

## 2. หน้า Home โหมดมือถือแบบ Facebook

### 2.1 เว็บ (ความกว้าง < 768px เท่านั้น — desktop ห้ามเปลี่ยน)

- **Header กะทัดรัดสูงไม่เกิน 56px:** โลโก้ FARM+ | ค้นหา | ข้อความ | แจ้งเตือน ย้ายตัวสลับภาษา/ธีมและ banner โปรโมตเข้าไปในเมนู (แก้ปัญหา M5 ที่ header กิน 39% ของจอ)
- **Bottom tab bar ติดล่างจอ (5 ปุ่ม, สูง ≥ 56px, รองรับ safe-area):** หน้าแรก · วิดีโอ · ตลาด · แจ้งเตือน (badge) · เมนู
- **เนื้อหาหน้าแรก (เรียงจากบน):**
  1. กล่องสร้างโพสต์ + ปุ่ม รูปภาพ/วิดีโอ/ไลฟ์สด (ใช้ component เดียวกับข้อ 1)
  2. แถบ "กำลังไลฟ์" (stories)
  3. Feed ชุมชน (infinite scroll ใช้ `usePagedList` เดิม) โดยแทรกการ์ดพิเศษทุก ~5 โพสต์: "ประกาศขายสัตว์แนะนำ" (เลื่อนแนวนอน), "สินค้าแนะนำ", "วิดีโอสั้น"
  4. ผู้ใช้ที่ยังไม่ login: แสดง feed สาธารณะแบบอ่านอย่างเดียว ส่วนการกดสร้างโพสต์/ถูกใจให้เปิด popup ให้เข้าสู่ระบบ
- **Pull-to-refresh** (หรือปุ่ม "โพสต์ใหม่" ลอยด้านบนเมื่อมีโพสต์ใหม่), skeleton ตอนโหลด, หน้าว่างเมื่อยังไม่มีโพสต์ พร้อมปุ่มชวนให้โพสต์หรือติดตามคนอื่น, error state พร้อมปุ่มลองใหม่
- เมนูเดิมทั้งหมด (ร้านค้า, ฟาร์มของฉัน, คำสั่งซื้อ, ช่วยเหลือ ฯลฯ) ต้องเข้าถึงได้จากแท็บ "เมนู" (ห้ามมีฟีเจอร์หาย)

### 2.2 แอป Expo (`apps/mobile`) — ทำเป็น phase 2 หลังเว็บเสร็จ และขอ approval แยก

- แท็บ "หน้าหลัก": ใช้โครงสร้างเดียวกับ 2.1 (กล่องสร้างโพสต์ → กำลังไลฟ์ → feed); เอาการ์ด "การเชื่อมต่อ" ออก (ปัญหา A1)
- โพสต์วิดีโอ: `expo-image-picker` (mediaTypes video) → ขอ upload URL → อัปโหลดพร้อม progress ไปยัง URL เดิม; เล่นด้วย `expo-video` ที่ติดตั้งแล้ว
- ไลฟ์จากมือถือ: ต้องใช้ native WebRTC/RTMP library จึงใช้ใน Expo Go ไม่ได้ ต้องใช้ development build ให้เสนอ library + ผลต่อ bundle/permission ก่อน ระหว่างนี้ปุ่มไลฟ์ในแอปให้พาไปเว็บ
- Permission: ข้อความขอสิทธิ์กล้อง/ไมค์/คลังรูปเป็นภาษาไทย (`app.config.ts`); ถ้าผู้ใช้ปฏิเสธต้องไม่ค้าง และมีปุ่มเปิด Settings
- i18n ใน `apps/mobile/src/i18n` ทั้งไทยและอังกฤษ

## 3. ข้อกำหนดร่วม

- **i18n:** ข้อความใหม่ทุกจุดต้องมีทั้ง TH/EN (`apps/web/src/i18n/messages/*.ts`, key ตรงกันซึ่ง tsc บังคับ)
- **A11y:** ทุกปุ่มมี label, focus trap ใน popup, Esc ปิดได้แล้ว focus กลับปุ่มเดิม, วิดีโอมีปุ่มควบคุม, touch target ≥ 44px
- **ความปลอดภัย/PDPA:** ตรวจ BOLA (แก้/ลบได้เฉพาะเจ้าของ), ห้าม log URL/คีย์, แจ้งก่อนเปิดกล้อง/ไมค์, รายงานเนื้อหา (report) ใช้ได้กับโพสต์วิดีโอและโพสต์ไลฟ์
- **ประสิทธิภาพ:** lazy-load player/WebRTC chunk เฉพาะเมื่อใช้, feed ไม่โหลดวิดีโอจนกว่าจะเข้าใกล้จอ (`preload="none"` + IntersectionObserver), ไม่มี N+1 query เมื่อเติม playback URL (ใช้ skill `/frontend-optimization`, `/mongodb-optimization` ตามความเหมาะสม)
- **ห้าม:** เปลี่ยนสี/ฟอนต์/spacing ของ desktop, ลบฟีเจอร์เดิม, ติดตั้ง dependency ที่ไม่จำเป็น (ถ้าจำเป็นต้องเสนอก่อน), รัน test กับ Atlas

## 4. Test และการตรวจรับ

- **API (vitest + mongodb-memory-server):**
  - สร้างโพสต์ด้วย `mediaId` ของตัวเอง ผ่าน / ของคนอื่น ได้ 404 / media ใช้ซ้ำ ได้ 409
  - การมองเห็นตามสถานะวิดีโอ, webhook `ready` แล้วโพสต์แสดงใน feed
  - โพสต์ไลฟ์ idempotent, ไลฟ์จบแล้วโพสต์เปลี่ยนสถานะ, moderation ซิงก์กัน
  - migration รันซ้ำได้ (idempotent)
- **Web (vitest):** composer เปิดเป็น popup, แนบวิดีโอแล้วเห็น progress, การ์ดวิดีโอ/ไลฟ์ render ถูก, layout มือถือ (<768) มี bottom tab bar ส่วน desktop ไม่เปลี่ยน, `setLocale('th')` แล้วไม่มีข้อความอังกฤษหลุด
- **E2E (Playwright, in-memory Mongo, mock provider):** login → โพสต์วิดีโอ (mock ready) → เห็นใน feed; host เริ่มไลฟ์ (mock connected) → โพสต์ไลฟ์ขึ้น → จบไลฟ์; viewport 375×812 หน้า Home แบบใหม่
- `pnpm typecheck && pnpm lint && pnpm format:check` + test เฉพาะไฟล์ที่เกี่ยวข้อง
- อัปเดตเอกสาร `community.md`, `video.md`, `mobile.md` (ส่วน model, API, limitations) และคู่มือ /help: "โพสต์วิดีโอในชุมชน", "เริ่มไลฟ์สด"
- รายงานตาม CLAUDE.md ข้อ 8; แยก PR: (1) backend+migration (2) ชุมชนเว็บ (3) Home มือถือเว็บ (4) ไลฟ์ WHIP (5) แอป Expo
