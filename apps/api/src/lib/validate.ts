/**
 * Small field validators for JSON request bodies. Each returns the cleaned value, `undefined`
 * when the field is absent (leave unchanged), or throws ValidationError with a message the
 * client can show. Empty strings on optional fields become null (clears the field).
 */

export class ValidationError extends Error {}

/** A referenced record does not exist or belongs to someone else: answer 404, never 403. */
export class NotFoundError extends Error {}

/** The request is valid but the record's state forbids it (e.g. editing an issued invoice): 409. */
export class ConflictError extends Error {}

type Body = Record<string, unknown>;

export function str(body: Body, key: string, opts: { max?: number; required?: boolean } = {}) {
  const max = opts.max ?? 200;
  const v = body[key];
  if (v === undefined) {
    if (opts.required) throw new ValidationError(`${key} is required`);
    return undefined;
  }
  if (v === null) {
    if (opts.required) throw new ValidationError(`${key} is required`);
    return null;
  }
  if (typeof v !== "string") throw new ValidationError(`${key} must be text`);
  const s = v.trim();
  if (!s) {
    if (opts.required) throw new ValidationError(`${key} is required`);
    return null;
  }
  if (s.length > max) throw new ValidationError(`${key} is too long (max ${max} characters)`);
  return s;
}

export function oneOf<T extends string>(body: Body, key: string, values: readonly T[], required = false): T | undefined {
  const v = body[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new ValidationError(`${key} is required`);
    return undefined;
  }
  if (typeof v !== "string" || !values.includes(v as T)) {
    throw new ValidationError(`${key} must be one of: ${values.join(", ")}`);
  }
  return v as T;
}

export function date(body: Body, key: string, required = false): Date | null | undefined {
  const v = body[key];
  if (v === undefined) {
    if (required) throw new ValidationError(`${key} is required`);
    return undefined;
  }
  if (v === null || v === "") {
    if (required) throw new ValidationError(`${key} is required`);
    return null;
  }
  if (typeof v !== "string") throw new ValidationError(`${key} must be a date`);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ValidationError(`${key} must be a valid date`);
  const year = d.getUTCFullYear();
  if (year < 1900 || year > 2200) throw new ValidationError(`${key} is out of range`);
  return d;
}

export function bool(body: Body, key: string): boolean | undefined {
  const v = body[key];
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new ValidationError(`${key} must be true or false`);
  return v;
}

export function email(body: Body, key: string) {
  const s = str(body, key, { max: 254 });
  if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new ValidationError(`${key} is not a valid email`);
  return s;
}

export function phone(body: Body, key: string) {
  const s = str(body, key, { max: 40 });
  if (s && !/^[+()\d\s.-]{5,40}$/.test(s)) throw new ValidationError(`${key} is not a valid phone number`);
  return s;
}

/** Alert offsets in minutes before the due time: unique, 0 to 30 days, at most 5. */
export function offsets(body: Body, key: string): number[] | undefined {
  const v = body[key];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > 5 || !v.every((n) => Number.isInteger(n) && n >= 0 && n <= 43_200)) {
    throw new ValidationError(`${key} must be up to 5 whole minute values between 0 and 43200`);
  }
  return [...new Set(v as number[])].sort((a, b) => b - a);
}

export function timezone(body: Body, key: string) {
  const s = str(body, key, { max: 64 });
  if (!s) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: s });
  } catch {
    throw new ValidationError(`${key} is not a known time zone`);
  }
  return s;
}

/** Drop undefined keys so Prisma leaves those columns unchanged. */
export function defined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
