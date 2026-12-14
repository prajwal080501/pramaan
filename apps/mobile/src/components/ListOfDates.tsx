import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { api } from "@/lib/api";
import { parseTyped } from "@/lib/dates";
import { openPdf } from "@/lib/pdf";
import { toYmd } from "@/lib/format";
import { c, type } from "@/lib/theme";
import { useLoad } from "@/lib/useLoad";
import { shareHearingWithClient } from "@/lib/whatsapp";
import { Button, Card, ErrorText, Field, Icon, SectionTitle, Sheet } from "./ui";

interface Row {
  id: string;
  date: string;
  time: string | null;
  kind: "hearing" | "deadline" | "followup" | "other" | "event";
  event: string;
  status: "open" | "done" | null;
  noteId: string | null;
  source: { documentId: string; documentName: string; page: number | null } | null;
}

const KIND: Record<Row["kind"], string> = { hearing: "Hearing", deadline: "Deadline", followup: "Follow-up", other: "Reminder", event: "Event" };
const fmt = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

/** The matter's List of Dates (web: Matter → List of dates): add events, share hearing updates, print as PDF. */
export function ListOfDates({ spaceId, matterName, canEdit }: { spaceId: string; matterName: string; canEdit: boolean }) {
  const list = useLoad<{ rows: Row[] }>(`/spaces/${spaceId}/matter/list-of-dates`);
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const today = toYmd(new Date());

  async function add() {
    const date = typed.trim() ? parseTyped(typed) : today;
    if (!date) return setError("Type the date as DD/MM/YYYY");
    if (!text.trim()) return setError("Say what happened");
    setBusy(true);
    setError("");
    try {
      await api("/diary/notes", { method: "POST", body: { date, spaceId, text: text.trim() } });
      setAdding(false);
      setTyped("");
      setText("");
      list.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add");
    } finally {
      setBusy(false);
    }
  }

  function remove(r: Row) {
    Alert.alert("Remove this event?", r.event, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () =>
          api(`/diary/notes/${r.noteId}`, { method: "DELETE" })
            .then(list.reload)
            .catch((e) => Alert.alert("Couldn't remove", e instanceof Error ? e.message : "")),
      },
    ]);
  }

  async function print() {
    setPrinting(true);
    try {
      await openPdf(`/spaces/${spaceId}/matter/list-of-dates.pdf`, `List of Dates - ${matterName}`);
    } catch (e) {
      Alert.alert("Couldn't open the PDF", e instanceof Error ? e.message : "");
    } finally {
      setPrinting(false);
    }
  }

  const rows = list.data?.rows ?? [];
  return (
    <>
      <SectionTitle
        right={
          <View style={{ flexDirection: "row", gap: 4 }}>
            {canEdit ? <Button title="Add" kind="plain" icon="add" onPress={() => setAdding(true)} /> : null}
            <Button title="PDF" kind="plain" icon="print" busy={printing} onPress={print} />
          </View>
        }
      >
        List of dates
      </SectionTitle>
      <Card style={{ padding: 0 }}>
        {rows.length === 0 ? (
          <Text style={[type.small, { padding: 16 }]}>{list.data ? "No dates yet. Add events like filing and service." : "Loading…"}</Text>
        ) : (
          rows.map((r, i) => (
            <Pressable
              key={r.id}
              onLongPress={r.noteId && canEdit ? () => remove(r) : undefined}
              style={{ flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: i ? 0.5 : 0, borderTopColor: c.line }}
            >
              <View style={{ width: 82 }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: c.label }}>{fmt(r.date)}</Text>
                {r.time ? <Text style={type.small}>{r.time}</Text> : null}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[type.body, r.date > today && { color: c.label2 }]}>{r.event}</Text>
                <Text style={type.small}>
                  {KIND[r.kind]}
                  {r.status === "open" && r.date >= today ? " · Upcoming" : ""}
                  {r.source ? ` · ${r.source.documentName}${r.source.page ? `, p.${r.source.page}` : ""}` : ""}
                </Text>
                {r.kind === "hearing" && canEdit ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void shareHearingWithClient(spaceId, r.id)}
                    hitSlop={6}
                    style={{ flexDirection: "row", alignSelf: "flex-start", alignItems: "center", gap: 4, marginTop: 4, backgroundColor: "#e7f8ee", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}
                  >
                    <Icon name="chat" color="#128c4b" size={14} />
                    <Text style={{ color: "#128c4b", fontWeight: "700", fontSize: 12 }}>Update client</Text>
                  </Pressable>
                ) : null}
              </View>
            </Pressable>
          ))
        )}
      </Card>
      {rows.some((r) => r.noteId) && canEdit ? <Text style={[type.small, { marginTop: 6 }]}>Long-press an event you added to remove it.</Text> : null}

      <Sheet visible={adding} title="Add an event" onClose={() => setAdding(false)}>
        <Field label="Date" placeholder={`DD/MM/YYYY (blank for today)`} value={typed} onChangeText={setTyped} keyboardType="numbers-and-punctuation" />
        <Field label="What happened" placeholder="e.g. Plaint filed; notice served" value={text} onChangeText={setText} multiline />
        <ErrorText>{error}</ErrorText>
        <Button title="Add" onPress={add} busy={busy} />
      </Sheet>
    </>
  );
}
