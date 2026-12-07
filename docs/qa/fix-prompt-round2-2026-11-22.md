งานต่อจาก PR "Fix staging QA findings (2026-11-22)" (branch `fix/staging-qa-2026-11-22`, commit de8f647) ใน repo farm+ — แก้สิ่งที่ยังค้างทั้งหมด แยกเป็น PR ละเรื่องตามลำดับด้านล่าง แต่ละ PR แตกจาก `main` ล่าสุด (หลัง merge PR แก้ QA รอบแรกแล้ว)

ทำตาม CLAUDE.md เคร่งครัด: อ่าน `docs/architecture/<area>.md` ก่อนแก้, ไม่เปลี่ยน layout/CSS/สีนอกขอบเขต, ไม่ refactor ส่วนที่ไม่เกี่ยว, ข้อความ UI ใหม่ต้องมีทั้งไทยและอังกฤษ (key ตรงกัน), เปลี่ยนเอกสารใน DB ต้องผ่าน migration แบบ forward-only/idempotent (expand → migrate → contract) และห้ามแก้ migration ที่ apply แล้ว, เพิ่ม/เปลี่ยน route ต้องตรวจ authorization แล้ว regenerate QA snapshot (`UPDATE_QA_SNAPSHOTS=1`) และใส่ allowlist พร้อมเหตุผลถ้า route เปิดกว้างกว่าปกติ, รันเทสต์เฉพาะที่เกี่ยวข้องและรายงานผลตามจริง

---

## PR 1 — หน้าสมัครเป็นผู้ขายบนเว็บ (`feat/seller-registration-page`)

อ่านก่อน: `docs/architecture/admin.md`, `docs/architecture/auth.md`, `e2e/tests/registration-approval.spec.ts`

- API มีอยู่แล้ว: `POST /api/v1/registrations`, `GET /api/v1/registrations/mine` (ฝั่งแอดมินอนุมัติ/ปฏิเสธ/ระงับมีครบ) — ห้ามเปลี่ยน API ถ้าไม่จำเป็น ใช้ schema ใน `packages/validation` และ `@farmplus/api-client`
- ทำหน้าใหม่ในเว็บ (เสนอ path ที่เข้ากับโครงเดิม เช่น `/farms/seller` หรือใต้ `/market/sell`) ประกอบด้วย:
  - ฟอร์มสมัครตาม schema จริง พร้อม validation และข้อความ error ภาษาไทย
  - สถานะคำขอของฉันจาก `/registrations/mine`: ยังไม่สมัคร / รอดำเนินการ / กำลังตรวจสอบ / อนุมัติแล้ว / ถูกปฏิเสธ (แสดงเหตุผล) / ถูกระงับ — แต่ละสถานะมีข้อความและปุ่มที่เหมาะสม
  - loading / empty / error state ตาม CLAUDE.md ข้อ 6
- แทนที่ข้อความ "ติดต่อผู้ดูแลแพลตฟอร์ม" ที่ PR ก่อนใส่ไว้ (หน้าลงประกาศขาย, ขายสินค้าในร้านค้า, ไลฟ์ ถ้ามี) ด้วยลิงก์ไปหน้าใหม่นี้ และแสดงสถานะคำขอถ้ามี
- เพิ่มลิงก์ในเมนูบัญชี/เมนูฟาร์มให้หาเจอ
- เทสต์: unit test ของหน้า (ทุกสถานะ) + ขยาย `e2e/tests/registration-approval.spec.ts` ให้ผู้ใช้สมัครผ่าน UI → แอดมินอนุมัติ → ผู้ใช้ลงประกาศได้

## PR 2 — ชื่อภาษาไทยของหมวดสินค้า (`feat/product-category-name-th`)

อ่านก่อน: `docs/architecture/products.md`, `docs/ops/migrations.md`

- ได้รับอนุมัติให้ **เพิ่ม** ฟิลด์ใหม่แบบไม่บังคับ `nameTh?: string` ใน `services/api/src/models/product-category.model.ts` (ห้ามเปลี่ยนชื่อหรือลบฟิลด์ `name` เดิม)
- เพิ่มใน DTO (`packages/shared-types`), Zod schema (`packages/validation`), service/controller ของหมวดสินค้า และฟอร์มแอดมินที่สร้าง/แก้หมวด (ช่อง "ชื่อภาษาไทย")
- migration ใหม่ใน `services/api/src/db/migrations/index.ts`: เติม `nameTh` ให้หมวดที่ seed ไว้ (อ้างอิงข้อมูลใน `seedProductCategories`) เฉพาะเอกสารที่ยังไม่มีค่า ไม่แตะหมวดที่แอดมินสร้างเอง และอัปเดต seed ให้มี `nameTh` สำหรับฐานใหม่
- เว็บ: `apps/web/src/pages/shop/BrowsePage.tsx`, `shop/SellPages.tsx`, หน้าแรก (`apps/web/src/App.tsx` / `lib/shopCategories.ts`) และ header ที่แสดงหมวด → ใช้ `nameTh` เมื่อ locale = th และ fallback เป็น `name` (ทำเป็น helper เดียวคล้าย `typeName` ใน `pages/farms/labels.ts`)
- มือถือ (`apps/mobile`) ถ้าแสดงหมวดสินค้า ให้ใช้ helper เดียวกันผ่าน `packages`
- เทสต์: model registry test, migration test (idempotent, ไม่แตะหมวดที่มีค่าแล้ว), API test สร้าง/แก้หมวดพร้อม `nameTh`, unit test ของ BrowsePage ทั้งไทยและอังกฤษ

## PR 3 — ความครอบคลุมของเทสต์สำหรับสิ่งที่แก้ในรอบแรก (`test/staging-qa-coverage`)

- เพิ่ม e2e (Playwright, in-memory MongoDB) ครอบคลุมฟอร์มที่แก้ในรอบแรก:
  - `/farms/new`: เลือกจังหวัด → อำเภอ → ตำบลได้ และแผนที่โหลด (ตรวจว่าไม่มี CSP violation ใน console)
  - growth: บันทึก 1.85 กก. แล้วแสดง 1.85 (ไม่ใช่ 1.9) และส่วนต่างตามจริง
  - ประวัติการแก้ไขบันทึก: แสดงป้ายชื่อฟิลด์ภาษาไทยและค่าที่จัดรูปแบบแล้ว
  - เก็บถาวรฟาร์ม: ปุ่ม → dialog ยืนยัน → ฟาร์มเป็นอ่านอย่างเดียว
  - URL ที่ไม่มีอยู่แสดงหน้า 404
  - ตัวกรองตลาด/ร้านค้าแสดงชื่อไทยในโหมดไทย
- เพิ่มการตรวจที่ viewport 375px (Playwright `devices['iPhone 12']` หรือ 375×812): header ไม่ล้นจอ, placeholder ช่องค้นหาแสดงครบ ("ค้นหา…" ไม่ถูกตัด — ตรวจด้วย `scrollWidth <= clientWidth` ของ input หรือ screenshot assertion), ไม่มี horizontal scroll ในหน้าที่แก้
- ถ้าพบว่าสิ่งที่แก้ในรอบแรกยังไม่ทำงานจริง ให้แก้ใน PR นี้และระบุในรายงาน

## PR 4 — วันที่ไทย/UTC ให้สม่ำเสมอ (`fix/thai-dates`)

อ่านก่อน: `packages/validation/src/dates.ts` (`thaiToday`, `THAILAND_OFFSET_MS`), PR #1 ที่ปิดไป (บทเรียน: แก้แค่ test helper ทำให้เทสต์อื่นล้ม 3 ตัว)

- ปัญหา: validation "ห้ามเป็นวันในอนาคต" ใช้วันที่ไทย แต่ test helpers (`services/api/test/helpers.ts` `daysAgo`/`daysAhead`) และหลาย service ใช้ `toISOString().slice(0, 10)` (UTC) → ระหว่าง 00:00–07:00 น. เวลาไทย เทสต์ล้มและผู้ใช้อาจเห็นวันที่คลาดไป 1 วัน
- สำรวจทุกจุดที่แปลงวันที่เป็น `YYYY-MM-DD` หรือคิด "วันนี้" ใน `services/api/src` (เช่น `admin/dashboard.service.ts`, `ai/*`, `animals/animals.service.ts`, `marketplace/listings.service.ts`, breeding expected date, อายุสัตว์/growth, timeline) แล้วจัดกลุ่ม: (ก) "วันตามปฏิทินไทย" → ใช้ helper เดียวที่อิง `THAILAND_OFFSET_MS`, (ข) วันที่ที่เก็บเป็น date-only อยู่แล้ว (UTC midnight) → คงไว้ แต่ต้องไม่เทียบกับ "วันนี้" แบบ UTC
- เสนอรายการจุดที่จะแก้พร้อมเหตุผลก่อนลงมือ (เป็นการเปลี่ยนพฤติกรรมข้ามหลายโมดูล)
- ปรับ test helpers ให้ใช้วันที่ไทย และทำให้เทสต์ไม่ขึ้นกับเวลาที่รัน: เพิ่มชุดเทสต์ที่ fake เวลาเป็น 00:30 น. และ 23:30 น. เวลาไทย (`vi.setSystemTime`) สำหรับ validation วันที่ อายุสัตว์ วันคลอดที่คาด สถานะ feeding schedule และ dashboard รายวัน
- เกณฑ์ผ่าน: `services/api` ทั้งชุดผ่านเมื่อ fake เวลาเป็น 00:30 น. ไทย และเวลาปกติ

## PR 5 — หน้าแอดมิน ฟาร์ม / คำสั่งซื้อ / รายงาน (วางแผนก่อน ยังไม่ต้องเขียนโค้ด)

อ่านก่อน: `docs/architecture/admin.md`, `farms.md`, `orders.md`, `finance.md`, `analytics.md`, `services/api/src/rbac/definitions.ts`

- ตอนนี้ `apps/web/src/pages/admin/{farms,orders,reports}` เป็น placeholder ("ยังไม่ได้พัฒนา") และ API ฝั่งแอดมินยังไม่มี endpoint รายการฟาร์ม/คำสั่งซื้อ
- ให้เขียนแผนเป็นเอกสาร `docs/architecture/admin-farms-orders-reports.md` ประกอบด้วย: ขอบเขตแต่ละหน้า (รายการ, ค้นหา/กรอง, รายละเอียด, การกระทำที่อนุญาต เช่น ระงับฟาร์ม/เก็บถาวร, ดูสถานะคำสั่งซื้อ), endpoint ใหม่และ permission ที่ใช้ (`farms.read`, `payments.read`, `reports.read` และสิทธิ์เขียนที่ต้องเพิ่ม), audit log, index ที่ต้องใช้, ผลกระทบต่อ QA snapshot/permission matrix, ลำดับการทำ
- เปิด PR ที่มีเฉพาะเอกสารแผน แล้วหยุดรออนุมัติ ห้ามเริ่ม implement

---

## หลัง merge แต่ละ PR และ Release staging — ตรวจบน https://farmplus-web-staging.metroslak-nut-en.workers.dev

- CSP header มี `frame-src https://www.openstreetmap.org` และ connect-src ของข้อมูลที่อยู่ (หรือข้อมูลที่อยู่เสิร์ฟจาก 'self')
- `/farms/new`: เลือกจังหวัด/อำเภอ/ตำบลได้ แผนที่ขึ้น ปักหมุดได้
- ตัวกรองตลาดและร้านค้าแสดงชื่อไทยในโหมดไทย (หลัง PR 2 รวมหมวดสินค้า)
- growth แสดง 1.85 กก. ตามจริง
- หน้าสมัครผู้ขายใช้งานได้ครบวงจร (หลัง PR 1)
- staging ใช้ฐาน `farmplus` ร่วมกับ dev — ถ้า PR ใดมี migration ต้องรัน `pnpm --filter @farmplus/api db migrate --apply --confirm-db farmplus` ก่อน Release (Render แผน free ไม่รัน migration ให้) และอย่ารัน Release ช่วง 00:00–07:00 น. จนกว่า PR 4 จะ merge

## รายงานเมื่อเสร็จแต่ละ PR (ตาม CLAUDE.md ข้อ 8)

สรุปการแก้ไข, ไฟล์ที่แก้, รายละเอียดสำคัญ, migration ที่เพิ่ม (ถ้ามี), เทสต์ที่รันและผล, สิ่งที่ยังค้าง/ข้อจำกัด และลิงก์ PR
