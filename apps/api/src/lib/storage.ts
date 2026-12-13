import path from "node:path";
import { mkdir, readFile as readLocal, rm, unlink, writeFile } from "node:fs/promises";
import { del, get, list, put } from "@vercel/blob";

/**
 * Where uploaded PDFs live. Every file operation goes through here.
 *   - Vercel Blob, private: serverless functions have no lasting disk. Every read needs
 *     credentials, so files are never public. A store connected to a Vercel project sets
 *     BLOB_STORE_ID and the SDK signs in with the function's OIDC token ("oidc"); otherwise a
 *     BLOB_READ_WRITE_TOKEN works anywhere ("token").
 *   - Local disk under uploads/ otherwise (npm run dev, Docker, the e2e script).
 * Keys look like "spaces/<spaceId>/<timestamp>-<name>.pdf". Rows written before this module
 * keep their "uploads/<spaceId>/..." paths; the local driver reads those as they are.
 */

// A token pasted from the store's .env.local tab may keep its quotes or a trailing newline.
// The SDK signs client upload tokens with the raw value, so Blob would answer "Access denied".
const rawToken = process.env.BLOB_READ_WRITE_TOKEN;
if (rawToken) process.env.BLOB_READ_WRITE_TOKEN = rawToken.trim().replace(/^(["'])(.*)\1$/, "$2").trim();

/** How we reach Blob, or null for local disk. The SDK itself prefers OIDC when both are set. */
export function blobAuth(): "oidc" | "token" | null {
  if (process.env.VERCEL && process.env.BLOB_STORE_ID?.trim()) return "oidc";
  if (process.env.BLOB_READ_WRITE_TOKEN) return "token";
  return null;
}

export const usesBlob = () => blobAuth() !== null;

/** The folder every file of a matter lives under; deleting the matter deletes it. */
export const spacePrefix = (spaceId: string) => `spaces/${spaceId}/`;

export function newKey(spaceId: string, originalName: string) {
  const safe = path.basename(originalName).replace(/[^\w.\- ]/g, "_");
  return `${spacePrefix(spaceId)}${Date.now()}-${safe}`;
}

const UPLOAD_ROOT = path.resolve(process.cwd(), "uploads");
/** Local path of a key; legacy keys already start with "uploads/". */
const localPath = (key: string) => (key.startsWith("uploads/") ? path.resolve(process.cwd(), key) : path.join(UPLOAD_ROOT, key));

export async function putFile(key: string, data: Buffer, contentType = "application/pdf") {
  if (usesBlob()) {
    await put(key, data, { access: "private", contentType, addRandomSuffix: false });
    return;
  }
  if (process.env.VERCEL) {
    throw new Error("BLOB_READ_WRITE_TOKEN is not set: connect a Blob store to the API project and redeploy.");
  }
  const file = localPath(key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
}

/** The file's bytes, or null if it isn't there. */
export async function readFile(key: string): Promise<Buffer | null> {
  if (usesBlob() && !key.startsWith("uploads/")) {
    const res = await get(key, { access: "private", useCache: false });
    if (!res || res.statusCode !== 200) return null;
    return Buffer.from(await new Response(res.stream).arrayBuffer());
  }
  return readLocal(localPath(key)).catch(() => null);
}

export async function deleteFiles(keys: string[]) {
  if (!keys.length) return;
  const blobKeys = usesBlob() ? keys.filter((k) => !k.startsWith("uploads/")) : [];
  if (blobKeys.length) await del(blobKeys);
  await Promise.all(keys.filter((k) => !blobKeys.includes(k)).map((k) => unlink(localPath(k)).catch(() => {})));
}

/** Delete everything of a matter: its Blob folder, and any local files (new and legacy paths). */
export async function deleteSpaceFiles(spaceId: string) {
  if (usesBlob()) {
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: spacePrefix(spaceId), cursor, limit: 1000 });
      if (page.blobs.length) await del(page.blobs.map((b) => b.pathname));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  }
  await rm(path.join(UPLOAD_ROOT, spacePrefix(spaceId)), { recursive: true, force: true });
  await rm(path.join(UPLOAD_ROOT, spaceId), { recursive: true, force: true });
}
