# Fix prompt — ร้านค้า/ตลาดสัตว์เป็นสาธารณะ, ชุมชนแบบ Facebook เต็มความกว้าง, เอาเมนูวิดีโอ/ไลฟ์ออก

วันที่: 2 ธ.ค. 2026 · branch ปัจจุบันในโฟลเดอร์: `fix/stories-live-headers-ci` (`688bd2a`) · ทำตาม CLAUDE.md ทุกข้อ
ก่อนเริ่ม: อ่าน `docs/architecture/marketplace.md`, `products.md`, `community.md`, `video.md`, `auth.md` และเสนอแผนให้ approve ก่อน เพราะข้อ 1 เปลี่ยนสิทธิ์การเข้าถึง API (route ที่เปิดเป็นสาธารณะ)

## สถานะปัจจุบัน (ตรวจจาก code)

- **API:** `services/api/src/modules/marketplace/marketplace.routes.ts` บรรทัด 73 และ `modules/products/products.routes.ts` บรรทัด 65 ใช้ `router.use(authenticate(ctx))` ครอบทั้ง router คนที่ไม่ login จึงได้ 401 ที่ `/marketplace/listings`, `/shop/categories`, `/shop/products` และ `/animal-types` (พบตอน load test 25 พ.ย.)
- **Web:** `pages/market/MarketApp.tsx` และ `pages/shop/ShopApp.tsx` ครอบทุก route ด้วย `<RequireSignIn />`
- **ชุมชน:** `pages/community/CommunityApp.tsx` ใช้ `<PublicLayout />` (ไม่ wide) ส่วนหน้าแรกใช้ `<PublicLayout wide />` หน้าชุมชนจึงแคบกว่าหน้าแรก และ `FeedPage.tsx` บรรทัด ~91 แสดง `<h1>{t('feed.title')}</h1>` ("ชุมชน")
- **เมนูวิดีโอ/ไลฟ์ อยู่ที่:**
  - `components/layout/SiteHeader.tsx`: บรรทัด 27–28 (เมนูหลัก) และ ~421 (แถบล่างมือถือ)
  - `components/layout/SiteFooter.tsx`: บรรทัด 40–41
  - `App.tsx`: บรรทัด 35–36 (การ์ด areas)
  - `pages/videos/*`, `pages/live/*` (ลิงก์ข้ามกันเอง)

## งาน 1 — ร้านค้าและตลาดสัตว์เป็นสาธารณะ (ดูได้โดยไม่ต้อง login เห็นประกาศของทุกคน)

### 1.1 API

- แยก router เป็น 2 ส่วน: **อ่านแบบสาธารณะ** (ใช้ authentication แบบไม่บังคับ ถ้ามี token ก็ระบุตัวตนได้ ไม่มีก็เป็น guest) และ **ส่วนที่ต้อง login** (`authenticate` เหมือนเดิม)
  - ถ้ายังไม่มี middleware `optionalAuthenticate` ให้สร้างใน `middleware/authenticate.ts` (token ไม่ถูกต้องหรือหมดอายุต้องตอบ 401 ไม่ใช่ทำเป็น guest เงียบๆ เพื่อให้ client refresh ได้)
- **Route สาธารณะ (GET เท่านั้น):**
  - `/marketplace/listings`, `/marketplace/listings/:id`
  - `/shop/categories`, `/shop/products`, `/shop/products/:id`, `/shop/products/:id/reviews`
  - `/animal-types` (และ endpoint อ้างอิงที่หน้าตลาดต้องใช้ เช่น สายพันธุ์/จังหวัด ถ้ามี)
- **ยังต้อง login:**
  - ตลาด: favorites, sell-eligibility, negotiations/offers, การลงประกาศ, chat
  - ร้านค้า: cart, checkout, orders, reviews (เขียน), moderation, admin
- **ข้อมูลที่ guest เห็น:**
  - เฉพาะประกาศ/สินค้าสถานะเผยแพร่ (`ACTIVE`/อนุมัติแล้ว) ของ**ผู้ขายทุกคน**
  - ห้ามเห็นของที่ซ่อน/ถูกลบ/รออนุมัติ หรือของผู้ขายที่ถูกระงับ
  - ตรวจว่า `searchListings` ไม่ได้กรองตาม `actor` จนทำให้เห็นแค่บางคน (ถ้าตอนนี้ตัดประกาศของตัวเองออก ให้คงพฤติกรรมนั้นเฉพาะตอน login แล้ว)
- **DTO สำหรับ guest ห้ามมีข้อมูลส่วนบุคคล:** เบอร์โทร, อีเมล, ที่อยู่ละเอียด, พิกัด GPS ฟาร์ม, เลขบัญชี ให้แสดงแค่ชื่อร้าน/ฟาร์ม, จังหวัด, คะแนน ฟิลด์ที่ขึ้นกับผู้ใช้ (`isFavorite`, `myOffer`, `canBuy`) เป็น `false`/`null` สำหรับ guest
- **ความปลอดภัย:**
  - rate limit สำหรับ guest ต่อ IP (กัน scraping) และจำกัด `limit` สูงสุดของ pagination
  - cache header แบบ public เฉพาะ response ของ guest (`Cache-Control: public, max-age=60`); response ที่ login แล้วยังเป็น `private`/`no-store`
  - ห้ามเปิด query/filter ที่ระบุตัวตนผู้ขายด้วยข้อมูลส่วนตัว
- **QA gates:** อัปเดต `services/api/test/qa/authz-allowlists.ts` (ใส่ route สาธารณะพร้อมเหตุผล "public catalogue browsing") แล้วรีวิวสิทธิ์ และ regenerate `routes.snapshot.txt` + permission matrix ด้วย `UPDATE_QA_SNAPSHOTS=1`
- อัปเดต `docs/architecture/marketplace.md` / `products.md` (หัวข้อ Public browsing)

### 1.2 Web

- `MarketApp.tsx` และ `ShopApp.tsx`: ย้ายหน้าค้นหา/รายการ/รายละเอียด (ตลาด, ร้านค้า, หมวดหมู่, สินค้า, ประกาศ) ออกจาก `<RequireSignIn />` และคง `<RequireSignIn />` ไว้กับหน้า cart, checkout, orders, offers, favorites, sell, wallet
- **ปุ่มที่ต้อง login** (ใส่ตะกร้า, ซื้อ, ส่งข้อเสนอ, ส่งข้อความหาผู้ขาย, บันทึก/♡): ถ้ายังไม่ login ให้เปิด **popup "เข้าสู่ระบบเพื่อดำเนินการต่อ"** (เข้าสู่ระบบ / สมัครสมาชิก) แล้วกลับมาที่หน้าเดิมพร้อมทำ action ต่อหลัง login (`returnTo`) ห้าม redirect ทิ้งทันที
- `api-client`: เรียก endpoint สาธารณะได้โดยไม่ต้องมี token และไม่วนพยายาม refresh เมื่อเป็น guest
- **SEO:** หน้าแรกของตลาด/ร้านค้า/ประกาศ/สินค้า มี `<title>` และ meta description (ถ้าระบบ title มีอยู่แล้วให้ใช้ของเดิม)
- **หน้าแรก (guest):** หมวดสินค้าและประกาศแนะนำต้องแสดงได้จริง ไม่ fallback เป็นการ์ด areas
- **Mobile app (Expo):** แท็บ "ตลาด" ดูได้โดยไม่ต้อง login (ถ้าทำในรอบนี้ ให้แยก PR)

## งาน 2 — หน้าชุมชน UI แบบ Facebook, กว้างเท่าหน้าหลัก, เอาคำว่า "ชุมชน" ออก

- `CommunityApp.tsx`: ใช้ `<PublicLayout wide />` เหมือนหน้าแรก ให้ความกว้างเนื้อหาเท่ากับหน้าหลัก (ใช้ container/ตัวแปร CSS เดียวกัน ห้าม hard-code ความกว้างใหม่)
- `FeedPage.tsx`:
  - **ลบหัวข้อ `<h1>` "ชุมชน"** ออกจากหน้าจอ แต่ยังคง `<h1>` แบบ visually-hidden ไว้ (เพื่อ screen reader และระบบ page title) และ `document.title` ยังเป็น "ชุมชน · FARM+"
  - ย้ายปุ่ม "กลุ่ม" และช่องค้นหาเข้าไปในเมนู/แถบด้านบนแบบ Facebook
- **Layout แบบ Facebook ภายในความกว้างของหน้าหลัก:**
  - ≥ 1200px: 3 คอลัมน์ (ซ้าย: ทางลัด ฟีด/กลุ่ม/โปรไฟล์ของฉัน/โพสต์ที่บันทึก — กลาง: feed — ขวา: กำลังไลฟ์ + คนที่ควรติดตาม)
  - 768–1199px: 2 คอลัมน์ (ซ่อนคอลัมน์ขวา)
  - < 768px: คอลัมน์เดียว การ์ดเต็มความกว้าง
  - **กลาง (บนลงล่าง):** stories/กำลังไลฟ์ → กล่อง "วันนี้ที่ฟาร์มของคุณมีอะไรบ้าง?" + ปุ่ม รูปภาพ · วิดีโอ · ไลฟ์สด → แท็บ ทุกคน/ที่ติดตาม · ล่าสุด/มาแรง → feed
  - **การ์ดโพสต์:** header (รูป ชื่อ เวลา ผู้มองเห็น ⋯), ข้อความ "ดูเพิ่มเติม", สื่อเต็มความกว้างการ์ด, แถบนับ 👍/ความคิดเห็น/แชร์, ปุ่ม ถูกใจ/แสดงความคิดเห็น/แชร์
  - Skeleton ตอนโหลด, empty state, error state
- **การโพสต์วิดีโอและไลฟ์ยังทำได้จากชุมชน:** ปุ่มวิดีโอ/ไลฟ์สดใน composer และโพสต์วิดีโอ/ไลฟ์ใน feed ยังทำงานเหมือนเดิม (ใช้ระบบเดิม) ผู้ชมกดการ์ดไลฟ์แล้วต้องดูได้ (ดูงาน 3 เรื่อง route)
- **Guest:** ถ้าตัดสินใจให้ feed ชุมชนดูได้แบบสาธารณะด้วย ให้ทำในรูปแบบเดียวกับงาน 1 (ต้องได้ approval แยก) ถ้าไม่ ให้ guest เห็นหน้าเชิญ login ที่กว้างเท่าหน้าหลัก
- ห้ามเปลี่ยนสี/ฟอนต์ของ design system

## งาน 3 — เอาเมนู "วิดีโอ" และ "ไลฟ์" ออก

- **ลบลิงก์ออกจาก:**
  - เมนูหลัก (`SiteHeader.tsx` บรรทัด 27–28)
  - แถบล่างมือถือ (~บรรทัด 421: แทนด้วย "ชุมชน" ถ้ายังไม่มี แถบล่างคือ หน้าแรก · ร้านค้า · ตลาดสัตว์ · ชุมชน · เมนู หรือตามที่ approve)
  - footer (`SiteFooter.tsx` บรรทัด 40–41)
  - การ์ด areas ในหน้าแรก (`App.tsx` บรรทัด 35–36)
  - เมนูใน drawer ของฟาร์ม/เมนูมือถือ ถ้ามี
- **ไม่ลบ feature:** route `/videos/*` และ `/live/*` ยังต้องใช้ได้
  - คนที่กดการ์ดโพสต์วิดีโอ/ไลฟ์ในชุมชนต้องเปิดได้ (`PostCard.tsx` บรรทัด 229 ลิงก์ไป `/live/:id`) และลิงก์เก่าที่ถูกแชร์ไว้ต้องไม่พัง
  - หน้า `/videos` และ `/live` (รายการ) ให้ redirect ไป `/community` (หรือแท็บที่เกี่ยวข้องในชุมชน) ส่วน `/videos/:id`, `/live/:id`, `/live/host` ยังใช้ได้
  - แก้ลิงก์ภายในที่ชี้ไป `/videos` และ `/live` (`VideoFeedPage.tsx` 94, `LiveListPage.tsx` 23, ปุ่ม "กลับ" ใน `UploadPage`/`MyVideosPage`/`VideoWatchPage`/`LiveViewerPage`/`LiveHostPage`) ให้กลับไป `/community`
- ลบ key i18n ที่ไม่ได้ใช้แล้ว (TH/EN ต้องตรงกัน) และอัปเดตคู่มือ /help หรือ tour ที่อ้างถึงเมนูวิดีโอ/ไลฟ์
- แอป Expo (แท็บ "วิดีโอ" ใน `app/(tabs)/_layout.tsx`): ทำตามแนวเดียวกันใน PR แยก ถ้าได้ approval

## Test และการตรวจรับ

- **API:**
  - guest เรียก GET listings/products/categories/animal-types ได้ 200 และเห็นประกาศของผู้ขายหลายคน แต่ไม่เห็นของที่ซ่อน/รออนุมัติ และ DTO ไม่มีเบอร์/อีเมล/พิกัด
  - guest เรียก favorites/cart/negotiations/POST ใดๆ ได้ 401
  - token หมดอายุได้ 401 (ไม่ใช่ guest)
  - rate limit ของ guest และ QA snapshot อัปเดตแล้ว
- **Web (vitest):**
  - `/market`, `/shop`, `/market/listing/:id`, `/shop/products/:id` render ได้โดยไม่ login
  - กด "ส่งข้อเสนอ"/"ใส่ตะกร้า" ตอนเป็น guest แล้วเปิด popup login
  - ชุมชนไม่มีหัวข้อ "ชุมชน" ที่มองเห็น แต่มี h1 ที่ซ่อนไว้
  - ความกว้าง container ของชุมชนเท่ากับหน้าแรก
  - header/footer/แถบล่างไม่มี "วิดีโอ"/"ไลฟ์"
  - `/videos` และ `/live` redirect ไป `/community` ส่วน `/live/:id` ยังเปิดได้
- **E2E (Playwright):**
  - guest เปิดตลาด/ร้านค้าแล้วเห็นประกาศของหลายผู้ขาย → กดส่งข้อเสนอ → login → กลับมาที่ประกาศเดิม
  - ชุมชนที่ 375px และ 1280px (3 คอลัมน์, กว้างเท่าหน้าแรก)
  - เมนูไม่มีวิดีโอ/ไลฟ์
- `pnpm typecheck && pnpm lint && pnpm format:check` + test เฉพาะส่วนที่แก้ และแนบ screenshot ก่อน/หลัง
- รายงานตาม CLAUDE.md ข้อ 8 และแยก PR: (1) API public browsing + QA snapshot (2) Web ร้านค้า/ตลาดสาธารณะ + popup login (3) ชุมชน wide + UI Facebook (4) เอาเมนูวิดีโอ/ไลฟ์ออก + redirect
