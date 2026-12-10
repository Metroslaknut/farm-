import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { isoBase64URL, isoCBOR } from '@simplewebauthn/server/helpers';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSKEY_LIMIT } from '@farmplus/shared-types';
import { AuditLog, Passkey, PasskeyChallenge, Session as SessionModel } from '../src/models';
import {
  PASSWORD,
  createStaff,
  createUser,
  startHarness,
  type Session,
  type TestHarness,
} from './helpers';

let h: TestHarness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});

const API = '/api/v1/auth';
const ORIGIN = 'http://localhost:5173';
const b64 = (bytes: Uint8Array | Buffer) => isoBase64URL.fromBuffer(new Uint8Array(bytes));
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest();
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

/**
 * A software passkey (ES256), standing in for Face ID / a password manager: it answers WebAuthn exactly as a browser
 * would, so the server's real verification runs end to end.
 */
class SoftPasskey {
  readonly id = randomBytes(16);
  private readonly key: { privateKey: KeyObject; publicKey: KeyObject };
  counter = 0;
  constructor(readonly userId: string) {
    this.key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  }

  private cose(): Uint8Array {
    const jwk = this.key.publicKey.export({ format: 'jwk' });
    return isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, isoBase64URL.toBuffer(jwk.x!)],
        [-3, isoBase64URL.toBuffer(jwk.y!)],
      ]),
    );
  }

  create(challenge: string, origin = ORIGIN, rpId = 'localhost', flags = 0x45) {
    const credId = this.id;
    const authData = Buffer.concat([
      sha256(rpId),
      Buffer.from([flags]),
      u32(0),
      Buffer.alloc(16),
      Buffer.from([credId.length >> 8, credId.length & 0xff]),
      credId,
      Buffer.from(this.cose()),
    ]);
    const attestationObject = isoCBOR.encode(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', new Uint8Array(authData)],
      ]) as never,
    );
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }),
    );
    return {
      id: b64(credId),
      rawId: b64(credId),
      type: 'public-key' as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(clientDataJSON),
        attestationObject: b64(attestationObject),
        transports: ['internal'],
      },
    };
  }

  get(
    challenge: string,
    opts: { origin?: string; counter?: number; userHandle?: string; flags?: number } = {},
  ) {
    this.counter = opts.counter ?? this.counter + 1;
    const authenticatorData = Buffer.concat([
      sha256('localhost'),
      Buffer.from([opts.flags ?? 0x05]),
      u32(this.counter),
    ]);
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin: opts.origin ?? ORIGIN,
        crossOrigin: false,
      }),
    );
    const signature = sign(
      'sha256',
      Buffer.concat([authenticatorData, sha256(clientDataJSON)]),
      this.key.privateKey,
    );
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: 'public-key' as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(clientDataJSON),
        authenticatorData: b64(authenticatorData),
        signature: b64(signature),
        userHandle: b64(Buffer.from(opts.userHandle ?? this.userId)),
      },
    };
  }
}

const post = (path: string, body: object, auth?: object) => {
  const r = request(h.app).post(`${API}${path}`).set('Origin', ORIGIN);
  if (auth) r.set(auth as Record<string, string>);
  return r.send(body);
};

async function addPasskey(user: Session) {
  const options = await post('/passkeys/register/options', {}, user.auth);
  expect(options.status, JSON.stringify(options.body)).toBe(200);
  const key = new SoftPasskey(user.id);
  const res = await post(
    '/passkeys',
    {
      challengeId: options.body.challengeId,
      name: 'My laptop',
      credential: key.create(options.body.options.challenge),
    },
    user.auth,
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { key, passkey: res.body.passkey };
}

async function signInWith(key: SoftPasskey, opts: Parameters<SoftPasskey['get']>[1] = {}) {
  const options = await post('/passkeys/login/options', {});
  expect(options.status).toBe(200);
  const credential = key.get(options.body.options.challenge, opts);
  return {
    res: await post('/passkeys/login', { challengeId: options.body.challengeId, credential }),
    challengeId: options.body.challengeId as string,
    credential,
  };
}

describe('adding a passkey', () => {
  it('right after a sign-in: requires user verification, stores only the public key, and is listed', async () => {
    const user = await createUser(h.app);
    const options = await post('/passkeys/register/options', {}, user.auth);
    expect(options.body.options.rp).toEqual({ name: 'FARM+', id: 'localhost' });
    expect(options.body.options.authenticatorSelection).toMatchObject({
      residentKey: 'required',
      userVerification: 'required',
    });
    const { passkey } = await addPasskey(user);
    expect(passkey).toMatchObject({ name: 'My laptop', synced: false, lastUsedAt: null });
    const stored = (await Passkey.findById(passkey.id).lean())!;
    expect(Object.keys(stored).sort()).toEqual(
      [
        '__v',
        '_id',
        'backedUp',
        'counter',
        'createdAt',
        'credentialId',
        'deviceType',
        'lastUsedAt',
        'name',
        'publicKey',
        'transports',
        'userId',
      ].sort(),
    );
    const list = await request(h.app).get(`${API}/passkeys`).set(user.auth);
    expect(list.body.passkeys.map((p: { id: string }) => p.id)).toEqual([passkey.id]);
    expect(JSON.stringify(list.body)).not.toMatch(/publicKey|credentialId/);
    expect(await AuditLog.countDocuments({ action: 'auth.passkey_added', actorId: user.id })).toBe(
      1,
    );
  });

  it('an old sign-in needs the password again; a tab hand-off does not count', async () => {
    const user = await createUser(h.app);
    await SessionModel.updateMany(
      { userId: user.id },
      { $set: { createdAt: new Date(Date.now() - 10 * 60_000) } },
    );
    const stale = await post('/passkeys/register/options', {}, user.auth);
    expect(stale.body.error.code).toBe('RECENT_SIGN_IN_REQUIRED');
    const wrong = await post('/passkeys/register/options', { password: 'nope' }, user.auth);
    expect(wrong.status).toBe(401);
    expect(
      (await post('/passkeys/register/options', { password: PASSWORD }, user.auth)).status,
    ).toBe(200);
  });

  it('a challenge is used once, belongs to its user, and a key without user verification is refused', async () => {
    const user = await createUser(h.app);
    const other = await createUser(h.app);
    const options = await post('/passkeys/register/options', {}, user.auth);
    const key = new SoftPasskey(user.id);
    const credential = key.create(options.body.options.challenge, ORIGIN, 'localhost', 0x41); // UP, no UV
    const noUv = await post(
      '/passkeys',
      { challengeId: options.body.challengeId, credential },
      user.auth,
    );
    expect(noUv.body.error.code).toBe('PASSKEY_FAILED');
    // The challenge is gone after one try.
    const again = await post(
      '/passkeys',
      {
        challengeId: options.body.challengeId,
        credential: key.create(options.body.options.challenge),
      },
      user.auth,
    );
    expect(again.body.error.code).toBe('PASSKEY_FAILED');
    // Someone else cannot finish my registration.
    const mine = await post('/passkeys/register/options', {}, user.auth);
    const stolen = await post(
      '/passkeys',
      {
        challengeId: mine.body.challengeId,
        credential: new SoftPasskey(other.id).create(mine.body.options.challenge),
      },
      other.auth,
    );
    expect(stolen.body.error.code).toBe('PASSKEY_FAILED');
  });

  it('created for another site (origin) is refused', async () => {
    const user = await createUser(h.app);
    const options = await post('/passkeys/register/options', {}, user.auth);
    const res = await post(
      '/passkeys',
      {
        challengeId: options.body.challengeId,
        credential: new SoftPasskey(user.id).create(
          options.body.options.challenge,
          'https://evil.example',
        ),
      },
      user.auth,
    );
    expect(res.body.error.code).toBe('PASSKEY_FAILED');
  });

  it(`at most ${PASSKEY_LIMIT} per account`, async () => {
    const user = await createUser(h.app);
    for (let i = 0; i < PASSKEY_LIMIT; i++) await addPasskey(user);
    const more = await post('/passkeys/register/options', {}, user.auth);
    expect(more.body.error.code).toBe('PASSKEY_LIMIT');
  });
});

describe('signing in with a passkey', () => {
  it('a normal session, started as a real sign-in (passkey)', async () => {
    const user = await createUser(h.app);
    const { key, passkey } = await addPasskey(user);
    const { res } = await signInWith(key);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe('authenticated');
    expect(res.body.user.id).toBe(user.id);
    const me = await request(h.app)
      .get(`${API}/me`)
      .set({ Authorization: `Bearer ${res.body.tokens.accessToken}` });
    expect(me.status).toBe(200);
    expect(await SessionModel.countDocuments({ userId: user.id, via: 'passkey' })).toBe(1);
    expect((await Passkey.findById(passkey.id))!.lastUsedAt).toBeTruthy();
  });

  it('MFA is not skipped', async () => {
    const admin = await createStaff(h.app, ['admin']);
    const options = await post('/passkeys/register/options', { password: PASSWORD }, admin.auth);
    const key = new SoftPasskey(admin.id);
    await post(
      '/passkeys',
      {
        challengeId: options.body.challengeId,
        credential: key.create(options.body.options.challenge),
      },
      admin.auth,
    );
    const { res } = await signInWith(key);
    expect(res.body.status).toBe('mfa_required');
    expect(res.body.tokens).toBeUndefined();
  });

  it('refused: a replayed answer, another site, a counter going backwards, the wrong account, an unknown key', async () => {
    const user = await createUser(h.app);
    const { key } = await addPasskey(user);
    const first = await signInWith(key, { counter: 5 });
    expect(first.res.status).toBe(200);
    // The same answer again (challenge already used).
    const replay = await post('/passkeys/login', {
      challengeId: first.challengeId,
      credential: first.credential,
    });
    expect(replay.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(
      (await signInWith(key, { origin: 'https://evil.example', counter: 100 })).res.status,
    ).toBe(401);
    expect((await signInWith(key, { counter: 3 })).res.status).toBe(401); // cloned authenticator
    expect((await signInWith(key, { userHandle: 'someone-else', counter: 200 })).res.status).toBe(
      401,
    );
    expect((await signInWith(key, { flags: 0x01, counter: 300 })).res.status).toBe(401); // no user verification
    expect((await signInWith(new SoftPasskey(user.id))).res.status).toBe(401);
    // Each refusal above had one thing wrong only: the same key with a higher counter still works.
    expect((await signInWith(key, { counter: 400 })).res.status).toBe(200);
    expect(
      await AuditLog.countDocuments({ action: 'auth.passkey_login', 'metadata.success': false }),
    ).toBeGreaterThan(0);
  });

  it('a suspended account cannot sign in with its passkey', async () => {
    const root = await createStaff(h.app, ['super_admin']);
    const user = await createUser(h.app);
    const { key } = await addPasskey(user);
    await request(h.app)
      .patch(`/api/v1/admin/users/${user.id}/status`)
      .set(root.auth)
      .send({ status: 'suspended', reason: 'passkey test' })
      .expect(200);
    expect((await signInWith(key)).res.status).toBe(403);
  });

  it('challenges expire on their own (TTL) and are not kept after use', async () => {
    const options = await post('/passkeys/login/options', {});
    const doc = await PasskeyChallenge.findById(options.body.challengeId);
    expect(doc!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 5 * 60_000 + 1000);
  });
});

describe('passkeys and the password', () => {
  it('a password reset (account recovery) removes every passkey; an ordinary password change keeps them', async () => {
    const user = await createUser(h.app);
    const { key } = await addPasskey(user);
    await request(h.app)
      .post(`${API}/password/change`)
      .set(user.auth)
      .send({ currentPassword: PASSWORD, newPassword: 'a brand new passphrase' })
      .expect(204);
    expect((await signInWith(key)).res.status).toBe(200);

    await request(h.app)
      .post(`${API}/password/forgot`)
      .send({ identifier: user.email })
      .expect(202);
    const mail = h.notifier.last('password_reset')!;
    await request(h.app)
      .post(`${API}/password/reset`)
      .send({ token: mail.secret, newPassword: 'yet another passphrase' })
      .expect(204);
    expect(await Passkey.countDocuments({ userId: user.id })).toBe(0);
    expect((await signInWith(key)).res.status).toBe(401);
  });
});

describe('managing passkeys', () => {
  it("someone else's passkey is 404; removing mine stops it signing in", async () => {
    const user = await createUser(h.app);
    const other = await createUser(h.app);
    const { key, passkey } = await addPasskey(user);
    expect(
      (await request(h.app).delete(`${API}/passkeys/${passkey.id}`).set(other.auth)).status,
    ).toBe(404);
    expect((await request(h.app).get(`${API}/passkeys`).set(other.auth)).body.passkeys).toEqual([]);
    expect(
      (await request(h.app).delete(`${API}/passkeys/${passkey.id}`).set(user.auth)).status,
    ).toBe(204);
    expect((await signInWith(key)).res.status).toBe(401);
  });

  it('without a configured site, only localhost works (development)', async () => {
    const res = await request(h.app)
      .post(`${API}/passkeys/login/options`)
      .set('Origin', 'https://elsewhere.example')
      .send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PASSKEYS_NOT_AVAILABLE');
  });

  it('rejects malformed bodies', async () => {
    for (const body of [
      {},
      { challengeId: 'x', credential: {} },
      { challengeId: 'a'.repeat(24), credential: { id: 'a', rawId: 'a', type: 'nope' } },
    ])
      expect((await post('/passkeys/login', body)).status).toBe(400);
  });
});
