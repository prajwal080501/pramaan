import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AskPanel } from "@/components/AskPanel";
import { DocumentsPanel } from "@/components/DocumentsPanel";
import { c } from "@/lib/theme";

type Tab = "ask" | "documents";

export default function MatterScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const [tab, setTab] = useState<Tab>("ask");
  const [draft, setDraft] = useState("");

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: name ?? "Matter" }} />
      <View style={s.segment}>
        {(["ask", "documents"] as const).map((t) => (
          <Pressable
            key={t}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t }}
            onPress={() => setTab(t)}
            style={[s.segmentItem, tab === t && s.segmentActive]}
          >
            <Text style={[s.segmentText, tab === t && { color: c.label }]}>{t === "ask" ? "Ask" : "Documents"}</Text>
          </Pressable>
        ))}
      </View>
      {/* Both stay mounted so switching tabs keeps the chat and the upload progress. */}
      <View style={{ flex: 1, display: tab === "ask" ? "flex" : "none" }}>
        <AskPanel spaceId={id} input={draft} setInput={setDraft} />
      </View>
      <View style={{ flex: 1, display: tab === "documents" ? "flex" : "none" }}>
        <DocumentsPanel
          spaceId={id}
          onAsk={(q) => {
            setDraft(q);
            setTab("ask");
          }}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  segment: { flexDirection: "row", marginHorizontal: 16, marginBottom: 8, padding: 3, borderRadius: 12, backgroundColor: "#e8e8ed" },
  segmentItem: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 10 },
  segmentActive: { backgroundColor: c.card, elevation: 1 },
  segmentText: { fontSize: 14, fontWeight: "600", color: c.label2 },
});
