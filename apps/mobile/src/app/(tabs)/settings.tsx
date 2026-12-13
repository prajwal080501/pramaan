import Constants from "expo-constants";
import * as Linking from "expo-linking";
import { useState } from "react";
import { router } from "expo-router";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Card, ErrorText, Icon, SectionTitle } from "@/components/ui";
import { api } from "@/lib/api";
import { useCan, useSession } from "@/lib/session";
import { c, type } from "@/lib/theme";

import { ROLE_LABEL, type Role } from "@/lib/types";
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL || "https://web-s5qz.vercel.app";

export default function Settings() {
  const { me, signOut, switchFirm, refresh } = useSession();
  const canTeam = useCan("team");
  const [error, setError] = useState("");
  const save = (body: Partial<{ emailReminders: boolean; morningBrief: boolean }>) =>
    api("/auth/me", { method: "PATCH", body })
      .then(refresh)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not save"));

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
                      <Text style={type.small}>{ROLE_LABEL[f.role as Role] ?? f.role}</Text>
                    </View>
                    {current ? <Icon name="check" color={c.brand} /> : null}
                  </Pressable>
                );
              })}
            </Card>
          </>
        ) : null}
        <ErrorText>{error}</ErrorText>

        <SectionTitle>Firm</SectionTitle>
        <Card style={{ padding: 0 }}>
          {canTeam ? <Row icon="group" label="Team and invitations" onPress={() => router.push("/team")} /> : null}
          <Row icon="person_add" label="Join a firm with an invite link" divider={canTeam} onPress={() => router.push("/join")} />
          <Row icon="open_in_new" label="Open Pramaan on the web" divider onPress={() => Linking.openURL(WEB_URL)} />
        </Card>

        <SectionTitle>Notifications</SectionTitle>
        <Card style={{ padding: 0 }}>
          <Toggle label="Email me reminders" value={me.emailReminders} onChange={(v) => save({ emailReminders: v })} />
          <Toggle label="Morning brief by email" hint="Today's hearings and deadlines, around 7 am" value={me.morningBrief} onChange={(v) => save({ morningBrief: v })} divider />
          <View style={[s.row, s.divider]}>
            <Icon name="schedule" />
            <Text style={[type.body, { flex: 1 }]}>Time zone</Text>
            <Text style={type.small}>{me.timezone}</Text>
          </View>
        </Card>

        <SectionTitle>Account</SectionTitle>
        <Card style={{ padding: 0 }}>
          <Row
            icon="logout"
            label="Log out"
            danger
            onPress={() =>
              Alert.alert("Log out?", "You'll need your password to sign in again.", [
                { text: "Cancel", style: "cancel" },
                { text: "Log out", style: "destructive", onPress: () => void signOut() },
              ])
            }
          />
        </Card>

        <Text style={[type.small, { textAlign: "center", marginTop: 24, color: c.label3 }]}>Pramaan {Constants.expoConfig?.version}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function Toggle({ label, hint, value, onChange, divider }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; divider?: boolean }) {
  return (
    <View style={[s.row, divider && s.divider]}>
      <View style={{ flex: 1 }}>
        <Text style={type.body}>{label}</Text>
        {hint ? <Text style={type.small}>{hint}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: c.brand }} />
    </View>
  );
}

function Row({ icon, label, onPress, danger, divider }: { icon: "open_in_new" | "logout" | "group" | "person_add"; label: string; onPress: () => void; danger?: boolean; divider?: boolean }) {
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
