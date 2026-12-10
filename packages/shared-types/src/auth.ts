import type { UserStatus } from './rbac';

export interface PublicUser {
  id: string;
  email?: string;
  phone?: string;
  displayName: string;
  avatarUrl?: string;
  locale?: string;
  status: UserStatus;
  emailVerified: boolean;
  phoneVerified: boolean;
  mfaEnabled: boolean;
  /** Role keys currently assigned to the user. */
  roles: string[];
  createdAt: string;
}

export interface AuthTokens {
  tokenType: 'Bearer';
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  /** Opaque, single-use; rotated on every refresh. */
  refreshToken: string;
}

export interface AuthenticatedResponse {
  status: 'authenticated';
  user: PublicUser;
  tokens: AuthTokens;
}

export interface MfaRequiredResponse {
  status: 'mfa_required';
  /** Short-lived token to be exchanged with a TOTP/recovery code. */
  mfaToken: string;
}

export type LoginResponse = AuthenticatedResponse | MfaRequiredResponse;

export interface SessionInfo {
  id: string;
  current: boolean;
  mfaVerified: boolean;
  userAgent?: string;
  ip?: string;
  createdAt: string;
  lastUsedAt: string;
}

export interface MyAccessResponse {
  user: PublicUser;
  permissions: string[];
  /** True when MFA-protected permissions are being withheld for this session. */
  mfaRequired: boolean;
}

export interface MfaSetupResponse {
  secret: string;
  otpauthUrl: string;
}

export interface MfaEnableResponse {
  recoveryCodes: string[];
}

export interface RoleSummary {
  /** Present on admin role endpoints. */
  id?: string;
  key: string;
  name: string;
  description: string;
  isSystem: boolean;
  requiresMfa: boolean;
  permissions: string[];
}

export interface PermissionSummary {
  key: string;
  description: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string | null;
  actor?: { displayName: string; email?: string };
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/**
 * Device quick unlock (mobile app): a 6-digit PIN or the phone's own Face ID / fingerprint unlocks a device that was
 * registered after a normal sign-in. Not a password: it only works on that device, and biometric data never leaves it.
 */
export const DEVICE_UNLOCK = {
  pinLength: 6,
  /** Active registered devices per account. */
  maxDevices: 5,
  /** Consecutive wrong PINs before the device is locked for `lockMinutes`. */
  lockAfter: 5,
  lockMinutes: 15,
  /** Wrong PINs in total (since the last success) before quick unlock is switched off on that device. */
  revokeAfter: 10,
  /** Registering a device needs a sign-in (password, Google, …) at most this old, or the password again. */
  recentSignInMinutes: 5,
} as const;

export type DevicePlatform = 'ios' | 'android';

export interface DeviceDTO {
  id: string;
  name: string;
  platform: DevicePlatform;
  biometricEnabled: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  /** Set while the device is locked after too many wrong PINs. */
  lockedUntil: string | null;
  /** The device making this request. */
  current: boolean;
}

/** Passkeys (WebAuthn) on the web: at most this many per account. */
export const PASSKEY_LIMIT = 10;

export interface PasskeyDTO {
  id: string;
  name: string;
  /** Synced through a password manager (iCloud Keychain, Google…) rather than tied to one security key. */
  synced: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}
