import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AskPanel } from "@/components/AskPanel";
import { DocumentsPanel } from "@/components/DocumentsPanel";
import { MatterBilling } from "@/components/MatterBilling";
import { MatterDetails } from "@/components/MatterDetails";
import { useSession } from "@/lib/session";
import { c } from "@/lib/theme";

type Tab = "ask" | "documents" | "details" | "billing";
const LABEL: Record<Tab, string> = { ask: "Ask", documents: "Documents", details: "Details", billing: "Billing" };

/** One matter, with the web app's panels as tabs. Each tab shows only for roles that may use it. */
export default function MatterScreen() {
  const { id, name, tab: initial } = useLocalSearchParams<{ id: string; name?: string; tab?: Tab }>();
  const perms = useSession().me?.permissions ?? [];
  const tabs = (["ask", "documents", "details", "billing"] as Tab[]).filter(
    (t) =>
      (t === "ask" && perms.includes("chat")) ||
      (t === "documents" && perms.includes("documents")) ||
      (t === "details" && perms.includes("matters.view")) ||
      (t === "billing" && (perms.includes("billing") || perms.includes("billing.time")))
  );
  const [tab, setTab] = useState<Tab>(initial && tabs.includes(initial) ? initial : (tabs[0] ?? "details"));
  const [title, setTitle] = useState(name ?? "Matter");
  const [draft, setDraft] = useState("");
  // Mount a panel the first time it's opened, then keep it (chat and uploads survive tab switches).
  const [seen, setSeen] = useState<Set<Tab>>(new Set([tab]));
  const open = (t: Tab) => {
    setTab(t);
    setSeen((s) => (s.has(t) ? s : new Set(s).add(t)));
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title }} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.segment}>
        {tabs.map((t) => (
          <Pressable key={t} accessibilityRole="tab" accessibilityState={{ selected: tab === t }} onPress={() => open(t)} style={[s.segmentItem, tab === t && s.segmentActive]}>
            <Text style={[s.segmentText, tab === t && { color: c.label }]}>{LABEL[t]}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {seen.has("ask") ? (
        <View style={{ flex: 1, display: tab === "ask" ? "flex" : "none" }}>
          <AskPanel spaceId={id} input={draft} setInput={setDraft} />
        </View>
      ) : null}
      {seen.has("documents") ? (
        <View style={{ flex: 1, display: tab === "documents" ? "flex" : "none" }}>
          <DocumentsPanel
            matterName={title}
            spaceId={id}
            onAsk={(q) => {
              setDraft(q);
              open("ask");
            }}
          />
        </View>
      ) : null}
      {seen.has("details") ? (
        <View style={{ flex: 1, display: tab === "details" ? "flex" : "none" }}>
          <MatterDetails spaceId={id} onRenamed={setTitle} />
        </View>
      ) : null}
      {seen.has("billing") ? (
        <View style={{ flex: 1, display: tab === "billing" ? "flex" : "none" }}>
          <MatterBilling spaceId={id} />
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  segment: { flexDirection: "row", marginHorizontal: 16, marginBottom: 8, padding: 3, borderRadius: 12, backgroundColor: "#e8e8ed", flexGrow: 1 },
  segmentItem: { flexGrow: 1, alignItems: "center", paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  segmentActive: { backgroundColor: c.card, elevation: 1 },
  segmentText: { fontSize: 14, fontWeight: "600", color: c.label2 },
});
