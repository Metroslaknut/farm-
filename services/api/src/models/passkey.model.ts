import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/**
 * A passkey (WebAuthn credential) of a user, for signing in on the web. Only the public key is kept: the private key
 * never leaves the person's device or password manager. See docs/architecture/auth.md, "Passkeys".
 */
export interface PasskeyAttrs {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  /** base64url credential id, as the authenticator reports it. */
  credentialId: string;
  /** base64url COSE public key. */
  publicKey: string;
  /** Signature counter (0 for many passkeys); a counter that goes backwards means a cloned authenticator. */
  counter: number;
  transports: string[];
  /** 'multiDevice' = synced (iCloud Keychain, Google Password Manager…); 'singleDevice' = a hardware key. */
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  name: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}
export type PasskeyDoc = HydratedDocument<PasskeyAttrs>;

const passkeySchema = new Schema<PasskeyAttrs>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    credentialId: { type: String, required: true, unique: true, maxlength: 1024 },
    publicKey: { type: String, required: true, maxlength: 4096 },
    counter: { type: Number, default: 0 },
    transports: { type: [String], default: [] },
    deviceType: { type: String, enum: ['singleDevice', 'multiDevice'], required: true },
    backedUp: { type: Boolean, default: false },
    name: { type: String, required: true, maxlength: 60 },
    createdAt: { type: Date, default: Date.now },
    lastUsedAt: { type: Date, default: null },
  },
  { collection: 'webauthn_credentials' },
);
export const Passkey = model<PasskeyAttrs>('Passkey', passkeySchema);

/** A one-time WebAuthn challenge (5 minutes), bound to its purpose and, for adding a passkey, to the user. */
export interface PasskeyChallengeAttrs {
  _id: Types.ObjectId;
  challenge: string;
  purpose: 'register' | 'login';
  userId: Types.ObjectId | null;
  expiresAt: Date;
}
const passkeyChallengeSchema = new Schema<PasskeyChallengeAttrs>(
  {
    challenge: { type: String, required: true },
    purpose: { type: String, enum: ['register', 'login'], required: true },
    userId: { type: Schema.Types.ObjectId, default: null },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { collection: 'webauthn_challenges' },
);
export const PasskeyChallenge = model<PasskeyChallengeAttrs>(
  'PasskeyChallenge',
  passkeyChallengeSchema,
);
