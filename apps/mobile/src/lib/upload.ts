import * as DocumentPicker from "expo-document-picker";
import { File, UploadType } from "expo-file-system";
import { api, API_URL, authHeader } from "./api";

const MAX_BYTES = 50 * 1024 * 1024;

type UploadTarget =
  | { mode: "direct" }
  | { mode: "blob"; blobPath: string; url: string; method: "PUT"; headers: Record<string, string> };

/** Let the user pick PDFs; null when they cancel. */
export async function pickPdfs() {
  const r = await DocumentPicker.getDocumentAsync({ type: "application/pdf", multiple: true, copyToCacheDirectory: true });
  return r.canceled ? null : r.assets;
}

/**
 * Send one PDF to a matter. In production the API presigns a PUT to private Blob storage and the
 * file goes there straight from the phone (no 4.5 MB function limit); then the API registers it.
 * Against a local API without Blob it is a plain multipart POST.
 */
export async function uploadPdf(spaceId: string, asset: { uri: string; name: string; size?: number }) {
  if (asset.size && asset.size > MAX_BYTES) throw new Error(`${asset.name} is over 50 MB`);
  const file = new File(asset.uri);
  const base = `/spaces/${spaceId}/documents`;
  const target = await api<UploadTarget>(`${base}/upload-url`, { method: "POST", body: { name: asset.name } });

  if (target.mode === "direct") {
    const res = await file.upload(`${API_URL}/api${base}`, {
      uploadType: UploadType.MULTIPART,
      fieldName: "file",
      mimeType: "application/pdf",
      headers: authHeader(),
    });
    if (res.status >= 300) throw new Error(errorOf(res.body) || `Upload failed (${res.status})`);
    return;
  }

  const put = await file.upload(target.url, {
    httpMethod: target.method,
    uploadType: UploadType.BINARY_CONTENT,
    mimeType: "application/pdf",
    headers: target.headers,
  });
  if (put.status >= 300) throw new Error(errorOf(put.body) || `Upload failed (${put.status})`);
  await api(base, { method: "POST", body: { blobPath: target.blobPath, name: asset.name } });
}

function errorOf(body: string) {
  try {
    const j = JSON.parse(body) as { error?: string | { message?: string } };
    return typeof j.error === "string" ? j.error : j.error?.message;
  } catch {
    return undefined;
  }
}
