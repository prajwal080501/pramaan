import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/lib/api";
import { ask } from "@/lib/chat";
import { c, radius, type } from "@/lib/theme";
import type { ChatMessage, Citation } from "@/lib/types";
import { Empty, ErrorText, Icon, Loading } from "./ui";

/** The question being typed lives in the parent, so a suggested question can fill it in. */
export function AskPanel({ spaceId, input, setInput }: { spaceId: string; input: string; setInput: (q: string) => void }) {
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<FlatList<ChatMessage>>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let ignore = false;
    api<ChatMessage[]>(`/spaces/${spaceId}/chat`)
      .then((m) => !ignore && setMessages(m))
      .catch((e) => !ignore && setError(e instanceof Error ? e.message : "Could not load the conversation"));
    return () => {
      ignore = true;
      abort.current?.abort();
    };
  }, [spaceId]);

  async function send() {
    const q = input.trim();
    if (!q || busy) return;
    setInput("");
    setError("");
    setBusy(true);
    const tempId = `pending-${Date.now()}`;
    setMessages((m) => [
      ...(m ?? []),
      { id: `${tempId}-q`, role: "user", content: q, citations: [] },
      { id: tempId, role: "assistant", content: "", citations: [] },
    ]);
    const update = (fn: (msg: ChatMessage) => ChatMessage) => setMessages((m) => (m ?? []).map((x) => (x.id === tempId ? fn(x) : x)));
    abort.current = new AbortController();
    await ask(
      spaceId,
      q,
      {
        onToken: (t) => update((x) => ({ ...x, content: x.content + t })),
        onDone: ({ id, citations }) => update((x) => ({ ...x, id, citations })),
        onError: (msg) => {
          setError(msg);
          setMessages((m) => (m ?? []).filter((x) => x.id !== tempId || x.content));
        },
      },
      abort.current.signal
    ).catch(() => {});
    setBusy(false);
  }

  if (!messages && !error) return <Loading />;

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        ref={list}
        data={messages ?? []}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 16, paddingTop: 8, gap: 12, flexGrow: 1 }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          messages ? (
            <Empty
              icon="auto_awesome"
              title="Ask about this matter"
              text="Answers come only from the matter's documents and cite the page. If it isn't there, it says so."
            />
          ) : undefined
        }
        renderItem={({ item }) => <Bubble m={item} streaming={busy && item.id.startsWith("pending-") && item.role === "assistant"} />}
      />
      {error ? (
        <View style={{ paddingHorizontal: 16 }}>
          <ErrorText>{error}</ErrorText>
        </View>
      ) : null}
      <View style={[s.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder="Ask a question…"
          placeholderTextColor={c.label3}
          multiline
          style={s.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          onPress={send}
          disabled={!input.trim() || busy}
          style={[s.send, (!input.trim() || busy) && { opacity: 0.4 }]}
        >
          {busy ? <ActivityIndicator color="#fff" size="small" /> : <Icon name="arrow_upward" color="#fff" size={20} />}
        </Pressable>
      </View>
    </View>
  );
}

function Bubble({ m, streaming }: { m: ChatMessage; streaming: boolean }) {
  if (m.role === "user") {
    return (
      <View style={[s.bubble, s.user]}>
        <Text style={{ color: "#fff", fontSize: 15, lineHeight: 21 }}>{m.content}</Text>
      </View>
    );
  }
  // One chip per document page, in order of first mention.
  const pages = new Map<string, Citation>();
  for (const ct of m.citations) pages.set(`${ct.documentId}:${ct.page}`, pages.get(`${ct.documentId}:${ct.page}`) ?? ct);
  return (
    <View style={[s.bubble, s.assistant]}>
      {m.content ? (
        <Text style={[type.body, { lineHeight: 22 }]} selectable>
          {m.content.replace(/\s*\[\s*S\d+(?:\s*,\s*S\d+)*\s*\]/g, "")}
        </Text>
      ) : streaming ? (
        <ActivityIndicator color={c.brand} style={{ alignSelf: "flex-start" }} />
      ) : null}
      {pages.size ? (
        <View style={s.cites}>
          {[...pages.values()].map((ct) => (
            <View key={`${ct.documentId}:${ct.page}`} style={[s.cite, ct.status && ct.status !== "current" && { backgroundColor: c.orangeSoft }]}>
              <Icon name="description" size={14} color={ct.status && ct.status !== "current" ? c.orange : c.brand} />
              <Text style={{ fontSize: 12, fontWeight: "600", color: ct.status && ct.status !== "current" ? c.orange : c.brand }} numberOfLines={1}>
                {ct.docName}
                {ct.page ? ` · p. ${ct.page}` : ""}
                {ct.status === "outdated" ? " · older version" : ct.status === "deleted" ? " · deleted" : ""}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  bubble: { maxWidth: "88%", borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 10, gap: 10 },
  user: { alignSelf: "flex-end", backgroundColor: c.brand, borderBottomRightRadius: 6 },
  assistant: { alignSelf: "flex-start", backgroundColor: c.card, borderBottomLeftRadius: 6 },
  cites: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  cite: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: c.brandSoft, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, maxWidth: "100%" },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingTop: 8, backgroundColor: c.bg },
  input: { flex: 1, maxHeight: 120, backgroundColor: c.card, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, fontSize: 16, color: c.label },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.brand, alignItems: "center", justifyContent: "center" },
});
