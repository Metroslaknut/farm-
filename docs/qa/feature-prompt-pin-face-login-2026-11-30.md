# Feature prompt — เข้าสู่ระบบบนมือถือด้วย PIN 6 หลัก และสแกนใบหน้า

วันที่: 30 พ.ย. 2026 · repo: farm+ · ทำตาม CLAUDE.md ทุกข้อ
ขอบเขตหลัก: **แอป Expo (`apps/mobile`)** · ส่วนเว็บบนมือถือ (`apps/web`) เป็น phase 2 (ใช้ passkey ดูข้อ 5)

## 0. ก่อนเริ่ม (บังคับ)

1. อ่าน `docs/architecture/auth.md` (sessions, refresh rotation, MFA แอดมิน, abuse protection, tab hand-off), `docs/architecture/mobile.md`, `docs/ops/environments.md`
2. อ่าน code:
   - แอป: `apps/mobile/src/auth/*` (`token-storage.ts`, `session-manager.ts`, `AuthProvider.tsx`, `RequireAuth.tsx`), `app/(auth)/sign-in.tsx`, `app/(tabs)/profile.tsx`, `app.config.ts`
   - API: routes `/auth/*` (login, refresh, sessions, MFA), `src/lib/password.ts` (scrypt), rate limiter (`middleware/rate-limit.ts`), `toPublicUser`, audit
   - Shared: `packages/validation`, `packages/api-client`, `packages/shared-types`
3. **เสนอแผนและรอ approval ก่อนลงมือ** เพราะเป็นงานด้าน authentication (มี model/route ใหม่และ dependency ใหม่ `expo-local-authentication`) แผนต้องมี threat model สั้นๆ ตามข้อ 2

## 1. หลักการ (ต้องเป็นแบบนี้)

PIN และการสแกนใบหน้า**ไม่ใช่รหัสผ่านใหม่** แต่เป็นการ **"ปลดล็อกด่วน" (quick unlock) ของเครื่องที่ผูกไว้แล้ว**

- เปิดใช้ได้หลังจาก login ด้วยวิธีปกติ (รหัสผ่านหรือ Google) บนเครื่องนั้นแล้วเท่านั้น
- ใช้ได้เฉพาะบนเครื่องที่ลงทะเบียนไว้ (device-bound) PIN อย่างเดียวจากเครื่องอื่นใช้ไม่ได้
- **ข้อมูลใบหน้าไม่ออกจากเครื่อง:** ใช้ Face ID / Touch ID / Android BiometricPrompt ของระบบผ่าน `expo-local-authentication` ระบบเห็นแค่ผล "ผ่าน/ไม่ผ่าน" และ API ไม่เก็บหรือรับข้อมูล biometric ใดๆ (สำคัญต่อ PDPA เพราะข้อมูลชีวภาพเป็นข้อมูลอ่อนไหว)
- ลืม PIN หรือสแกนไม่ผ่าน → กลับไปใช้รหัสผ่านหรือ Google ได้เสมอ
- **แอดมิน:** quick unlock ห้ามข้าม MFA สิทธิ์แอดมินยังถูกระงับจนกว่าจะยืนยัน TOTP ตามกฎเดิม
- การกระทำสำคัญ (เปลี่ยนรหัสผ่าน/อีเมล/เบอร์, ปิด MFA, ถอนเงินจากกระเป๋า, เปลี่ยนบัญชีธนาคาร) ต้องยืนยันด้วยรหัสผ่าน ใช้ PIN หรือใบหน้าแทนไม่ได้

## 2. การออกแบบ (เสนอ)

### 2.1 ลงทะเบียนเครื่อง (หลัง login ปกติ)

1. แอปสร้าง `deviceSecret` แบบสุ่ม 32 bytes (`expo-crypto`) และ `deviceId` (UUID)
2. ผู้ใช้ตั้ง PIN 6 หลัก (กรอก 2 ครั้ง) แล้วเลือกได้ว่าจะเปิด "สแกนใบหน้า/ลายนิ้วมือ" ด้วยหรือไม่
3. แอปเรียก `POST /auth/devices` (ต้องมี session ที่ยังใช้งานได้ + ยืนยันรหัสผ่านอีกครั้ง หรือเพิ่ง login ภายใน 5 นาที) ส่ง `deviceId`, `deviceSecret`, `pin`, ชื่อเครื่อง และ platform
4. API เก็บใน collection ใหม่ `user_devices`:
   - `userId`, `deviceId`
   - `secretHash` (SHA-256 ของ deviceSecret)
   - `pinHash` (scrypt + salt ผ่าน `lib/password.ts`)
   - `biometricEnabled`, `failedAttempts`, `lockedUntil`, `lastUsedAt`, `revokedAt`, `createdAt`, `name`, `platform`
   - index unique `(userId, deviceId)` และจำกัดไม่เกิน 5 เครื่องต่อผู้ใช้
   - **ไม่เก็บ PIN หรือ deviceSecret แบบอ่านได้**
5. แอปเก็บ `deviceSecret` ใน SecureStore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`)
   - ถ้าเปิดสแกนใบหน้า ให้เก็บอีกชุด (key แยก) ด้วย `requireAuthentication: true` เพื่อให้ระบบปฏิบัติการบังคับสแกนก่อนอ่าน
   - ถ้าผู้ใช้เพิ่ม/ลบใบหน้าในเครื่อง key จะใช้ไม่ได้ ให้กลับไปขอ PIN
   - **ห้ามเก็บ PIN ในเครื่อง**

### 2.2 เข้าสู่ระบบ

- **ด้วย PIN:** หน้าจอ PIN (แป้นตัวเลข 6 ช่อง) → `POST /auth/device-login` ส่ง `{ deviceId, deviceSecret, pin }` → API ตรวจ secret (constant-time) + PIN → ออก session ใหม่ (access + refresh) แบบเดียวกับ login ปกติ
- **ด้วยใบหน้า:** แอปเรียก `LocalAuthentication.authenticateAsync` เพื่ออ่าน deviceSecret ที่ถูกล็อกด้วย biometric → `POST /auth/device-login` ส่ง `{ deviceId, deviceSecret, method: 'biometric' }` (ไม่ต้องใช้ PIN) → API ยอมรับเฉพาะเครื่องที่ `biometricEnabled` เป็นจริง
- **ข้อพิจารณา:** ทางเลือกที่ปลอดภัยกว่าคือ challenge–response ด้วย key pair ใน Secure Enclave/Keystore แต่ต้องใช้ native module ที่ Expo Go ไม่มี ให้ระบุข้อดีข้อเสียในแผน แล้วเริ่มจากแบบ secret + server-side PIN ก่อน

### 2.3 กันการเดา PIN (ทำฝั่ง server)

- PIN ผิด 5 ครั้งติด → ล็อกเครื่องนั้น 15 นาที; ผิดรวม 10 ครั้ง → ปิด quick unlock ของเครื่อง (`revokedAt`) ต้อง login ด้วยรหัสผ่านแล้วตั้ง PIN ใหม่
- Rate limit แยกต่อ IP และต่อ device (ไม่ใช้ร่วมกับ password login — บทเรียนจากข้อค้าง #13)
- ห้าม PIN ที่เดาง่าย: เลขเรียง (123456/654321), เลขซ้ำ (000000/111111), และวันเกิดของผู้ใช้ถ้ามีข้อมูล
- Error ทั่วไป `INVALID_CREDENTIALS` ไม่บอกว่าผิดที่ secret หรือ PIN; แจ้งจำนวนครั้งที่เหลือเฉพาะเมื่อ secret ถูกต้อง
- ถ้าบัญชีถูกระงับ, เปลี่ยนรหัสผ่าน หรือกด "ออกจากระบบทุกเครื่อง" → revoke ทุก `user_devices`

### 2.4 จัดการเครื่อง

- `GET /auth/devices` (รายการเครื่องของฉัน), `DELETE /auth/devices/:id`, `PATCH /auth/devices/:id` (เปลี่ยน PIN ต้องใส่ PIN เดิมหรือรหัสผ่าน; เปิด/ปิดสแกนใบหน้า)
- ทุก route ตรวจ BOLA (แก้ได้เฉพาะเครื่องของตัวเอง)
- Audit: `auth.device_registered`, `auth.device_login` (method, success/fail), `auth.device_locked`, `auth.device_revoked` ห้ามใส่ PIN/secret ใน audit หรือ log
- เพิ่ม route ใน QA snapshot (`UPDATE_QA_SNAPSHOTS=1` หลังรีวิวสิทธิ์) และใส่ `/auth/device-login` ใน `authz-allowlists.ts` พร้อมเหตุผล (เป็น public route)

## 3. UX ในแอป

- **หลัง login สำเร็จครั้งแรก:** แสดง popup "เข้าสู่ระบบเร็วขึ้นครั้งหน้า" มีปุ่ม [ตั้ง PIN 6 หลัก] [เปิดสแกนใบหน้า] [ไว้ทีหลัง] (ถามครั้งเดียว ไม่ถามซ้ำทุกครั้ง)
- **เปิดแอปครั้งต่อไป:**
  - ถ้าเปิดสแกนใบหน้าไว้ → เรียกสแกนอัตโนมัติ
  - ถ้าไม่ผ่านหรือกดยกเลิก → แสดงแป้น PIN
  - มีลิงก์ "ใช้รหัสผ่านแทน" และ "ลืม PIN?" (ล้างข้อมูลในเครื่องแล้วไปหน้า login)
- **หน้า PIN:**
  - จุด 6 จุด และแป้นตัวเลขขนาดใหญ่ (≥ 64dp) มีปุ่มลบและปุ่มสแกนใบหน้า
  - สั่นเบาๆ และเขย่าจุดเมื่อผิด, แสดง "เหลืออีก N ครั้ง"
  - ไม่แสดงเลขที่กด และอ่านด้วย screen reader ได้ ("กรอกแล้ว 3 จาก 6 หลัก")
- **ชื่อเรียกตามเครื่อง:** "Face ID" (iOS ที่รองรับ), "Touch ID", "ลายนิ้วมือ/ใบหน้า" (Android) ใช้ `supportedAuthenticationTypesAsync` ถ้าเครื่องไม่รองรับหรือยังไม่ได้ตั้งค่าในเครื่อง ให้ซ่อนตัวเลือกและบอกเหตุผล
- **ล็อกเมื่อกลับเข้าแอป:** ถ้าแอปอยู่เบื้องหลังเกิน N นาที (ค่าเริ่มต้น 5 นาที, ตั้งค่าได้: ทันที/1/5/15 นาที/ไม่ล็อก) ให้ขอ PIN/ใบหน้าใหม่ แค่ปลดล็อกในเครื่องโดยไม่ต้องสร้าง session ใหม่
- **หน้า โปรไฟล์ → ความปลอดภัย:**
  - เปิด/ปิด PIN, เปลี่ยน PIN, เปิด/ปิดสแกนใบหน้า, เวลาล็อกอัตโนมัติ
  - รายการเครื่องที่ลงทะเบียนพร้อมปุ่มลบ
  - ปุ่ม "ออกจากระบบทุกเครื่อง"
- **Permission:** iOS ต้องมี `NSFaceIDUsageDescription` (ข้อความไทย/อังกฤษ เช่น "ใช้ Face ID เพื่อเข้าสู่ระบบ FARM+ อย่างรวดเร็ว") ใน `app.config.ts` (plugin `expo-local-authentication`)
  - หมายเหตุ: Face ID **ทดสอบใน Expo Go ไม่ได้เต็มที่** ต้องใช้ development build (`npx expo run:ios`) หรือ Simulator → Features → Face ID → Enrolled/Matching Face
- **i18n:** ข้อความใหม่ทั้งหมดอยู่ใน `apps/mobile/src/i18n` ทั้ง TH/EN

## 4. ข้อห้าม

- ห้ามเก็บ PIN หรือข้อมูลใบหน้าในเครื่องหรือบน server แบบอ่านได้ และห้าม log
- ห้ามใช้ quick unlock แทน MFA ของแอดมิน หรือแทนการยืนยันรหัสผ่านสำหรับการกระทำสำคัญ
- ห้ามแก้ flow login/refresh เดิมจนกระทบเว็บ (backward compatible)
- ห้ามติดตั้ง dependency อื่นนอกจาก `expo-local-authentication` โดยไม่ขอ
- ห้ามรัน test กับ Atlas

## 5. Phase 2 — เว็บบนมือถือ (ขอ approval แยก)

- เว็บ**ไม่ควร**ใช้ PIN แบบเดียวกับแอป (เก็บ secret ใน browser ได้ไม่ปลอดภัยเท่า)
- ให้ใช้ **Passkey (WebAuthn)** ซึ่งให้สแกนใบหน้า/ลายนิ้วมือ หรือใช้ PIN ของเครื่องได้เองผ่านระบบปฏิบัติการ
- เสนอ library (เช่น `@simplewebauthn/server` + `browser`), collection `webauthn_credentials`, RP ID ตามโดเมน staging/production, และปรับ CSP
- ปุ่ม "เข้าสู่ระบบด้วย Passkey" ในหน้า login และ "เพิ่ม Passkey" ในหน้าความปลอดภัย

## 6. Test และการตรวจรับ

- **API (vitest + mongodb-memory-server):**
  - ลงทะเบียนเครื่องต้องมี session + ยืนยันตัวตนล่าสุด
  - device-login: PIN ถูก ผ่าน / ผิด → นับครั้ง → ล็อก 15 นาที → revoke เมื่อผิดครบ 10 ครั้ง
  - secret ผิด ได้ `INVALID_CREDENTIALS` และไม่นับ PIN
  - ใช้ biometric กับเครื่องที่ไม่ได้เปิดใช้ ได้ 401
  - เปลี่ยนรหัสผ่าน/ระงับบัญชี/ออกจากระบบทุกเครื่อง แล้วเครื่องทั้งหมดถูก revoke
  - แอดมินยังถูกระงับสิทธิ์จนกว่าจะยืนยัน MFA
  - BOLA: แก้/ลบเครื่องของคนอื่น ได้ 404
  - response/audit ไม่มี PIN/secret/hash
  - rate limit แยกจาก password login
- **Mobile (vitest):**
  - ตรวจ PIN ที่เดาง่าย, หน้าจอ PIN (กรอก/ลบ/ผิด/ล็อก)
  - ลำดับใบหน้า → PIN → รหัสผ่าน
  - ล็อกเมื่อกลับจากเบื้องหลัง
  - SecureStore ใช้ `WHEN_UNLOCKED_THIS_DEVICE_ONLY` และ `requireAuthentication`
  - mock `expo-local-authentication` ทั้งกรณีไม่รองรับ/ยังไม่ตั้งค่า/ยกเลิก
- **ทดสอบมือ:** iOS Simulator (Face ID enrolled/matching/non-matching) และ Android emulator (fingerprint) ผ่าน development build
- `pnpm typecheck && pnpm lint && pnpm format:check` + test เฉพาะส่วนที่แก้
- อัปเดต `docs/architecture/auth.md` (หัวข้อ Device quick unlock + threat model), `mobile.md`, `.env.example` (ถ้ามีค่าตั้งค่าใหม่ เช่น จำนวนครั้ง/เวลาล็อก) และคู่มือ /help "เข้าสู่ระบบด้วย PIN หรือสแกนใบหน้า"
- รายงานตาม CLAUDE.md ข้อ 8 และแยก PR: (1) API + model + test (2) แอป: ตั้ง PIN/เข้าสู่ระบบด้วย PIN (3) แอป: สแกนใบหน้า + ล็อกอัตโนมัติ + หน้าความปลอดภัย (4) [phase 2] Passkey บนเว็บ
