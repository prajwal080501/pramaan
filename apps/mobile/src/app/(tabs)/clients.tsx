import { router } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Empty, ErrorText, Icon, Loading, Pill } from "@/components/ui";
import { initials } from "@/lib/format";
import { useLoad } from "@/lib/useLoad";
import { c, radius, type } from "@/lib/theme";
import { CLIENT_TYPE_LABEL, type ClientListItem } from "@/lib/types";

export default function Clients() {
  const { data, error, loading, refreshing, refresh } = useLoad<{ clients: ClientListItem[] }>("/clients");
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = data?.clients ?? [];
    return q ? all.filter((x) => [x.name, x.contactPerson, x.email, x.phone].some((v) => v?.toLowerCase().includes(q))) : all;
  }, [data, query]);

  if (loading) return <Loading />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["top"]}>
      <FlatList
        data={shown}
        keyExtractor={(x) => x.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 10 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[c.brand]} />}
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 4 }}>
            <View style={s.titleRow}>
              <Text style={type.title}>Clients</Text>
              <Pressable onPress={() => router.push("/client/edit")} style={s.add} accessibilityLabel="New client">
                <Icon name="add" color="#fff" size={22} />
              </Pressable>
            </View>
            <View style={s.search}>
              <Icon name="search" color={c.label3} size={18} />
              <TextInput value={query} onChangeText={setQuery} placeholder="Search clients" placeholderTextColor={c.label3} style={s.searchInput} />
            </View>
            <ErrorText>{error}</ErrorText>
          </View>
        }
        ListEmptyComponent={
          data ? <Empty icon="group" title={query ? "No matching clients" : "No clients yet"} text="Add the people and companies you act for, then link matters to them." /> : undefined
        }
        renderItem={({ item: x }) => (
          <Pressable onPress={() => router.push({ pathname: "/client/[id]", params: { id: x.id } })} android_ripple={{ color: "rgba(0,0,0,0.05)" }} style={s.item}>
            <View style={s.avatar}>
              <Text style={{ color: c.brand, fontWeight: "700" }}>{initials(x.name)}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={type.heading} numberOfLines={1}>
                {x.name}
              </Text>
              <Text style={type.small} numberOfLines={1}>
                {[CLIENT_TYPE_LABEL[x.type], `${x.openMatters} open of ${x.matters} matters`].join(" · ")}
              </Text>
            </View>
            {x.overdueReminders ? <Pill label={`${x.overdueReminders} overdue`} tone="orange" /> : <Icon name="chevron_right" color={c.label3} />}
          </Pressable>
        )}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  add: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.brand, alignItems: "center", justifyContent: "center" },
  search: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.card, borderRadius: radius.md, paddingHorizontal: 12 },
  searchInput: { flex: 1, fontSize: 16, color: c.label, paddingVertical: 10 },
  item: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.card, borderRadius: radius.lg, padding: 14, overflow: "hidden" },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: c.brandSoft, alignItems: "center", justifyContent: "center" },
});
