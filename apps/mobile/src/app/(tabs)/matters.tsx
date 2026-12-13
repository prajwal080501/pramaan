import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Empty, ErrorText, Icon, Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { timeOf } from "@/lib/dates";
import { useCan } from "@/lib/session";
import { c, radius, type } from "@/lib/theme";
import type { Matter } from "@/lib/types";

export default function Matters() {
  const canCreate = useCan("matters");
  const [matters, setMatters] = useState<Matter[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [version, setVersion] = useState(0);
  const focused = useRef(false);

  useEffect(() => {
    let ignore = false;
    api<Matter[]>("/spaces")
      .then((m) => {
        if (ignore) return;
        setMatters(m);
        setError("");
      })
      .catch((e) => !ignore && setError(e instanceof Error ? e.message : "Could not load matters"))
      .finally(() => !ignore && setRefreshing(false));
    return () => {
      ignore = true;
    };
  }, [version]);

  // Refresh when coming back to the tab (not on the first focus: the effect above already loads).
  useFocusEffect(
    useCallback(() => {
      if (focused.current) setVersion((v) => v + 1);
      focused.current = true;
    }, [])
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!matters || !q) return matters ?? [];
    return matters.filter((m) =>
      [m.name, m.matterNumber, m.caseNumber, m.client?.name, m.court].some((v) => v?.toLowerCase().includes(q))
    );
  }, [matters, query]);

  if (!matters && !error) return <Loading />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["top"]}>
      <FlatList
        data={shown}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 10 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              setVersion((v) => v + 1);
            }}
            colors={[c.brand]}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={type.title}>Matters</Text>
              {canCreate ? (
                <Pressable onPress={() => router.push("/matter/new")} style={s.add} accessibilityLabel="New matter">
                  <Icon name="add" color="#fff" size={22} />
                </Pressable>
              ) : null}
            </View>
            <View style={s.search}>
              <Icon name="search" color={c.label3} size={18} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search name, case no., client"
                placeholderTextColor={c.label3}
                style={{ flex: 1, fontSize: 16, color: c.label, paddingVertical: 10 }}
                returnKeyType="search"
              />
            </View>
            <ErrorText>{error}</ErrorText>
          </View>
        }
        ListEmptyComponent={
          matters ? (
            <Empty
              icon="folder_open"
              title={query ? "No matching matters" : "No matters yet"}
              text={query ? "Try another name or number." : "Tap + to open your first matter."}
            />
          ) : undefined
        }
        renderItem={({ item: m }) => (
          <Pressable
            onPress={() => router.push({ pathname: "/matter/[id]", params: { id: m.id, name: m.name } })}
            android_ripple={{ color: "rgba(0,0,0,0.05)" }}
            style={s.item}
          >
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={type.heading} numberOfLines={1}>
                {m.name}
              </Text>
              <Text style={type.small} numberOfLines={1}>
                {[m.caseNumber || m.matterNumber, m.client?.name, m.court].filter(Boolean).join(" · ") || `${m._count.documents} documents`}
              </Text>
              {m.nextReminder || m.overdueReminders ? (
                <Text style={[type.small, m.overdueReminders ? { color: c.orange } : null]} numberOfLines={1}>
                  {m.overdueReminders ? `${m.overdueReminders} overdue · ` : ""}
                  {m.nextReminder
                    ? `Next: ${m.nextReminder.title} · ${new Date(m.nextReminder.dueAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${m.nextReminder.allDay ? "" : timeOf(m.nextReminder)}`
                    : ""}
                </Text>
              ) : null}
            </View>
            <Icon name="chevron_right" color={c.label3} />
          </Pressable>
        )}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  add: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.brand, alignItems: "center", justifyContent: "center" },
  search: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.card, borderRadius: radius.md, paddingHorizontal: 12 },
  item: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: c.card, borderRadius: radius.lg, padding: 16, overflow: "hidden" },
});
