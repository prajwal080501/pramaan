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
- Look: shared pieces in `src/components/ui.tsx` (`Pressy` springs and ticks, `Hero` gradient header, `FadeIn`, skeleton `Loading`). Gradients and shadows are RN style props (`experimental_backgroundImage`, `boxShadow`); colours in `src/lib/theme.ts`. Set the tab bar's colours explicitly in `(tabs)/_layout.tsx`, or Android draws it dark.
- Gmail: the app can't give the browser its Bearer token, so `POST /auth/google/gmail/ticket` returns a 5-minute link that `expo-web-browser` opens; Google returns to `pramaan://gmail` (`src/app/gmail.tsx` only steps back). Over this path the Gmail must be the user's sign-in email.
- OTA: `npm run update:preview -- -m "…"` ships JS changes to installed preview APKs (channel `preview`; `production` for store builds). `runtimeVersion` is the fingerprint policy: native changes (new native module, plugin or native config in `app.json`) need a new build, and updates only reach matching builds. `EXPO_PUBLIC_API_URL` lives in EAS environment variables per environment, not in `eas.json`. `src/components/UpdateBanner.tsx` handles foreground checks and the restart banner.
- WhatsApp client updates (`src/lib/whatsapp.ts`) fetch the drafted text and open `https://wa.me/…`, which hands off to the WhatsApp app; the outcome sheet offers it after saving. List of Dates sits in the matter screen; Paper book is a sheet in the Documents tab; both PDFs open through `openPdf`.
