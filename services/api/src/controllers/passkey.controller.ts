import type { RequestHandler } from 'express';
import {
  passkeyLoginSchema,
  passkeyRegisterOptionsSchema,
  passkeyRegisterSchema,
} from '@farmplus/validation';
import { parse, requestMeta, requireActor } from '../lib/http';
import { parseObjectId } from '../lib/object-id';
import type { PasskeyService } from '../services/passkey.service';

/** The page the browser was on (WebAuthn binds every passkey to the site's origin). */
const originOf = (req: Parameters<RequestHandler>[0]) => req.get('origin') ?? undefined;

/** Passkeys (WebAuthn) on the web: sign in, add, list, remove. */
export function passkeyController(passkeys: PasskeyService) {
  return {
    loginOptions: (async (req, res) => {
      res.json(await passkeys.loginOptions(originOf(req)));
    }) satisfies RequestHandler,

    login: (async (req, res) => {
      res.json(
        await passkeys.login(parse(passkeyLoginSchema, req.body), {
          ...requestMeta(req),
          origin: originOf(req),
        }),
      );
    }) satisfies RequestHandler,

    registerOptions: (async (req, res) => {
      res.json(
        await passkeys.registrationOptions(
          requireActor(req),
          parse(passkeyRegisterOptionsSchema, req.body ?? {}),
          originOf(req),
        ),
      );
    }) satisfies RequestHandler,

    register: (async (req, res) => {
      const passkey = await passkeys.register(
        requireActor(req),
        parse(passkeyRegisterSchema, req.body),
        {
          ...requestMeta(req),
          origin: originOf(req),
        },
      );
      res.status(201).json({ passkey });
    }) satisfies RequestHandler,

    list: (async (req, res) => {
      res.json({ passkeys: await passkeys.list(requireActor(req)) });
    }) satisfies RequestHandler,

    remove: (async (req, res) => {
      await passkeys.remove(requireActor(req), parseObjectId(req.params['id']), requestMeta(req));
      res.status(204).end();
    }) satisfies RequestHandler,
  };
}
