import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { API_URL, authHeader } from "./api";

/**
 * Open a PDF the API renders (invoice, document, diary day): download it with the session token
 * into the cache, then hand it to Android's "Open with / Share" sheet. Nothing is kept afterwards
 * beyond the cache, which Android may clear.
 */
export async function openPdf(path: string, fileName: string) {
  const safe = fileName.replace(/[^\w.\- ]/g, "_").replace(/\.pdf$/i, "") + ".pdf";
  const target = new File(Paths.cache, safe);
  const file = await File.downloadFileAsync(`${API_URL}/api${path}`, target, { headers: authHeader(), idempotent: true });
  await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", dialogTitle: safe });
}
