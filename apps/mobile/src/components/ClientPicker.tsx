import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Text, TextInput } from "react-native";
import { api } from "@/lib/api";
import { c, radius } from "@/lib/theme";
import type { ClientListItem } from "@/lib/types";
import { Card, Row, Sheet } from "./ui";

export type PickedClient = { id: string; name: string } | null;

/** Pick one of the firm's clients (searched on the server), or none. */
export function ClientPicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (c: PickedClient) => void }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<ClientListItem[]>([]);

  useEffect(() => {
    if (!visible) return;
    let ignore = false;
    const t = setTimeout(() => {
      api<{ clients: ClientListItem[] }>(`/clients${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`)
        .then((r) => !ignore && setRows(r.clients))
        .catch(() => {});
    }, 200);
    return () => {
      ignore = true;
      clearTimeout(t);
    };
  }, [q, visible]);

  return (
    <Sheet visible={visible} title="Client" onClose={onClose}>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Search clients"
        placeholderTextColor={c.label3}
        style={{ backgroundColor: c.fill, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16, color: c.label }}
      />
      <Card style={{ padding: 0, backgroundColor: c.fill }}>
        <Row first title="No client" icon="block" onPress={() => onPick(null)} right={<Text />} />
        {rows.map((r) => (
          <Row key={r.id} title={r.name} subtitle={r.contactPerson} icon="person" onPress={() => onPick({ id: r.id, name: r.name })} right={<Text />} />
        ))}
        <Row
          title="New client…"
          icon="person_add"
          onPress={() => {
            onClose();
            router.push("/client/edit");
          }}
        />
      </Card>
    </Sheet>
  );
}
