import { Stack, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { Button, Choice, ErrorText, Field, Loading, Screen } from "@/components/ui";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/useLoad";
import { CLIENT_TYPE_LABEL, type Client, type ClientType } from "@/lib/types";

const TYPES: ClientType[] = ["individual", "organisation"];

/** New client, or edit one (?id=). */
export default function EditClient() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = useLoad<Client>(id ? `/clients/${id}` : null);
  if (id && existing.loading) return <Loading />;
  return <ClientForm initial={existing.data} />;
}

function ClientForm({ initial }: { initial: Client | null }) {
  const [form, setForm] = useState({
    name: initial?.name ?? "",
    type: (initial?.type ?? "individual") as ClientType,
    contactPerson: initial?.contactPerson ?? "",
    phone: initial?.phone ?? "",
    email: initial?.email ?? "",
    address: initial?.address ?? "",
    gstin: initial?.gstin ?? "",
    notes: initial?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    if (!form.name.trim()) return setError("Enter the client's name");
    setBusy(true);
    setError("");
    const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, typeof v === "string" ? v.trim() || null : v]));
    try {
      if (initial) {
        await api(`/clients/${initial.id}`, { method: "PATCH", body });
        router.back();
      } else {
        const created = await api<Client>("/clients", { method: "POST", body });
        router.replace({ pathname: "/client/[id]", params: { id: created.id } });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
      setBusy(false);
    }
  }

  function remove() {
    if (!initial) return;
    Alert.alert(`Delete ${initial.name}?`, "Their matters stay, without a client.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          api(`/clients/${initial.id}`, { method: "DELETE" })
            .then(() => router.dismissTo("/clients"))
            .catch((e) => setError(e instanceof Error ? e.message : "Could not delete")),
      },
    ]);
  }

  return (
    <Screen style={{ gap: 12 }}>
      <Stack.Screen options={{ title: initial ? "Edit client" : "New client" }} />
      <Field label="Name" value={form.name} onChangeText={set("name")} autoFocus={!initial} />
      <Choice options={TYPES} value={form.type} onChange={set("type")} labels={CLIENT_TYPE_LABEL} />
      {form.type === "organisation" ? <Field label="Contact person" value={form.contactPerson} onChangeText={set("contactPerson")} /> : null}
      <Field label="Phone" value={form.phone} onChangeText={set("phone")} keyboardType="phone-pad" />
      <Field label="Email" value={form.email} onChangeText={set("email")} keyboardType="email-address" autoCapitalize="none" />
      <Field label="Address" value={form.address} onChangeText={set("address")} multiline />
      <Field label="GSTIN (optional)" value={form.gstin} onChangeText={set("gstin")} autoCapitalize="characters" />
      <Field label="Notes" value={form.notes} onChangeText={set("notes")} multiline />
      <ErrorText>{error}</ErrorText>
      <Button title={initial ? "Save" : "Add client"} onPress={save} busy={busy} />
      {initial ? (
        <View style={{ marginTop: 8 }}>
          <Button title="Delete client" kind="danger" onPress={remove} />
        </View>
      ) : null}
    </Screen>
  );
}
