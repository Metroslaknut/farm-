import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EnvValidationError,
  apiEnvSchema,
  deployEnvOf,
  loadEnvFiles,
  parseEnv,
  productionWarnings,
} from '@farmplus/config/server';

const secrets = {
  MONGODB_URI: 'mongodb://127.0.0.1:27017/farmplus',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

/** A complete, valid production configuration: individual tests break one thing at a time. */
const prod = {
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb+srv://farmplus_api:Zq8vK2mPx@cluster0.abcde.mongodb.net/farmplus',
  JWT_ACCESS_SECRET: 'kJ8s0Qw3mZx9Lp2Vn7TaYb5RcD1eHf4GuIo6WiXtB0AyNhCq',
  MFA_ENCRYPTION_KEY: Buffer.from('0123456789abcdef0123456789ABCDEF').toString('base64'),
  CORS_ORIGINS: 'https://app.example.com,https://admin.example.com',
  TRUST_PROXY: '1',
  VIDEO_PROVIDER: 'cloudflare',
  CLOUDFLARE_ACCOUNT_ID: 'acc',
  CLOUDFLARE_STREAM_API_TOKEN: 'token',
  CLOUDFLARE_STREAM_CUSTOMER_CODE: 'code',
  VIDEO_WEBHOOK_SECRET: 'w'.repeat(20),
};

describe('API env validation', () => {
  it('applies defaults', () => {
    const env = parseEnv(apiEnvSchema, secrets);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      API_PORT: 4000,
      CORS_ORIGINS: [],
      RATE_LIMIT_ENABLED: true,
      AUTH_REQUIRE_VERIFICATION: false,
    });
  });

  it('parses comma-separated CORS origins', () => {
    const env = parseEnv(apiEnvSchema, {
      ...secrets,
      CORS_ORIGINS: 'http://a.test, http://b.test',
    });
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('rejects an invalid port', () => {
    expect(() => parseEnv(apiEnvSchema, { ...secrets, API_PORT: 'abc' })).toThrow(
      EnvValidationError,
    );
  });

  it('requires CORS_ORIGINS in production and turns verification on by default', () => {
    expect(() => parseEnv(apiEnvSchema, { ...secrets, NODE_ENV: 'production' })).toThrow(
      /CORS_ORIGINS/,
    );
    const env = parseEnv(apiEnvSchema, {
      ...prod,
      VIDEO_PROVIDER: 'cloudflare',
      CLOUDFLARE_ACCOUNT_ID: 'acc',
      CLOUDFLARE_STREAM_API_TOKEN: 'token',
      CLOUDFLARE_STREAM_CUSTOMER_CODE: 'code',
      VIDEO_WEBHOOK_SECRET: 'w'.repeat(20),
    });
    expect(env.AUTH_REQUIRE_VERIFICATION).toBe(true);
  });

  it('refuses missing or weak secrets', () => {
    expect(() => parseEnv(apiEnvSchema, {})).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => parseEnv(apiEnvSchema, { ...secrets, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...secrets, MFA_ENCRYPTION_KEY: 'AAAA' })).toThrow(
      /MFA_ENCRYPTION_KEY/,
    );
  });
});

describe('production (and staging) validation', () => {
  const bad = (over: Record<string, string>, expected: RegExp) =>
    expect(() => parseEnv(apiEnvSchema, { ...prod, ...over })).toThrow(expected);

  it('accepts a complete production configuration and labels it', () => {
    const env = parseEnv(apiEnvSchema, prod);
    expect(env).toMatchObject({
      NODE_ENV: 'production',
      AUTH_REQUIRE_VERIFICATION: true,
      SHUTDOWN_DELAY_MS: 5000,
    });
    expect(deployEnvOf(env)).toBe('production');
    const staging = parseEnv(apiEnvSchema, { ...prod, DEPLOY_ENV: 'staging', GIT_SHA: 'abc1234' });
    expect(deployEnvOf(staging)).toBe('staging'); // staging runs the same hardening
    expect(staging.GIT_SHA).toBe('abc1234');
  });

  it('refuses a database connection without verified TLS', () => {
    bad({ MONGODB_URI: 'mongodb://u:p@db.example.com:27017/farmplus' }, /must use TLS/);
    bad(
      { MONGODB_URI: 'mongodb+srv://u:p@c.example.net/farmplus?tls=false' },
      /TLS must not be disabled/,
    );
    bad(
      { MONGODB_URI: 'mongodb+srv://u:p@c.example.net/farmplus?tlsInsecure=true' },
      /TLS must not be disabled/,
    );
    bad(
      { MONGODB_URI: 'mongodb+srv://u:p@c.example.net/farmplus?tlsAllowInvalidCertificates=true' },
      /TLS must not be disabled/,
    );
    bad(
      { MONGODB_URI: 'mongodb+srv://u:p@c.example.net/farmplus?tlsAllowInvalidHostnames=true' },
      /TLS must not be disabled/,
    );
    expect(
      parseEnv(apiEnvSchema, {
        ...prod,
        MONGODB_URI: 'mongodb://u:p@db.example.com:27017/farmplus?tls=true',
      }).NODE_ENV,
    ).toBe('production');
  });

  it('refuses an unauthenticated or local database', () => {
    bad({ MONGODB_URI: 'mongodb+srv://c.example.net/farmplus' }, /credentials/);
    bad({ MONGODB_URI: 'mongodb://u:p@127.0.0.1:27017/farmplus?tls=true' }, /localhost/);
  });

  it('never prints the database password in the error', () => {
    try {
      parseEnv(apiEnvSchema, {
        ...prod,
        MONGODB_URI: 'mongodb://u:SuperSecretPw@db.example.com/farmplus',
      });
      throw new Error('should have failed');
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('SuperSecretPw');
    }
  });

  it('allows only exact https origins', () => {
    bad({ CORS_ORIGINS: '*' }, /exact https origin/);
    bad({ CORS_ORIGINS: 'http://app.example.com' }, /exact https origin/);
    bad({ CORS_ORIGINS: 'https://*.example.com' }, /exact https origin/);
    bad({ CORS_ORIGINS: 'https://app.example.com/path' }, /exact https origin/);
    bad({ CORS_ORIGINS: 'https://app.example.com,http://localhost:5173' }, /exact https origin/);
    bad({ CORS_ORIGINS: 'https://localhost:5173' }, /local address/);
  });

  it('refuses placeholder secrets, disabled safeguards and an untrusted proxy', () => {
    bad({ JWT_ACCESS_SECRET: 'x'.repeat(40) }, /placeholder/);
    bad({ JWT_ACCESS_SECRET: 'changemechangemechangemechangeme' }, /placeholder/);
    bad({ MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64') }, /placeholder/);
    bad({ TRUST_PROXY: '0' }, /TRUST_PROXY/);
    bad({ RATE_LIMIT_ENABLED: 'false' }, /RATE_LIMIT_ENABLED/);
    bad({ AUTH_REQUIRE_VERIFICATION: 'false' }, /AUTH_REQUIRE_VERIFICATION/);
    bad({ LOG_LEVEL: 'debug' }, /LOG_LEVEL/);
  });

  it('requires https for the AI gateway and the public API URL', () => {
    bad({ AI_BASE_URL: 'http://ai-gateway.example.com' }, /AI_BASE_URL: must use https/);
    bad({ API_PUBLIC_URL: 'http://api.example.com' }, /API_PUBLIC_URL: must use https/);
    const env = parseEnv(apiEnvSchema, {
      ...prod,
      AI_BASE_URL: 'https://ai-gateway.example.com',
      API_PUBLIC_URL: 'https://api.example.com/',
    });
    expect(env.API_PUBLIC_URL).toBe('https://api.example.com');
    // Development keeps plain http for local servers.
    expect(
      parseEnv(apiEnvSchema, { ...secrets, API_PUBLIC_URL: 'http://localhost:4000' })
        .API_PUBLIC_URL,
    ).toBe('http://localhost:4000');
  });

  it('keeps every mock provider out of production', () => {
    bad({ PAYMENT_PROVIDER: 'mock' }, /mock payment/);
    bad({ SHIPPING_PROVIDER: 'mock' }, /mock shipping/);
    bad({ AI_PROVIDER: 'mock' }, /mock AI/);
    bad({ VIDEO_PROVIDER: 'mock' }, /mock video/);
  });

  it('keeps the deployment label consistent with the hardening level', () => {
    bad({ DEPLOY_ENV: 'development' }, /DEPLOY_ENV/);
    expect(() => parseEnv(apiEnvSchema, { ...secrets, DEPLOY_ENV: 'staging' })).toThrow(
      /requires NODE_ENV=production/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...secrets, DEPLOY_ENV: 'production' })).toThrow(
      /DEPLOY_ENV/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, GIT_SHA: 'bad sha!' })).toThrow(/GIT_SHA/);
  });

  it('local development stays easy: none of the production rules apply', () => {
    expect(parseEnv(apiEnvSchema, secrets).NODE_ENV).toBe('development');
    expect(deployEnvOf(parseEnv(apiEnvSchema, secrets))).toBe('development');
  });

  it('warns (without failing) about things that are valid but probably unintended', () => {
    const warnings = productionWarnings(parseEnv(apiEnvSchema, prod));
    expect(warnings.join('\n')).toMatch(/MEDIA_ALLOWED_HOSTS/);
    expect(warnings.join('\n')).toMatch(/GIT_SHA/);
    expect(productionWarnings(parseEnv(apiEnvSchema, secrets))).toEqual([]);
  });
});

describe('passkey (WebAuthn) settings', () => {
  const issues = (extra: Record<string, string>) => {
    try {
      parseEnv(apiEnvSchema, { ...prod, ...extra });
      return [];
    } catch (e) {
      return (e as EnvValidationError).issues
        .filter((i) => i.startsWith('WEBAUTHN'))
        .map((i) => i.split(':')[0])
        .filter((path, index, all) => all.indexOf(path) === index);
    }
  };

  it('defaults to CORS_ORIGINS; an RP ID must be the origins’ host or a parent domain', () => {
    expect(issues({})).toEqual([]);
    expect(issues({ WEBAUTHN_RP_ID: 'example.com' })).toEqual([]);
    expect(issues({ WEBAUTHN_RP_ID: 'app.example.com' })).toEqual(['WEBAUTHN_RP_ID']); // not admin.example.com's
    expect(issues({ WEBAUTHN_RP_ID: 'evil.test' })).toEqual(['WEBAUTHN_RP_ID']);
  });

  it('origins are exact, and https in production', () => {
    expect(issues({ WEBAUTHN_ORIGINS: 'https://app.example.com' })).toEqual([]);
    expect(issues({ WEBAUTHN_ORIGINS: 'http://app.example.com' })).toEqual(['WEBAUTHN_ORIGINS']);
    expect(issues({ WEBAUTHN_ORIGINS: 'https://app.example.com/path' })).toEqual([
      'WEBAUTHN_ORIGINS',
    ]);
    expect(issues({ WEBAUTHN_RP_ID: 'https://example.com' })).toContain('WEBAUTHN_RP_ID');
  });
});

describe('.env files', () => {
  const withRoot = (run: (root: string) => void) => {
    const root = mkdtempSync(join(tmpdir(), 'farmplus-env-'));
    try {
      writeFileSync(join(root, '.env'), 'FROM_DOTENV=file\n');
      writeFileSync(join(root, '.env.production'), 'FROM_DOTENV_PROD=file\n');
      run(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it('fill gaps in development and test, without overriding the real environment', () => {
    withRoot((root) => {
      const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', FROM_DOTENV: 'process' };
      loadEnvFiles(env, root);
      expect(env['FROM_DOTENV']).toBe('process');
      const dev: NodeJS.ProcessEnv = {};
      loadEnvFiles(dev, root);
      expect(dev['FROM_DOTENV']).toBe('file');
    });
  });

  it('are never read in production', () => {
    withRoot((root) => {
      const env: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
      loadEnvFiles(env, root);
      expect(env['FROM_DOTENV']).toBeUndefined();
      expect(env['FROM_DOTENV_PROD']).toBeUndefined();
    });
  });
});
