/** The web app's public origin (no trailing slash): links in emails, and the OAuth issuer for MCP. */
export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
