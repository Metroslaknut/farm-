import type { RequestHandler } from 'express';
import {
  deviceLoginSchema,
  registerDeviceSchema,
  updateDeviceSchema,
  verifyDevicePinSchema,
} from '@farmplus/validation';
import { parse, requestMeta, requireActor } from '../lib/http';
import { parseObjectId } from '../lib/object-id';
import type { DeviceService } from '../services/device.service';

/** Device quick unlock (mobile app): PIN or Face ID / fingerprint on a registered phone. */
export function deviceController(devices: DeviceService) {
  return {
    login: (async (req, res) => {
      res.json(await devices.login(parse(deviceLoginSchema, req.body), requestMeta(req)));
    }) satisfies RequestHandler,

    register: (async (req, res) => {
      const device = await devices.register(
        requireActor(req),
        parse(registerDeviceSchema, req.body),
        requestMeta(req),
      );
      res.status(201).json({ device });
    }) satisfies RequestHandler,

    list: (async (req, res) => {
      res.json({ devices: await devices.list(requireActor(req)) });
    }) satisfies RequestHandler,

    update: (async (req, res) => {
      const device = await devices.update(
        requireActor(req),
        parseObjectId(req.params['id']),
        parse(updateDeviceSchema, req.body),
        requestMeta(req),
      );
      res.json({ device });
    }) satisfies RequestHandler,

    verifyPin: (async (req, res) => {
      await devices.verifyPin(
        requireActor(req),
        parseObjectId(req.params['id']),
        parse(verifyDevicePinSchema, req.body),
        requestMeta(req),
      );
      res.status(204).end();
    }) satisfies RequestHandler,

    remove: (async (req, res) => {
      await devices.remove(requireActor(req), parseObjectId(req.params['id']), requestMeta(req));
      res.status(204).end();
    }) satisfies RequestHandler,
  };
}
