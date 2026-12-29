import { z } from 'zod';
import { PERMISSION_KEYS, PROFILE_LIMITS, USER_STATUSES } from '@farmplus/shared-types';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
/** E.164, e.g. +66812345678. Clients must normalise before sending. */
const phone = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, 'Phone must be in E.164 format');
/** NIST-style: length over composition rules. */
export const passwordSchema = z.string().min(10, 'At least 10 characters').max(128);
const otpCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Must be a 6-digit code');
const roleKey = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);

export const registerSchema = z
  .object({
    email: email.optional(),
    phone: phone.optional(),
    password: passwordSchema,
    displayName: z.string().trim().min(1).max(PROFILE_LIMITS.displayName),
  })
  .strict()
  .refine((v) => v.email || v.phone, {
    message: 'Provide an email or a phone number',
    path: ['email'],
  });

export const loginSchema = z
  .object({
    identifier: z.string().trim().min(3).max(254),
    password: z.string().min(1).max(128),
    /** Accepted and dropped: a verification code sent here is never checked. It belongs to `/auth/mfa/verify`. */
    code: z.unknown().optional(),
  })
  .strict()
  .transform(({ identifier, password }) => ({ identifier, password }));

export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) }).strict();

export const mfaVerifySchema = z
  .object({
    mfaToken: z.string().min(20).max(2000),
    code: z.string().trim().min(6).max(20),
  })
  .strict();

export const mfaCodeSchema = z.object({ code: otpCode }).strict();
export const mfaDisableSchema = z
  .object({ password: z.string().min(1).max(128), code: z.string().trim().min(6).max(20) })
  .strict();

export const forgotPasswordSchema = z
  .object({ identifier: z.string().trim().min(3).max(254) })
  .strict();
export const resetPasswordSchema = z
  .object({ token: z.string().min(20).max(200), newPassword: passwordSchema })
  .strict();
export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema })
  .strict();

export const resendVerificationSchema = z
  .object({ identifier: z.string().trim().min(3).max(254) })
  .strict();
export const verifyEmailConfirmSchema = z.object({ token: z.string().min(20).max(200) }).strict();
export const verifyPhoneConfirmSchema = z.object({ phone, code: otpCode }).strict();

export const updateProfileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(PROFILE_LIMITS.displayName).optional(),
    avatarUrl: z
      .url({ protocol: /^https$/ })
      .max(500)
      .nullable()
      .optional(),
    locale: z
      .string()
      .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });

export const setUserStatusSchema = z
  .object({
    status: z.enum(
      USER_STATUSES.filter((s) => s !== 'pending_verification') as [
        'active',
        'suspended',
        'deactivated',
      ],
    ),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const assignRoleSchema = z.object({ roleKey }).strict();
export const setRolePermissionsSchema = z
  .object({ permissions: z.array(z.enum(PERMISSION_KEYS)).max(PERMISSION_KEYS.length) })
  .strict();

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
});

// ---- social sign-in (Google / Facebook)
/** base64url(SHA-256(verifier)) — exactly 43 characters. */
const pkceChallenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid challenge');
export const oauthStartQuerySchema = z
  // Compared exactly against OAUTH_RETURN_URLS by the API (web https URL or the app's farmplus:// deep link).
  .object({ returnTo: z.string().min(1).max(500), challenge: pkceChallenge })
  .strict();
/** Providers add their own parameters (scope, authuser, …): only these three are read. */
export const oauthCallbackQuerySchema = z.object({
  state: z.string().max(200).optional(),
  code: z.string().max(4000).optional(),
  error: z.string().max(200).optional(),
});
export const oauthExchangeSchema = z
  .object({
    ticket: z.string().min(20).max(200),
    /** The PKCE-style verifier the client generated before starting (43–128 base64url characters). */
    verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/, 'Invalid verifier'),
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

// --- Device quick unlock (mobile app) --------------------------------------------------------------------------

const deviceId = z.string().regex(/^[0-9a-f]{24}$/, 'Invalid id');
/** 32 random bytes generated on the device, base64url (43 characters). Never stored readable on the server. */
const deviceSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid device key');
const pinFormat = z.string().regex(/^\d{6}$/, 'The PIN must be 6 digits');

/**
 * PINs anyone would try first: one digit repeated (000000), runs up or down (123456, 654321, 901234), and two- or
 * three-digit patterns repeated (121212, 123123).
 */
export function isWeakPin(pin: string): boolean {
  if (!/^\d{6}$/.test(pin)) return true;
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => (x - d[i]! + 10) % 10);
  if (steps.every((s) => s === steps[0]) && [0, 1, 9].includes(steps[0]!)) return true;
  return pin === pin.slice(0, 2).repeat(3) || pin === pin.slice(0, 3).repeat(2);
}
const newPin = pinFormat.refine((v) => !isWeakPin(v), 'This PIN is too easy to guess');

export const registerDeviceSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    platform: z.enum(['ios', 'android']),
    /** Sent with the PIN when unlocking with the PIN. */
    pinSecret: deviceSecret,
    pin: newPin,
    /** Kept on the device behind Face ID / fingerprint; present only when the user turns that on. */
    biometricSecret: deviceSecret.optional(),
    /** Needed when the session was not signed in within the last few minutes. */
    password: z.string().min(1).max(128).optional(),
  })
  .strict()
  .refine((v) => v.biometricSecret !== v.pinSecret, {
    message: 'Use a different key for Face ID',
    path: ['biometricSecret'],
  });

export const deviceLoginSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('pin'), deviceId, secret: deviceSecret, pin: pinFormat }).strict(),
  z.object({ method: z.literal('biometric'), deviceId, secret: deviceSecret }).strict(),
]);

/** Unlocking the app again after time in the background (signed in already; no new session). */
export const verifyDevicePinSchema = z.object({ secret: deviceSecret, pin: pinFormat }).strict();

export const updateDeviceSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    newPin: newPin.optional(),
    /** A new key turns Face ID / fingerprint on (or replaces it); null turns it off. */
    biometricSecret: deviceSecret.nullable().optional(),
    /** Changing the PIN or turning Face ID on needs the current PIN or the password. */
    currentPin: pinFormat.optional(),
    password: z.string().min(1).max(128).optional(),
  })
  .strict()
  .refine(
    (v) => v.name !== undefined || v.newPin !== undefined || v.biometricSecret !== undefined,
    {
      message: 'Nothing to change',
    },
  );

export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;
export type DeviceLoginInput = z.infer<typeof deviceLoginSchema>;
export type UpdateDeviceInput = z.infer<typeof updateDeviceSchema>;

// --- Passkeys (WebAuthn, web) ------------------------------------------------------------------------------------

const b64url = (max: number) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/, 'Invalid passkey data')
    .min(1)
    .max(max);
const challengeId = z.string().regex(/^[0-9a-f]{24}$/, 'Invalid id');
const passkeyTransports = z.array(z.string().regex(/^[a-z-]{1,20}$/)).max(10);

/** The browser's `startRegistration` result (SimpleWebAuthn RegistrationResponseJSON). */
export const passkeyRegisterSchema = z
  .object({
    challengeId,
    name: z.string().trim().min(1).max(60).optional(),
    password: z.string().min(1).max(128).optional(),
    credential: z
      .object({
        id: b64url(1024),
        rawId: b64url(1024),
        type: z.literal('public-key'),
        authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
        clientExtensionResults: z.record(z.string(), z.unknown()),
        response: z
          .object({
            clientDataJSON: b64url(4096),
            attestationObject: b64url(16384),
            authenticatorData: b64url(4096).optional(),
            transports: passkeyTransports.optional(),
            publicKeyAlgorithm: z.number().int().optional(),
            publicKey: b64url(4096).optional(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

/** Asking to add a passkey: the password again when the sign-in is not recent. */
export const passkeyRegisterOptionsSchema = z
  .object({ password: z.string().min(1).max(128).optional() })
  .strict();

/** The browser's `startAuthentication` result (SimpleWebAuthn AuthenticationResponseJSON). */
export const passkeyLoginSchema = z
  .object({
    challengeId,
    credential: z
      .object({
        id: b64url(1024),
        rawId: b64url(1024),
        type: z.literal('public-key'),
        authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
        clientExtensionResults: z.record(z.string(), z.unknown()),
        response: z
          .object({
            clientDataJSON: b64url(4096),
            authenticatorData: b64url(4096),
            signature: b64url(1024),
            userHandle: b64url(512).optional(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

export type PasskeyRegisterInput = z.infer<typeof passkeyRegisterSchema>;
export type PasskeyLoginInput = z.infer<typeof passkeyLoginSchema>;
