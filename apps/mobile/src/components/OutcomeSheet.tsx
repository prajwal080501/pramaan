import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/lib/api";
import { offerClientUpdate } from "@/lib/whatsapp";
import { addDays, addMonths, parseTyped, relativeDay } from "@/lib/dates";
import { c, radius, type } from "@/lib/theme";
import { OUTCOME_LABEL, type Hearing, type Outcome } from "@/lib/types";
import { Button, Chip, ErrorText, Field } from "./ui";

const ORDER: Outcome[] = ["adjourned", "heard", "reserved", "not_reached", "disposed"];
/** Outcomes that usually come with a next date. */
const WITH_DATE: Outcome[] = ["adjourned", "heard", "not_reached"];

/** Record what happened at a hearing; adjournments carry the next date. */
export function OutcomeSheet({ hearing, today, onClose, onSaved }: { hearing: Hearing | null; today: string; onClose: () => void; onSaved: (msg: string) => void }) {
  const insets = useSafeAreaInsets();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const reset = () => {
    setOutcome(null);
    setDate(null);
    setTyped("");
    setNote("");
    setError("");
  };
  const close = () => {
    reset();
    onClose();
  };

  const presets: [string, string][] = [
    ["Tomorrow", addDays(today, 1)],
    ["1 week", addDays(today, 7)],
    ["2 weeks", addDays(today, 14)],
    ["1 month", addMonths(today, 1)],
  ];
  const nextDate = date ?? (typed ? parseTyped(typed) : null);

  async function save() {
    if (!hearing || !outcome) return;
    if (outcome === "adjourned" && !nextDate) return setError("Pick the next date");
    if (typed && !nextDate) return setError("Type the date as DD/MM/YYYY");
    setBusy(true);
    setError("");
    try {
      await api(`/diary/hearings/${hearing.id}/outcome`, {
        method: "POST",
        idempotent: true,
        body: { outcome, nextDate: nextDate ?? undefined, note: note.trim() || undefined },
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onSaved(nextDate ? `${OUTCOME_LABEL[outcome]} · next ${relativeDay(nextDate, today)}` : `${OUTCOME_LABEL[outcome]} recorded`);
      reset();
      offerClientUpdate(hearing.space.id, hearing.id, hearing.space.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={!!hearing} transparent animationType="slide" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={s.backdrop} onPress={close} accessibilityLabel="Close" />
      <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
        <View style={s.grabber} />
        <Text style={type.heading} numberOfLines={1}>
          {hearing?.space.name}
        </Text>
        <Text style={[type.small, { marginBottom: 12 }]}>What happened today?</Text>
        <View style={s.row}>
          {ORDER.map((o) => (
            <Chip key={o} label={OUTCOME_LABEL[o]} active={outcome === o} onPress={() => setOutcome(o)} />
          ))}
        </View>
        {outcome && WITH_DATE.includes(outcome) ? (
          <>
            <Text style={[type.caption, { marginTop: 16, marginBottom: 8 }]}>{outcome === "adjourned" ? "Next date" : "Next date (optional)"}</Text>
            <View style={s.row}>
              {presets.map(([label, d]) => (
                <Chip
                  key={label}
                  label={label}
                  active={date === d}
                  onPress={() => {
                    setDate(date === d ? null : d);
                    setTyped("");
                  }}
                />
              ))}
            </View>
            <Field
              placeholder="or type DD/MM/YYYY"
              value={typed}
              onChangeText={(t) => {
                setTyped(t);
                setDate(null);
              }}
              keyboardType="numbers-and-punctuation"
              style={{ marginTop: 10 }}
            />
            {nextDate ? <Text style={[type.small, { marginTop: 6 }]}>Next hearing: {relativeDay(nextDate, today)}</Text> : null}
          </>
        ) : null}
        {outcome ? <Field placeholder="Note (optional), e.g. reply to be filed" value={note} onChangeText={setNote} style={{ marginTop: 12 }} /> : null}
        <View style={{ marginTop: 12, gap: 10 }}>
          <ErrorText>{error}</ErrorText>
          <Button title="Save" onPress={save} busy={busy} disabled={!outcome} />
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.3)" },
  sheet: { backgroundColor: c.card, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 20, paddingTop: 10 },
  grabber: { alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: c.line, marginBottom: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
