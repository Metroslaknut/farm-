# Fix prompt — FARM+ staging QA ครั้งใหญ่ (25 พ.ย. 2026)

ที่มา: `claude/staging-qa-full-2026-11-25.md` (build 399b210). ทำตาม CLAUDE.md: วิเคราะห์ก่อนแก้, ห้ามเปลี่ยน layout/CSS/สี ถ้าไม่ได้ขอ, ข้อความใหม่ต้องมีทั้งไทยและอังกฤษ, รัน test เฉพาะส่วนที่เกี่ยวข้อง, ห้ามรัน test กับ Atlas
ก่อนเริ่ม: ตรวจว่า PR #15 แก้ B2 (`/farms` 404) ไปแล้วหรือยัง ถ้าแก้แล้วให้ข้าม B2 และเพิ่มแค่ test ที่ยังขาด

---

## งาน 1 — [Critical] B1: แอปจอว่างเมื่อสลับหน้าบันทึกฟาร์ม

**อาการ:** ฟาร์ม → "น้ำหนัก" (`/farms/:farmId/weights`) → คลิกเมนูข้าง "ค่าใช้จ่าย" หรือ "สุขภาพ" แล้วทั้งแอปล่ม
`Uncaught TypeError: Cannot read properties of undefined (reading 'replace')` เกิดใน cell formatter ของตาราง
ส่วนลำดับ health→feeding→breeding→weights ไม่ล่ม

**สาเหตุ:** `apps/web/src/pages/farms/FarmsApp.tsx` บรรทัด ~89 ใช้ `<RecordListPage config={c} />` ใน `KIND_LIST.flatMap` โดยไม่มี `key`
React จึงใช้ instance เดิมซ้ำ ผลของ `useAsync` (RecordListPage.tsx บรรทัด 29/84/93) จากชนิดเดิมยังค้างอยู่ แล้วถูก render ด้วยคอลัมน์ของชนิดใหม่

**ต้องทำ:**

1. ใส่ `key={c.kind}` (หรือ `c.path`) ให้ element ของ route ทั้ง 4 แบบ (list/new/detail/edit) ใน FarmsApp
2. ใน RecordListPage ล้างข้อมูลเมื่อ `config.kind` เปลี่ยน กันไว้อีกชั้น (เช่นใส่ kind เป็น dependency ของ useAsync)
3. formatter ที่ cell เรียก (เงิน/วันที่/ตัวเลข) ต้องรับ `undefined`/`null` ได้ ให้แสดง "—" แทนการ throw
4. เพิ่ม `ErrorBoundary` ระดับ route/layout (ใช้ i18n ทั้งไทยและอังกฤษ มีปุ่ม "ลองใหม่" และ "กลับหน้าแรก") เพื่อให้หน้าที่พังไม่ทำให้ header/เมนูหายไปด้วย
5. Test (`apps/web/test/`): render FarmsApp ที่ `/weights` (mock api) → navigate ไป `/expenses` และ `/health` → ต้องไม่ throw และต้องแสดงข้อมูลของชนิดใหม่

## งาน 2 — [High] B2: path ใต้ฟาร์มที่ไม่มีอยู่แสดงหน้าว่าง

`/farms/:id/settings`, `/farms/:id/xyz` → body ว่างทั้งหน้า

- เพิ่ม `<Route path="*" element={<NotFoundPage />} />` ใน FarmsApp (main.tsx, AdminApp, HelpApp มีแล้ว)
- Test: render `/farms/abc/xyz` → ต้องเห็นข้อความ "ไม่พบหน้านี้" / "Page not found"

## งาน 3 — [Medium] i18n: ภาษาอังกฤษและค่าดิบในโหมดไทย

แปลผ่าน catalog (`apps/web/src/i18n/messages/*.ts`; ส่วนแอดมินใช้ `components/admin/i18n.tsx`) และ map enum → label ไทย ห้าม hard-code

- **หน้าแรก:** ชื่อหมวดร้านค้า ("Animal feed", "Feed supplements & minerals", "Farm equipment") ให้ใช้ `nameTh` (มี helper ใน shared-utils) ถ้าข้อมูลยังไม่มี nameTh ให้เพิ่มผ่าน migration แบบ idempotent
- **Dashboard ฟาร์ม:** หัวข้อ "Animals on the farm", "All animals recorded", "By Type And Status", "Weighings recorded", "Animals weighed", "Animals with a gain estimate", "Average daily gain" / คอลัมน์สถานะ active, for_sale, sold, deceased, transferred, lost, Total / ชื่อชนิดสัตว์ Buffalo, Cattle
- **ประวัติสัตว์:** "Weighed … kg", "Tape estimate", "Checkup:"
- **Trades:** "Cattle · thai_native", "Buffalo · murrah" → ชื่อชนิดสัตว์และสายพันธุ์ภาษาไทย
- **โปรไฟล์:** บทบาท "buyer"
- **Admin:**
  - registrations ("buyer|seller")
  - ชื่อบทบาท admin, buyer, moderator, seller, support
  - permission keys ใน roles/new และ permissions (แสดงคำอธิบายไทย ส่วน key แสดงเป็นตัวเล็กได้)
  - wallet "capture", commissions "platformFeeBps"
  - growth-standards ชื่อชนิดสัตว์, AI "none", หมวดสินค้า
  - analytics ("Registered users", "New users", "Active accounts", "Suspended accounts", "By Status", active/pending_verification/suspended)
  - audit-logs ("auth", "archived", "restored")
  - หน้า admin farms/orders/reports ที่ยังเป็น placeholder ให้แสดงข้อความ "ยังไม่เปิดใช้งาน" ที่แปลแล้ว แทนการแสดง permission key
- Test: `setLocale('th')` แล้ว render dashboard ฟาร์ม, analytics และ roles → ต้องไม่มีข้อความในรายการข้างบนหลงเหลืออยู่

## งาน 4 — [UX] ฟอร์มบันทึกฟาร์มแบบ popup

ใช้ `components/ui/Modal.tsx` ที่มีอยู่ ห้ามสร้าง modal ใหม่

- จากหน้ารายการ weights/health/feeding/expenses (และ breeding ถ้าฟอร์มสั้น) ให้ปุ่ม "เพิ่มบันทึก" และ "แก้ไข" เปิด RecordForm ใน Modal เมื่อบันทึกสำเร็จให้ปิด modal, refresh รายการ และคงตำแหน่ง scroll ไว้
- **ต้องเก็บ route `/new` และ `/:id/edit` ไว้** (เปิดตรงจากลิงก์หรือบนมือถือได้) เพื่อ backward compatibility
- ปุ่มปฏิเสธใน `/admin/products` ให้เปิด ConfirmActionDialog พร้อมช่องเหตุผล (บังคับกรอก และ validate ด้วย Zod)
- Focus trap, Esc ปิดได้, แล้วคืน focus ไปที่ปุ่มที่เปิด modal (เกี่ยวกับข้อค้าง #16)

## งาน 5 — [Content] คู่มือ /help สำหรับฟีเจอร์หลัก

ตอนนี้มี 9 บทความเรื่องบัญชีเท่านั้น ค้น "น้ำหนัก", "ขายสัตว์", "ฟาร์ม" แล้วไม่พบ
เพิ่มบทความโดยใช้โครงสร้างเดิม (ขั้นตอน + รูปขนาด 375 พร้อม alt ไทย/อังกฤษ):

1. สร้างฟาร์มและเพิ่มสัตว์
2. บันทึกน้ำหนัก/สุขภาพ/อาหาร/ค่าใช้จ่าย
3. ผสมพันธุ์และสายเลือด
4. ลงประกาศขาย ต่อรองราคา และคำสั่งซื้อ
5. ร้านค้าและตะกร้า
6. เชิญผู้ดูแลฟาร์ม
7. ชุมชน วิดีโอ และไลฟ์

เพิ่ม keyword ภาษาไทยให้ระบบค้นหาด้วย (ดูความสอดคล้องกับ `claude/feature-prompt-help-tour-ai-2026-11-24.md`)

## งาน 6 — [Mobile] touch target

ที่ความกว้าง < 768px: ปุ่ม, ลิงก์ในตาราง, ตัวสลับภาษา/ธีม และ input ต้องสูงอย่างน้อย 44px
แก้ใน design-system token/utility โดยไม่เปลี่ยนสีหรือ layout บนจอคอม
ตารางสัตว์/น้ำหนัก/dashboard ให้มี card view บนมือถือ (ขอ approval ก่อน เพราะเป็นการเปลี่ยน UI)

## งาน 7 — ข้อค้างเดิม #13–#22

ดู `claude/fix-prompt-round2-2026-11-22.md` หมายเหตุ: stack trace ของ B1 ยังผ่าน chunk `PasswordInput-*.js` แปลว่า #20 (การแยก chunk) ยังไม่ได้แก้

---

## การตรวจรับ

- `pnpm typecheck && pnpm lint && pnpm format:check`
- vitest เฉพาะไฟล์ที่เกี่ยวข้องใน web; ถ้าแตะ API ให้รัน test ของ API ด้วย (`UPDATE_QA_SNAPSHOTS=1` ใช้เฉพาะกรณีเพิ่ม/ลบ route และต้องอธิบายเหตุผล)
- e2e: เพิ่ม spec "สลับเมนูบันทึกฟาร์ม weights→expenses→health ไม่ crash"
- รายงานตาม CLAUDE.md ข้อ 8 และแยก commit ตามงาน
