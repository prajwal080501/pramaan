import type { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "../lib/prisma.js";

/**
 * Idempotency-Key for POSTs that must not run twice when a phone retries on a bad network
 * (issuing an invoice, recording a payment). The first request claims the key; a retry gets the
 * stored response, or 409 while the first is still running. Keys live 24 hours (see
 * cleanIdempotencyKeys). Requests without the header run normally.
 */
export async function idempotent(req: Request, res: Response, next: NextFunction) {
  const key = req.get("Idempotency-Key");
  const userId = req.session?.userId;
  if (!key || !userId) return next();
  if (key.length > 100) {
    res.status(400).json({ error: "Idempotency-Key is too long" });
    return;
  }
  const claimed = await prisma.idempotencyKey.createMany({ data: [{ userId, key, status: 0, body: {} }], skipDuplicates: true });
  if (!claimed.count) {
    const prior = await prisma.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });
    if (!prior || prior.status === 0) {
      res.status(409).json({ error: "This request is already being processed." });
      return;
    }
    res.status(prior.status).json(prior.body);
    return;
  }
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const status = res.statusCode;
    // Server errors release the key so the client can retry; anything else is final.
    const save =
      status >= 500
        ? prisma.idempotencyKey.delete({ where: { userId_key: { userId, key } } })
        : prisma.idempotencyKey.update({
            where: { userId_key: { userId, key } },
            data: { status, body: JSON.parse(JSON.stringify(body, jsonReplacer)) as Prisma.InputJsonValue },
          });
    save.catch((err) => console.error("Idempotency key not saved:", err));
    return json(body);
  };
  next();
}

/** BigInt (paise) to number in JSON responses. */
export const jsonReplacer = (_key: string, value: unknown) => (typeof value === "bigint" ? Number(value) : value);

export const cleanIdempotencyKeys = () =>
  prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 86_400_000) } } });
