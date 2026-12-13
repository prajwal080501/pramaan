import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, Text } from "react-native";
import { ClientPicker, type PickedClient } from "@/components/ClientPicker";
import { Button, ErrorText, Field, Icon, Screen } from "@/components/ui";
import { api } from "@/lib/api";
import { c, radius, type } from "@/lib/theme";

/** New matter: name, number and client; court details are optional and go in a follow-up PATCH. */
export default function NewMatter() {
  const params = useLocalSearchParams<{ clientId?: string; clientName?: string }>();
  const [name, setName] = useState("");
  const [matterNumber, setMatterNumber] = useState("");
  const [client, setClient] = useState<PickedClient>(params.clientId ? { id: params.clientId, name: params.clientName ?? "Client" } : null);
  const [court, setCourt] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [judge, setJudge] = useState("");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    if (!name.trim()) return setError("Give the matter a name");
    setBusy(true);
    setError("");
    try {
      const m = await api<{ id: string; name: string }>("/spaces", {
        method: "POST",
        body: { name: name.trim(), matterNumber: matterNumber.trim() || undefined, clientId: client?.id ?? null },
      });
      if (court.trim() || caseNumber.trim() || judge.trim()) {
        await api(`/spaces/${m.id}/matter`, {
          method: "PATCH",
          body: { court: court.trim() || null, caseNumber: caseNumber.trim() || null, judge: judge.trim() || null },
        });
      }
      router.replace({ pathname: "/matter/[id]", params: { id: m.id, name: m.name } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the matter");
      setBusy(false);
    }
  }

  return (
    <Screen style={{ gap: 12 }}>
      <Field label="Matter name" placeholder="e.g. Sharma v. Mehta Constructions" value={name} onChangeText={setName} autoFocus />
      <Text style={type.small}>Client</Text>
      <Pressable
        onPress={() => setPicking(true)}
        style={{ flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: c.card, borderRadius: radius.md, padding: 14 }}
      >
        <Icon name="person" />
        <Text style={[type.body, { flex: 1 }, !client && { color: c.label3 }]}>{client?.name ?? "No client"}</Text>
        <Icon name="expand_more" color={c.label3} />
      </Pressable>
      <Field label="Matter number (optional)" value={matterNumber} onChangeText={setMatterNumber} />
      <Field label="Court (optional)" placeholder="e.g. Bombay High Court" value={court} onChangeText={setCourt} />
      <Field label="Case number (optional)" placeholder="e.g. CS 412/2025" value={caseNumber} onChangeText={setCaseNumber} />
      <Field label="Judge (optional)" value={judge} onChangeText={setJudge} />
      <ErrorText>{error}</ErrorText>
      <Button title="Create matter" onPress={create} busy={busy} />
      <ClientPicker
        visible={picking}
        onClose={() => setPicking(false)}
        onPick={(x) => {
          setClient(x);
          setPicking(false);
        }}
      />
    </Screen>
  );
}
