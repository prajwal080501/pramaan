import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { fetchUpdateNow } from "@/components/UpdateBanner";
import * as Linking from "expo-linking";
import { useState } from "react";
import { router } from "expo-router";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Card, ErrorText, FadeIn, Hero, Icon, SectionTitle, Toggle as Switch } from "@/components/ui";
import { api } from "@/lib/api";
import { useCan, useSession } from "@/lib/session";
import { c, type } from "@/lib/theme";

import { ROLE_LABEL, type Role } from "@/lib/types";
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL || "https://web-s5qz.vercel.app";

export default function Settings() {
  const { me, signOut, switchFirm, refresh } = useSession();
  const canTeam = useCan("team");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  async function checkUpdates() {
    setChecking(true);
    try {
      if (await fetchUpdateNow()) {
        Alert.alert("Update downloaded", "Restart now to use the latest version?", [
          { text: "Later", style: "cancel" },
          { text: "Restart", onPress: () => void Updates.reloadAsync() },
        ]);
      } else Alert.alert("You're up to date", Updates.isEnabled ? "This is the latest version." : "Updates are off in development builds.");
    } catch {
      Alert.alert("Couldn't check", "Check your connection and try again.");
    } finally {
      setChecking(false);
    }
  }
  const save = (body: Partial<{ emailReminders: boolean; morningBrief: boolean }>) =>
    api("/auth/me", { method: "PATCH", body })
      .then(refresh)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not save"));

  if (!me) return null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["top"]}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <FadeIn>
          <Hero
            eyebrow={me.firm ? `${me.firm.name}${me.role ? ` · ${ROLE_LABEL[me.role as Role] ?? me.role}` : ""}` : null}
            title={me.name || me.email.split("@")[0]}
            subtitle={me.email}
            right={
              <View style={s.avatar}>
                <Text style={{ color: c.brand, fontSize: 22, fontWeight: "800" }}>{(me.name || me.email).slice(0, 1).toUpperCase()}</Text>
              </View>
            }
          />
        </FadeIn>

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

        <SectionTitle>App</SectionTitle>
        <Card style={{ padding: 0 }}>
          <Row icon="system_update" label={checking ? "Checking…" : "Check for updates"} onPress={() => void (checking ? null : checkUpdates())} />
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

        <Text style={[type.small, { textAlign: "center", marginTop: 24, color: c.label3 }]}>
          Pramaan {Constants.expoConfig?.version}
          {Updates.createdAt && !Updates.isEmbeddedLaunch ? ` · update of ${Updates.createdAt.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}
          {Updates.channel ? ` · ${Updates.channel}` : ""}
        </Text>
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
      <Switch value={value} onChange={onChange} />
    </View>
  );
}

function Row({ icon, label, onPress, danger, divider }: { icon: "open_in_new" | "logout" | "group" | "person_add" | "system_update"; label: string; onPress: () => void; danger?: boolean; divider?: boolean }) {
  return (
    <Pressable onPress={onPress} android_ripple={{ color: "rgba(0,113,227,0.08)" }} style={[s.row, divider && s.divider]}>
      <View style={[s.tile, danger && { backgroundColor: c.redSoft }]}>
        <Icon name={icon} size={18} color={danger ? c.red : c.brand} />
      </View>
      <Text style={[type.body, { flex: 1 }, danger && { color: c.red }]}>{label}</Text>
      {danger ? null : <Icon name="chevron_right" size={18} color={c.label3} />}
    </Pressable>
  );
}

const s = StyleSheet.create({
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" },
  tile: { width: 32, height: 32, borderRadius: 10, backgroundColor: c.brandSoft, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
});
