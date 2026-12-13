@AGENTS.md

# Pramaan mobile (Android)

Expo SDK 58 app in `apps/mobile`, **not** an npm workspace: it has its own `node_modules` and lockfile, so React Native's React never collides with the web app's. Run commands from this folder.

- Talks to the API directly (`EXPO_PUBLIC_API_URL`, default the production API) with `Authorization: Bearer <token>` from `expo-secure-store`. Login and signup send `client: "mobile"` to get the token back.
- Routes in `src/app` (Expo Router), everything else in `src/lib` and `src/components`.
- Uploads: `POST /spaces/:id/documents/upload-url` returns a presigned Blob PUT (or `mode: "direct"` locally), then `POST /documents { blobPath, name }`. No Blob SDK on the phone.
- Chat streams Server-Sent Events through `expo/fetch`.
- The server rules in the root CLAUDE.md still hold; the app adds no LLM calls and never stores document text.
- Before calling work done: `npm run typecheck && npm run lint`, and `npx expo-doctor`.
- Feature parity with the web: when a web feature changes, update the matching screen here. Tabs and actions are hidden with `useCan(permission)`; the API still enforces every check.
- PDFs (invoices, day sheet) download with the Bearer header to the cache and open through `expo-sharing` (`src/lib/pdf.ts`).
- Android package is `app.pramaan.mobile` (renamed from `app.verbatix.mobile`, so it installs alongside, not over, the old build).
