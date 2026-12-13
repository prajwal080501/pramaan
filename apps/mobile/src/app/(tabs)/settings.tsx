import Constants from "expo-constants";
import * as Linking from "expo-linking";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Card, ErrorText, Icon, SectionTitle } from "@/components/ui";
import { useSession } from "@/lib/session";
import { c, type } from "@/lib/theme";

const ROLE_LABEL: Record<string, string> = { admin: "Admin", lawyer: "Lawyer", staff: "Staff", accounts: "Accounts" };
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL || "https://web-s5qz.vercel.app";

export default function Settings() {
  const { me, signOut, switchFirm } = useSession();
  const [error, setError] = useState("");

  if (!me) return null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["top"]}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <Text style={type.title}>Me</Text>

        <Card style={{ flexDirection: "row", alignItems: "center", gap: 14, marginTop: 16 }}>
          <View style={s.avatar}>
            <Text style={{ color: "#fff", fontSize: 20, fontWeight: "700" }}>{(me.name || me.email).slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={type.heading}>{me.name || me.email}</Text>
            <Text style={type.small}>{me.email}</Text>
          </View>
        </Card>

        {me.firms.length > 0 ? (
          <>
            <SectionTitle>{me.firms.length > 1 ? "Firms" : "Firm"}</SectionTitle>
            <Card style={{ padding: 0 }}>
              {me.firms.map((f, i) => {
                const current = f.id === me.firm?.id;
                return (
                  <Pressable
                    key={f.id}
                    disabled={current}
                    onPress={() => switchFirm(f.id).catch((e) => setError(e instanceof Error ? e.message : "Could not switch"))}
                    android_ripple={{ color: "rgba(0,0,0,0.05)" }}
                    style={[s.row, i > 0 && s.divider]}
                  >
                    <Icon name="business" />
                    <View style={{ flex: 1 }}>
                      <Text style={type.body}>{f.name}</Text>
                      <Text style={type.small}>{ROLE_LABEL[f.role] ?? f.role}</Text>
                    </View>
                    {current ? <Icon name="check" color={c.brand} /> : null}
                  </Pressable>
                );
              })}
            </Card>
          </>
        ) : null}
        <ErrorText>{error}</ErrorText>

        <SectionTitle>More</SectionTitle>
        <Card style={{ padding: 0 }}>
          <Row icon="open_in_new" label="Billing, clients and team (web)" onPress={() => Linking.openURL(WEB_URL)} />
          <Row
            icon="logout"
            label="Log out"
            danger
            divider
            onPress={() =>
              Alert.alert("Log out?", "You'll need your password to sign in again.", [
                { text: "Cancel", style: "cancel" },
                { text: "Log out", style: "destructive", onPress: () => void signOut() },
              ])
            }
          />
        </Card>

        <Text style={[type.small, { textAlign: "center", marginTop: 24, color: c.label3 }]}>Verbatix {Constants.expoConfig?.version}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ icon, label, onPress, danger, divider }: { icon: "open_in_new" | "logout"; label: string; onPress: () => void; danger?: boolean; divider?: boolean }) {
  return (
    <Pressable onPress={onPress} android_ripple={{ color: "rgba(0,0,0,0.05)" }} style={[s.row, divider && s.divider]}>
      <Icon name={icon} color={danger ? c.red : c.label2} />
      <Text style={[type.body, { flex: 1 }, danger && { color: c.red }]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: c.brand, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
});
