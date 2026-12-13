import { fetch } from "expo/fetch";
import { API_URL, authHeader } from "./api";
import type { Citation } from "./types";

type Handlers = {
  onToken: (text: string) => void;
  onDone: (done: { id: string; citations: Citation[] }) => void;
  onError: (message: string) => void;
};

/** Ask a question; the answer streams back as Server-Sent Events (token…, done | error). */
export async function ask(spaceId: string, message: string, h: Handlers, signal?: AbortSignal) {
  let res;
  try {
    res = await fetch(`${API_URL}/api/spaces/${spaceId}/chat`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", Accept: "text/event-stream", ...authHeader() },
      body: JSON.stringify({ message }),
    });
  } catch {
    return h.onError("No connection. Check your internet and try again.");
  }
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return h.onError(data.error || `Request failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const raw of events) {
      let event = "message";
      let data = "";
      for (const line of raw.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (!data) continue;
      const payload = JSON.parse(data);
      if (event === "token") h.onToken(payload.text);
      else if (event === "done") h.onDone(payload);
      else if (event === "error") h.onError(payload.message);
    }
  }
}
