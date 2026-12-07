import { Router } from 'express';
import type { AppContext } from '../context';
import { authController } from '../controllers/auth.controller';
import { deviceController } from '../controllers/device.controller';
import { passkeyController } from '../controllers/passkey.controller';
import { authenticate } from '../middleware/authenticate';
import { rateLimits } from '../middleware/rate-limit';
import type { AuthService } from '../services/auth.service';
import { DeviceService } from '../services/device.service';
import { PasskeyService } from '../services/passkey.service';

export function authRouter(ctx: AppContext, auth: AuthService): Router {
  const router = Router();
  const c = authController(auth);
  const d = deviceController(new DeviceService(auth));
  const p = passkeyController(new PasskeyService(ctx.env, auth));
  const limit = rateLimits(ctx.env);
  const requireAuth = authenticate(ctx);

  // Credentials and tokens must never be cached by browsers or proxies.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/register', limit.register, c.register);
  router.post('/login', limit.loginAddress, limit.login, c.login);
  router.post('/mfa/verify', limit.mfa, c.mfaVerify);
  router.post('/refresh', limit.refresh, c.refresh);

  router.post('/password/forgot', limit.sensitive, c.forgotPassword);
  router.post('/password/reset', limit.sensitive, c.resetPassword);
  router.post('/verify/resend', limit.sensitive, c.resendVerification);
  router.post('/verify/email', limit.sensitive, c.verifyEmail);
  router.post('/verify/phone', limit.mfa, c.verifyPhone);
  // Quick unlock on a registered phone (PIN or Face ID / fingerprint): public, like /login.
  router.post('/device-login', limit.deviceLogin, limit.deviceLoginDevice, d.login);
  // Passkey sign-in (public, like /login; own limits).
  router.post('/passkeys/login/options', limit.passkeyLogin, p.loginOptions);
  router.post('/passkeys/login', limit.passkeyLogin, p.login);

  router.use(requireAuth);
  router.get('/me', c.me);
  router.post('/logout', c.logout);
  router.post('/logout-all', c.logoutAll);
  // A new browser tab asks an open, signed-in tab for a session (web tab hand-off, QA #14).
  router.post('/session/handoff', limit.refresh, c.sessionHandoff);
  router.get('/sessions', c.sessions);
  router.delete('/sessions/:id', c.revokeSession);
  router.post('/password/change', limit.sensitive, c.changePassword);
  router.post('/mfa/setup', limit.sensitive, c.mfaSetup);
  router.post('/mfa/enable', limit.mfa, c.mfaEnable);
  router.post('/mfa/disable', limit.mfa, c.mfaDisable);
  router.get('/devices', d.list);
  router.post('/devices', limit.sensitive, d.register);
  router.patch('/devices/:id', limit.sensitive, d.update);
  router.delete('/devices/:id', d.remove);
  router.get('/passkeys', p.list);
  router.post('/passkeys/register/options', limit.sensitive, p.registerOptions);
  router.post('/passkeys', limit.sensitive, p.register);
  router.delete('/passkeys/:id', p.remove);
  // The app locked itself after time in the background: check the PIN without a new session.
  router.post('/devices/:id/verify', limit.deviceLogin, d.verifyPin);
  return router;
}
