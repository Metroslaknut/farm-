แก้ปัญหาทั้งหมดจากผลทดสอบ staging (claude/staging-qa-2026-11-22.md) ใน repo farm+ บน branch ใหม่ `fix/staging-qa-2026-11-22` แตกจาก `main` ล่าสุด (92f5245) แล้วเปิด PR

ทำตาม CLAUDE.md เคร่งครัด: วิเคราะห์ก่อนแก้, ไม่เปลี่ยน layout/CSS/สี/ระยะห่างนอกเหนือจากที่ระบุ, ไม่ refactor ส่วนที่ไม่เกี่ยว, ข้อความ UI ใหม่ต้องมีทั้งไทยและอังกฤษ (key ตรงกัน), เปลี่ยน route ต้องอัปเดต QA snapshot หลังตรวจ authorization แล้ว, รันเทสต์เฉพาะที่เกี่ยวข้อง และรายงานผลตามจริง

## งานที่ต้องแก้ (เรียงตามความสำคัญ)

### 1. ฟอร์มฟาร์ม: รายชื่อที่อยู่และแผนที่ถูก CSP บล็อก (สูง)

- อาการ: /farms/new และ /farms/:id/edit ขึ้น "โหลดรายชื่อที่อยู่ไม่ได้", dropdown จังหวัด/อำเภอ/ตำบลว่าง, กล่องแผนที่ว่าง
- สาเหตุ: `apps/web/src/pages/farms/FarmFormPage.tsx:130` fetch `https://api.openadmindata.org/api/v1/countries/th.json` (ไม่อยู่ใน connect-src) และบรรทัด ~516 ฝัง iframe `https://www.openstreetmap.org/export/embed.html` (CSP ไม่มี frame-src จึงตกไปที่ default-src 'self')
- แก้ใน `apps/web/scripts/render-headers.mjs` (`buildCsp`): เพิ่ม `frame-src https://www.openstreetmap.org` และให้ connect-src รวม `https://api.openadmindata.org` โดยไม่ต้องพึ่ง WEB_MEDIA_HOSTS (เป็น dependency ของโค้ด ไม่ใช่ media host) อัปเดตคอมเมนต์หัวไฟล์ให้ตรง
- ทางเลือกที่ดีกว่าถ้าไม่ซับซ้อน: เก็บข้อมูลจังหวัด/อำเภอ/ตำบลเป็นไฟล์ static ใน `apps/web/public` แล้ว fetch จาก 'self' — ถ้าเลือกทางนี้ให้อธิบายเหตุผลใน PR
- เพิ่ม/แก้เทสต์ของ render-headers ให้ตรวจ directive ใหม่

### 2. ชื่อภาษาอังกฤษโผล่ในโหมดไทย (กลาง)

- `apps/web/src/pages/market/BrowsePage.tsx:164` ใช้ `type.name` → ใช้ `typeName(type, locale)` จาก `apps/web/src/pages/farms/labels.ts` (หรือย้าย helper ไปที่ใช้ร่วมกันได้ ถ้าจำเป็น)
- `apps/web/src/pages/shop/BrowsePage.tsx:180` และ `shop/SellPages.tsx:505` ใช้ `c.name` ของหมวดสินค้า → แสดงชื่อไทยเมื่อ locale = th (ตรวจว่า DTO มี `nameTh` หรือไม่ ถ้าไม่มีให้เสนอวิธีก่อนแก้ schema)
- การ์ด/หน้ารายละเอียดประกาศใช้ `animalTypeName` ที่ API snapshot ไว้ (`market/common.tsx:136`, `ListingDetailPage.tsx:137`, `ListingForm.tsx:194`, `OrderPage.tsx:180`) และชื่อสายพันธุ์อังกฤษ เช่น "Other animals · Rabbit netherland dwarf" → แสดงชื่อตาม locale ห้ามเปลี่ยนชื่อ field ใน DB โดยไม่ขออนุมัติ ถ้าต้องเพิ่ม `animalTypeNameTh`/`breedNameTh` ใน snapshot ให้ทำแบบ backward compatible (expand → migrate → contract) และเสนอแผนก่อน

### 3. น้ำหนักถูกปัดเหลือทศนิยม 1 ตำแหน่ง (กลาง)

- `apps/web/src/pages/farms/records/GrowthPage.tsx:18` `fmt(n, d = 1)` ทำให้ 1.85 → 1.9 และส่วนต่าง 0.25 → 0.3 ขณะที่ต่อวันคำนวณจากค่าจริง
- แสดงน้ำหนักและส่วนต่างตามความละเอียดที่บันทึกจริง (สูงสุด 2–3 ตำแหน่ง ตัดศูนย์ท้าย) ใช้ formatter ของ `@farmplus/i18n` ถ้ามี

### 4. ประวัติการแก้ไขแสดงชื่อฟิลด์ดิบ (กลาง)

- `apps/web/src/pages/farms/records/RecordHistoryPanel.tsx:59` แสดง `<code>{c.field}</code>: from → to` เช่น `amount: 123.45 → 150`
- แสดงป้ายชื่อฟิลด์ตามภาษา (ใช้ label เดียวกับฟอร์มใน `recordConfigs.ts`) และจัดรูปแบบค่าตามชนิด (เงิน วันที่ น้ำหนัก ตัวเลือก enum) — ถ้าไม่รู้จักฟิลด์ให้ fallback เป็นชื่อเดิม

### 5. ไม่มี UI เก็บถาวรฟาร์ม (กลาง)

- API มี `POST /api/v1/farms/:farmId/archive` แต่ไม่มีปุ่มในหน้าเว็บ
- เพิ่มปุ่ม "เก็บถาวรฟาร์ม" (เฉพาะผู้มีสิทธิ์ตาม farm-access) ในหน้าแก้ไขหรือข้อมูลฟาร์ม มี dialog ยืนยันแบบเดียวกับเก็บถาวรสัตว์ และ state หลังเก็บถาวร (อ่านอย่างเดียว / ซ่อนจากรายการปกติ) ใช้ `@farmplus/api-client`

### 6. แจ้งข้อจำกัดก่อนกรอกฟอร์ม (ต่ำ/UX)

- หน้าลงประกาศขายสำหรับผู้ที่ยังไม่ใช่ผู้ขายที่ได้รับอนุมัติ: ตอนนี้รู้หลังกดบันทึก ("เฉพาะผู้ขายที่ได้รับอนุมัติเท่านั้นที่ขายได้…") → แสดงแจ้งเตือนพร้อมลิงก์สมัครผู้ขายตั้งแต่เปิดหน้า และปิดปุ่มบันทึก
- /videos/upload และ /live/host เมื่อ `VIDEO_PROVIDER=none`: ตอนนี้แสดงฟอร์มเต็มแล้ว error หลังกด ("ยังไม่เปิดให้ใช้งานวิดีโอและไลฟ์") → ตรวจสถานะจาก API ที่มีอยู่ (ถ้าไม่มี endpoint ให้เสนอก่อน) แล้วแสดงข้อความแทนฟอร์ม

### 7. รูปแบบเงินไม่ตรงกัน (ต่ำ)

- หน้าบันทึกค่าใช้จ่ายแสดง "150.00 THB" (`rec.list.total`, ค่าในรายละเอียด, `recordConfigs.ts:688`) ขณะที่ส่วนอื่นใช้ "฿150.00" → ใช้ `formatBaht` จาก `@farmplus/shared-utils` ให้เหมือนกันทั้งระบบ (ป้าย "จำนวนเงิน (บาท)" เก็บไว้ได้)

### 8. เลขขั้นตอนซ้ำในฟอร์มตั้งค่าฟาร์ม (ต่ำ)

- `FarmFormPage.tsx:253` `<ol>` ใส่เลขให้อยู่แล้ว และข้อความ badge ก็มี "1." อีก → เห็นเป็น "1. 1. ข้อมูลฟาร์ม" เอาเลขซ้ำออกที่ใดที่หนึ่งโดยไม่เปลี่ยนหน้าตา badge

### 9. ไม่มีหน้า 404 (ต่ำ)

- `apps/web/src/main.tsx:118` `<Route path="*" element={<App />} />` ทำให้ URL ที่ไม่มีอยู่แสดงหน้าแรก → ทำหน้า "ไม่พบหน้านี้" ใช้ layout/คอมโพเนนต์เดิม มีลิงก์กลับหน้าแรก (ไทย/อังกฤษ)

### 10. placeholder ช่องค้นหาบนมือถือถูกตัด (ต่ำ)

- ที่ความกว้าง 375px placeholder ช่องค้นหาใน header เหลือ "ค้นห" → ใช้ placeholder สั้นลงบนจอแคบ (เช่น "ค้นหา…") โดยไม่เปลี่ยน layout ของ header

## นอกขอบเขต (ห้ามแก้ใน PR นี้ — ให้ระบุไว้ในรายงานว่ายังค้าง)

- หน้าแอดมิน ฟาร์ม / คำสั่งซื้อ / รายงาน ที่ยังเป็น placeholder
- ปัญหาวันที่ไทย/UTC (validation ใช้ `thaiToday` แต่ test helpers และบาง service ใช้ UTC) — เป็นงานแยก
- รูปเสีย (แก้แล้วด้วย WEB_MEDIA_HOSTS)

## การทดสอบ

- unit test ที่เกี่ยวข้องใน `apps/web` (render-headers, BrowsePage ตลาด/ร้านค้า, GrowthPage, RecordHistoryPanel, FarmFormPage, หน้า 404) และ `services/api` ถ้าแตะ API
- `npx tsc -p tsconfig.json --noEmit` ใน apps/web, `pnpm lint`, `pnpm format:check`
- ถ้าเพิ่ม/เปลี่ยน route ให้ regenerate QA snapshot ด้วย `UPDATE_QA_SNAPSHOTS=1` หลังตรวจสิทธิ์
- หลัง merge และ Release staging ให้ตรวจ: CSP มี frame-src openstreetmap และ connect-src ที่อยู่, เลือกจังหวัดได้และแผนที่ขึ้น, ชื่อไทยในตัวกรองตลาด/ร้านค้า, น้ำหนัก 1.85 แสดงตามจริง

## รายงานเมื่อเสร็จ (ตาม CLAUDE.md ข้อ 8)

สรุปการแก้ไขทีละข้อ, ไฟล์ที่แก้, รายละเอียดสำคัญ, เทสต์ที่รันและผล, สิ่งที่ยังค้าง/ข้อจำกัด และลิงก์ PR
