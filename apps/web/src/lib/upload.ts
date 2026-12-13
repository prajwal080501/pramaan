/**
 * Sending a PDF to a matter. Where the API stores files in Vercel Blob ("blob" mode), the browser
 * uploads straight to private Blob storage with a short-lived token from the API, then registers
 * the file; this avoids the 4.5 MB request limit of serverless functions. Otherwise ("direct",
 * local and Docker) the file is posted to the API as before.
 */

type Mode = "blob" | "blob-presigned" | "direct";
let mode: Promise<Mode> | null = null;
function uploadMode() {
  mode ??= fetch("/api/auth/providers")
    .then((r) => r.json())
    .then((d: { uploads?: string }) => (d.uploads === "blob" || d.uploads === "blob-presigned" ? d.uploads : "direct") as Mode)
    .catch(() => "direct" as const);
  return mode;
}

export async function postDocument(spaceId: string, file: File, replacesId?: string): Promise<Response> {
  const m = await uploadMode();
  if (m !== "direct") {
    const { upload, uploadPresigned } = await import("@vercel/blob/client");
    const safe = file.name.replace(/[^\w.\- ]/g, "_");
    // "blob-presigned": the store is connected to the API project without a read-write token.
    const blob = await (m === "blob-presigned" ? uploadPresigned : upload)(`spaces/${spaceId}/${safe}`, file, {
      access: "private",
      contentType: "application/pdf",
      handleUploadUrl: `/api/spaces/${spaceId}/documents/upload-token`,
    });
    return fetch(`/api/spaces/${spaceId}/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blobPath: blob.pathname, name: file.name, replaces: replacesId }),
    });
  }
  const formData = new FormData();
  formData.append("file", file);
  if (replacesId) formData.append("replaces", replacesId);
  return fetch(`/api/spaces/${spaceId}/documents`, { method: "POST", body: formData });
}
