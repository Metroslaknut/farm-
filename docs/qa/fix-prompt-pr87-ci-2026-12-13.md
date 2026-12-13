# Fix prompt — ให้ CI ของ PR #87 ผ่าน (farm overview UI)

วันที่: 13 ธ.ค. 2026 · PR #87 `feat/farm-overview-ui` · commit `2c2ed1c` · CI run: https://github.com/Metroslaknut/farm-/actions/runs/49079092946
ทำตาม CLAUDE.md ทุกข้อ · แก้บน branch `feat/farm-overview-ui` เท่านั้น · ห้ามแก้ test ให้ผ่านโดยไม่แก้ต้นเหตุ ยกเว้นข้อที่ระบุว่าพฤติกรรมใหม่ถูกต้องและได้รับ approval

## ผล CI ปัจจุบัน

| Job                               | ผล                             |
| --------------------------------- | ------------------------------ |
| Secret scan                       | ผ่าน                           |
| Types, lint, format, tests, build | ไม่ผ่าน (lint 10 errors)       |
| Dependency audit                  | ไม่ผ่าน (postcss 4 advisories) |
| E2E                               | ไม่ผ่าน 10 / ผ่าน 67           |

## งาน 1 — Lint: ลบไฟล์ชั่วคราวที่ติด commit มา

- `e2e/.staging-qa-tmp.mjs` เป็นสคริปต์ QA ชั่วคราว (lint errors: `'document' is not defined`, `'Node'`, `'getComputedStyle'`, empty block ฯลฯ)
- **ลบออกจาก repo** (`git rm`) และเพิ่มใน `.gitignore`: `e2e/.staging-qa-tmp*` และ `.qa-tmp/`
- ตรวจว่าไม่มีไฟล์ชั่วคราวอื่นติดมา: `git diff --name-only origin/main...HEAD` แล้วดูไฟล์ขึ้นต้นด้วย `.` หรือมีคำว่า `tmp`/`scratch`
- รัน `pnpm lint` ให้ผ่าน

## งาน 2 — Dependency audit: อัปเกรด postcss

- FAIL: `postcss@8.5.6` ผ่าน `apps__web` — GHSA-qx2v-qp2m-jg93 (moderate), GHSA-6g55-p6wh-862q (high), GHSA-fxqj-rqcc-2cmp (moderate), GHSA-r28c-9q8g-f849 (high) เป็น runtime dependency ของเว็บ จึง**ยกเว้นไม่ได้**
- หาที่มา: `pnpm why postcss --filter @farmplus/web` (น่าจะมาจาก Tailwind/Vite)
- อัปเกรดเป็นเวอร์ชันที่แก้แล้ว (ดู "patched versions" ในแต่ละ advisory) ด้วยการอัปเดต dependency ตรง หรือใช้ `pnpm.overrides` ใน `package.json` ที่ root ถ้าเป็น transitive
- `pnpm install` → commit `pnpm-lock.yaml`
- ตรวจ: `pnpm qa:audit` ไม่มี FAIL, `pnpm --filter @farmplus/web build` ผ่าน, หน้าตาเว็บไม่เปลี่ยน (CSS ที่ build ออกมาเหมือนเดิม)
- ห้ามแตะ advisory ที่เป็น note/waived อยู่แล้ว

## งาน 3 — E2E 10 ข้อ

รันเฉพาะ spec ที่พัง: `cd e2e && E2E_CHROME=1 npx playwright test <spec>` และดู trace จาก artifact `e2e-traces` ของ run ข้างบนประกอบ

### 3.1 ปุ่ม "บัญชีของฉัน / My account" ซ้ำ 2 ปุ่ม (strict mode violation)

- test: `register-and-social.spec.ts:17` (สมัครด้วยอีเมล), `register-and-social.spec.ts:45` (Google mock), `tab-handoff.spec.ts:10`
- สาเหตุ: แถบมือถือใหม่ (farm name in the mobile bar) เพิ่มปุ่มบัญชีอีกปุ่ม ทำให้ `getByRole('button', { name: 'บัญชีของฉัน' })` เจอ 2 ปุ่ม
- แก้ที่ UI ไม่ใช่ที่ test:
  - ในแต่ละขนาดจอต้องมีปุ่มบัญชีที่**มองเห็นและอยู่ใน accessibility tree แค่ปุ่มเดียว** (ปุ่มที่ซ่อนตาม breakpoint ใช้ `display:none` / ไม่ render ไม่ใช่แค่ `visibility` หรือย้ายออกนอกจอ)
  - หรือรวมเป็น component เดียวที่จัดตำแหน่งด้วย CSS
- ตรวจด้วยว่าปุ่มอื่นในแถบมือถือไม่ซ้ำ (แจ้งเตือน, ข้อความ, เมนู)

### 3.2 URL หลังชำระเงิน

- test: `commerce-journey.spec.ts:11` บรรทัด 44 คาด `/market/orders/:id` แต่ได้ `/farms/orders/:id`
- หาว่า PR นี้เปลี่ยน redirect หลังจ่ายเงินที่ไหน (`market/checkout`)
  - **ถ้าไม่ได้ตั้งใจ:** คืนให้ไป `/market/orders/:id`
  - **ถ้าตั้งใจให้คำสั่งซื้ออยู่ใต้ `/farms/orders`:** ต้องขอ approval แล้ว (ก) เพิ่ม redirect จาก `/market/orders/:id` → `/farms/orders/:id` ให้ลิงก์เก่า/แจ้งเตือน/อีเมลไม่พัง (ข) แก้ลิงก์ทุกที่ให้ตรงกัน (ค) แก้ test พร้อมเหตุผลใน commit message
- ตรวจหน้าคำสั่งซื้อแสดง "Order FP-…" และยอดเงินถูกต้องเหมือนเดิม

### 3.3 หน้าแรกบนมือถือ: หัวข้อหมวดสินค้าไม่อยู่ในจอแรก

- test: `mobile-home-community.spec.ts:16` (375×812) บรรทัด 23: heading "Product categories|Browse by category" ต้อง `toBeInViewport()` แต่ได้ ratio 0
- สาเหตุน่าจะเป็นแถบ/การ์ดใหม่ที่ดันเนื้อหาลง
- แก้ layout มือถือให้ช่องค้นหาและหัวข้อหมวดสินค้าอยู่ในจอแรกตามเดิม (ลดความสูงส่วนบน/slider บน < 768px) ห้ามเปลี่ยน desktop

### 3.4 กล่อง tour บังช่องในหน้าตั้งค่าฟาร์ม (375px)

- test: `guided-tour-content.spec.ts:134` "th 375px › farm-setup follows the wizard": checkbox ใน `[data-tour="farm-animal-types"]` คลิกไม่ได้ เพราะ `div.tour-card--sheet` (`data-tour-id="farm-setup"`) บังอยู่
- แก้ตัว tour: เมื่อ step ชี้ช่องที่ต้องกรอก ให้ scroll ช่องนั้นให้อยู่เหนือ sheet (เผื่อความสูงของ sheet ด้วย `scroll-margin-bottom` หรือคำนวณจากความสูง sheet) หรือย้าย sheet ไปด้านบนเมื่อ target อยู่ครึ่งล่างของจอ
- ห้ามแก้ test ให้กด "ข้าม" แทน

### 3.5 Touch target เล็กกว่า 44px

- test: `touch-targets.spec.ts:53` พบ `button.inbox-link "2" 31px` ในหน้า `/`
- ขยาย `.inbox-link` (และปุ่มไอคอนอื่นในแถบเดียวกัน) ให้ ≥ 44×44px บน < 768px ด้วย padding/min-size โดยไม่เปลี่ยนขนาดไอคอน
- รัน test นี้ทั้งชุดอีกครั้ง เผื่อมีหน้าอื่นที่ใช้แถบเดียวกัน

### 3.6 แผนที่ error `Invalid LngLat object: (NaN, NaN)`

- เกิดใน log ของ e2e (iframe/embed OpenStreetMap) ตอนฟาร์มยังไม่มีพิกัด
- หา component แผนที่ในหน้า overview/ข้อมูลฟาร์ม: ถ้า lat/lng ไม่ใช่ตัวเลขจริง (`Number.isFinite`) **ไม่ต้อง render แผนที่** ให้แสดง "ยังไม่ระบุที่ตั้ง" + ปุ่มเพิ่มที่ตั้งแทน
- เพิ่ม unit test สำหรับกรณีไม่มีพิกัด

### 3.7 E2E ที่เหลือ (ข้อ 1–3 ใน log ที่ยังไม่ได้ระบุชื่อ)

- รันทั้งชุด `pnpm e2e` (E2E_CHROME=1) หลังแก้ 3.1–3.6 แล้วไล่แก้ที่เหลือด้วยหลักเดียวกัน: หาต้นเหตุจาก trace, แก้ที่ UI/logic, แก้ test เฉพาะเมื่อพฤติกรรมใหม่ตั้งใจและได้ approval
- ถ้าเจอ test ที่ผ่านบ้างไม่ผ่านบ้างซึ่งไม่เกี่ยวกับ PR นี้ ให้รันซ้ำ 3 ครั้งแล้วบันทึกไว้ในรายงาน ห้าม skip

## การตรวจรับ

- `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build`
- `pnpm qa:audit` ไม่มี FAIL
- `pnpm e2e` (E2E_CHROME=1) ผ่านครบ 77 ข้อ
- push แล้ว CI ของ PR #87 ต้องเขียวทั้ง 4 job
- แนบ screenshot มือถือ 375px ของหน้าแรกและหน้า overview ฟาร์ม (ก่อน/หลัง)
- รายงานตาม CLAUDE.md ข้อ 8: แต่ละข้อแก้อย่างไร, ไฟล์ที่แก้, test ที่รันพร้อมผลจริง, ข้อที่แก้ test (ถ้ามี) พร้อมเหตุผล
- แยก commit ตามงาน: (1) ลบไฟล์ชั่วคราว (2) postcss (3) ปุ่มบัญชีซ้ำ (4) URL คำสั่งซื้อ (5) layout หน้าแรกมือถือ + touch target (6) tour sheet (7) แผนที่ไม่มีพิกัด
