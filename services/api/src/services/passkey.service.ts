import type { ApiEnv } from '@farmplus/config/server';
import { PASSKEY_LIMIT, type LoginResponse, type PasskeyDTO } from '@farmplus/shared-types';
import type { PasskeyLoginInput, PasskeyRegisterInput } from '@farmplus/validation';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransportFuture,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import { isoBase64URL, isoUint8Array } from '@simplewebauthn/server/helpers';
import type { Types } from 'mongoose';
import type { Actor, RequestMeta } from '../context';
import { HttpError, conflict, forbidden, notFound, unauthorized } from '../lib/errors';
import { verifyPassword } from '../lib/password';
import { Passkey, PasskeyChallenge, Session, User, type PasskeyDoc } from '../models';
import { recordAudit } from './audit.service';
import type { AuthService } from './auth.service';
import { isRecentSignIn } from './session.service';

/**
 * Passkeys (WebAuthn) for signing in on the web: the browser or phone keeps the private key (Face ID, fingerprint or
 * the device PIN unlock it); the server keeps the public key only. Design: docs/architecture/auth.md, "Passkeys".
 *
 * - Challenges are random, stored server-side, single-use and short-lived; a registration challenge is bound to the
 *   signed-in user.
 * - User verification is required (not just presence), so a passkey sign-in is a real sign-in; MFA still applies to
 *   accounts that have it (a passkey stands in for the password only).
 * - Origins and RP ID come from WEBAUTHN_ORIGINS / WEBAUTHN_RP_ID (default: CORS_ORIGINS and its first host);
 *   development without origins accepts localhost only.
 */
const CHALLENGE_MS = 5 * 60_000;
const LOCALHOST = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const INVALID = () => unauthorized('Invalid credentials', 'INVALID_CREDENTIALS');
const FAILED = () => new HttpError(400, 'PASSKEY_FAILED', 'The passkey could not be verified');

interface RelyingParty {
  origins: string[];
  rpID: string;
}

function toDTO(p: PasskeyDoc): PasskeyDTO {
  return {
    id: String(p._id),
    name: p.name,
    synced: p.deviceType === 'multiDevice' && p.backedUp,
    createdAt: p.createdAt.toISOString(),
    lastUsedAt: p.lastUsedAt ? p.lastUsedAt.toISOString() : null,
  };
}

export class PasskeyService {
  constructor(
    private readonly env: ApiEnv,
    private readonly auth: AuthService,
  ) {}

  /** Where passkeys may be used. A site that is not set up for them gets 403 (not a server error). */
  relyingParty(requestOrigin: string | undefined): RelyingParty {
    const configured = this.env.WEBAUTHN_ORIGINS.length
      ? this.env.WEBAUTHN_ORIGINS
      : this.env.CORS_ORIGINS;
    if (configured.length) {
      const rpID = this.env.WEBAUTHN_RP_ID ?? new URL(configured[0]!).hostname;
      return { origins: configured, rpID };
    }
    // Development and tests (the web dev server proxies /api, so no CORS origins are set): localhost only.
    if (this.env.NODE_ENV !== 'production' && requestOrigin && LOCALHOST.test(requestOrigin))
      return { origins: [requestOrigin], rpID: new URL(requestOrigin).hostname };
    throw forbidden('Passkeys are not available on this site', 'PASSKEYS_NOT_AVAILABLE');
  }

  private async challenge(
    challenge: string,
    purpose: 'register' | 'login',
    userId: string | null,
  ): Promise<string> {
    const doc = await PasskeyChallenge.create({
      challenge,
      purpose,
      userId,
      expiresAt: new Date(Date.now() + CHALLENGE_MS),
    });
    return String(doc._id);
  }

  /** Takes a challenge once: a second use, an expired one or someone else's is refused. */
  private async takeChallenge(
    id: string,
    purpose: 'register' | 'login',
    userId: string | null,
  ): Promise<string | null> {
    const doc = await PasskeyChallenge.findOneAndDelete({
      _id: id,
      purpose,
      userId,
      expiresAt: { $gt: new Date() },
    });
    return doc?.challenge ?? null;
  }

  // ---- adding a passkey (signed in) ----

  async registrationOptions(
    actor: Actor,
    input: { password?: string | undefined },
    origin: string | undefined,
  ): Promise<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON }> {
    const rp = this.relyingParty(origin);
    const [session, user, existing] = await Promise.all([
      Session.findOne({ _id: actor.sessionId, userId: actor.userId, revokedAt: null }),
      User.findById(actor.userId),
      Passkey.find({ userId: actor.userId }).select('credentialId transports'),
    ]);
    if (!session || !user) throw unauthorized();
    if (input.password !== undefined) {
      if (!(await verifyPassword(input.password, user.passwordHash)))
        throw unauthorized('The password is incorrect', 'INVALID_CREDENTIALS');
    } else if (!isRecentSignIn(session)) {
      throw forbidden('Sign in again to add a passkey', 'RECENT_SIGN_IN_REQUIRED');
    }
    if (existing.length >= PASSKEY_LIMIT) throw conflict('Too many passkeys', 'PASSKEY_LIMIT');
    const options = await generateRegistrationOptions({
      rpName: 'FARM+',
      rpID: rp.rpID,
      userName: user.email ?? user.phone ?? String(user._id),
      userDisplayName: user.displayName,
      userID: isoUint8Array.fromUTF8String(String(user._id)),
      attestationType: 'none',
      // A passkey (discoverable), unlocked by Face ID, fingerprint or the device PIN.
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: existing.map((p) => ({
        id: p.credentialId,
        transports: p.transports as AuthenticatorTransportFuture[],
      })),
    });
    return {
      challengeId: await this.challenge(options.challenge, 'register', actor.userId),
      options,
    };
  }

  async register(
    actor: Actor,
    input: PasskeyRegisterInput,
    meta: RequestMeta & { origin?: string | undefined },
  ): Promise<PasskeyDTO> {
    const rp = this.relyingParty(meta.origin);
    const expectedChallenge = await this.takeChallenge(input.challengeId, 'register', actor.userId);
    if (!expectedChallenge) throw FAILED();
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: input.credential as Parameters<typeof verifyRegistrationResponse>[0]['response'],
        expectedChallenge,
        expectedOrigin: rp.origins,
        expectedRPID: rp.rpID,
        requireUserVerification: true,
      });
    } catch {
      throw FAILED();
    }
    if (!result.verified) throw FAILED();
    const info = result.registrationInfo;
    if ((await Passkey.countDocuments({ userId: actor.userId })) >= PASSKEY_LIMIT)
      throw conflict('Too many passkeys', 'PASSKEY_LIMIT');
    let passkey: PasskeyDoc;
    try {
      passkey = await Passkey.create({
        userId: actor.userId,
        credentialId: info.credential.id,
        publicKey: isoBase64URL.fromBuffer(info.credential.publicKey),
        counter: info.credential.counter,
        transports: input.credential.response.transports ?? [],
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
        name: input.name ?? 'Passkey',
      });
    } catch {
      throw conflict('This passkey is already registered', 'PASSKEY_FAILED');
    }
    await recordAudit({
      actorId: actor.userId,
      action: 'auth.passkey_added',
      targetType: 'passkey',
      targetId: passkey._id,
      ip: meta.ip,
      metadata: { synced: passkey.deviceType === 'multiDevice' },
    });
    return toDTO(passkey);
  }

  // ---- signing in (public) ----

  async loginOptions(
    origin: string | undefined,
  ): Promise<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
    const rp = this.relyingParty(origin);
    // No account is named: the browser offers the passkeys it has for this site.
    const options = await generateAuthenticationOptions({
      rpID: rp.rpID,
      userVerification: 'required',
      allowCredentials: [],
    });
    return { challengeId: await this.challenge(options.challenge, 'login', null), options };
  }

  async login(
    input: PasskeyLoginInput,
    meta: RequestMeta & { origin?: string | undefined },
  ): Promise<LoginResponse> {
    const rp = this.relyingParty(meta.origin);
    const expectedChallenge = await this.takeChallenge(input.challengeId, 'login', null);
    const passkey = await Passkey.findOne({ credentialId: input.credential.id });
    if (!expectedChallenge || !passkey) throw INVALID();
    // The passkey names its account (user handle): it must be the account the key was added to.
    const handle = input.credential.response.userHandle;
    if (
      handle &&
      isoUint8Array.toUTF8String(isoBase64URL.toBuffer(handle)) !== String(passkey.userId)
    )
      throw INVALID();
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: input.credential as Parameters<
          typeof verifyAuthenticationResponse
        >[0]['response'],
        expectedChallenge,
        expectedOrigin: rp.origins,
        expectedRPID: rp.rpID,
        requireUserVerification: true,
        credential: {
          id: passkey.credentialId,
          publicKey: isoBase64URL.toBuffer(passkey.publicKey),
          counter: passkey.counter,
          transports: passkey.transports as AuthenticatorTransportFuture[],
        },
      });
    } catch {
      // A bad signature, the wrong site, or a counter that went backwards (a copied authenticator).
      await recordAudit({
        actorId: passkey.userId,
        action: 'auth.passkey_login',
        targetType: 'passkey',
        targetId: passkey._id,
        ip: meta.ip,
        metadata: { success: false },
      });
      throw INVALID();
    }
    if (!result.verified) throw INVALID();
    const user = await User.findById(passkey.userId);
    if (!user) throw INVALID();
    const response = await this.auth.loginWithPasskey(user, meta);
    await Passkey.updateOne(
      { _id: passkey._id },
      { $set: { counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() } },
    );
    await recordAudit({
      actorId: passkey.userId,
      action: 'auth.passkey_login',
      targetType: 'passkey',
      targetId: passkey._id,
      ip: meta.ip,
      metadata: { success: true, mfaRequired: response.status !== 'authenticated' },
    });
    return response;
  }

  // ---- managing (signed in, own passkeys only) ----

  async list(actor: Actor): Promise<PasskeyDTO[]> {
    const passkeys = await Passkey.find({ userId: actor.userId })
      .sort({ createdAt: -1 })
      .limit(PASSKEY_LIMIT);
    return passkeys.map(toDTO);
  }

  async remove(actor: Actor, id: Types.ObjectId, meta: RequestMeta): Promise<void> {
    const removed = await Passkey.findOneAndDelete({ _id: id, userId: actor.userId });
    if (!removed) throw notFound('Passkey not found');
    await recordAudit({
      actorId: actor.userId,
      action: 'auth.passkey_removed',
      targetType: 'passkey',
      targetId: removed._id,
      ip: meta.ip,
    });
  }
}
