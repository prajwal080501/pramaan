import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Button, Chip, ErrorText } from "@/components/ui";
import { api, newKey } from "@/lib/api";
import { relativeDay } from "@/lib/dates";
import { useCan } from "@/lib/session";
import { c, radius, type } from "@/lib/theme";
import { OUTCOME_LABEL, type CapturePreview, type Intent, type Outcome } from "@/lib/types";

type Kind = "hearing" | "reminder" | "note";
const KIND_LABEL: Record<Kind, string> = { hearing: "Hearing outcome", reminder: "Reminder", note: "Note" };
const OUTCOMES: Outcome[] = ["adjourned", "heard", "reserved", "not_reached", "disposed"];

/**
 * One line in plain words ("Sharma adjourned to 15/1 for reply", "file rejoinder by Friday"); the
 * API reads it with rules (no AI) and this screen shows what it understood before anything is saved.
 * Android keyboards have a mic key for dictation.
 */
export default function Capture() {
  const { day } = useLocalSearchParams<{ day?: string }>();
  const canMatters = useCan("matters");
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<CapturePreview | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [spaceId, setSpaceId] = useState<string | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const key = useRef(newKey());

  // Read the line as it is typed (debounced); nothing is written.
  useEffect(() => {
    const t = text.trim();
    if (!t) return;
    let ignore = false;
    const timer = setTimeout(() => {
      api<CapturePreview>("/diary/parse", { method: "POST", body: { text: t } })
        .then((p) => !ignore && setPreview(p))
        .catch(() => {});
    }, 300);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [text]);

  const live = text.trim() ? preview : null;
  const guessed: Kind = !live ? "note" : live.intent === "note" ? "note" : live.intent === "reminder" ? "reminder" : "hearing";
  const k: Kind = canMatters ? (kind ?? guessed) : "note";
  const oc: Outcome = outcome ?? live?.outcome ?? "adjourned";
  const sid = spaceId !== undefined ? spaceId : (live?.matches[0]?.id ?? null);
  const match = live?.matches.find((m) => m.id === sid);
  const date = live?.date ?? null;
  const needsDate = k === "reminder" || (k === "hearing" && oc === "adjourned");
  const missing = !text.trim() ? "Type something" : k !== "note" && !sid ? "Pick a matter" : needsDate && !date ? "Add a date, e.g. “on 15/1” or “next Monday”" : "";

  const summary = useMemo(() => {
    if (!live) return "";
    const parts = [];
    if (date) parts.push(relativeDay(date, live.today));
    if (live.time) parts.push(live.time);
    if (live.purpose) parts.push(`for ${live.purpose}`);
    return parts.join(" · ");
  }, [live, date]);

  async function save() {
    if (missing) return setError(missing);
    setSaving(true);
    setError("");
    const intent: Intent = k === "note" ? "note" : k === "reminder" ? "reminder" : oc === "adjourned" || date ? "adjournment" : "outcome";
    try {
      await api("/diary/capture", {
        method: "POST",
        body: {
          text: text.trim(),
          intent,
          outcome: k === "hearing" ? oc : undefined,
          spaceId: sid,
          date: k === "note" ? undefined : (date ?? undefined),
          time: k === "note" ? undefined : live?.time,
          purpose: k === "hearing" ? live?.purpose : undefined,
          hearingId: k === "hearing" ? match?.hearing?.id : undefined,
          day: day ?? undefined,
        },
        idempotent: key.current,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (e) {
      // Keep the key: a retry after a lost response must not save twice.
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior="height">
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
        <TextInput
          autoFocus
          value={text}
          onChangeText={setText}
          multiline
          placeholder={"e.g. Sharma adjourned to 15/1 for reply\nor: file rejoinder in Mehta by Friday"}
          placeholderTextColor={c.label3}
          style={s.input}
        />

        {canMatters ? (
          <View style={s.row}>
            {(Object.keys(KIND_LABEL) as Kind[]).map((x) => (
              <Chip key={x} label={KIND_LABEL[x]} active={k === x} onPress={() => setKind(x)} />
            ))}
          </View>
        ) : null}

        {k === "hearing" ? (
          <View style={{ gap: 8 }}>
            <Text style={type.caption}>Outcome</Text>
            <View style={s.row}>
              {OUTCOMES.map((o) => (
                <Chip key={o} label={OUTCOME_LABEL[o]} active={oc === o} onPress={() => setOutcome(o)} />
              ))}
            </View>
          </View>
        ) : null}

        {k !== "note" || (live?.matches.length ?? 0) > 0 ? (
          <View style={{ gap: 8 }}>
            <Text style={type.caption}>{k === "note" ? "Matter (optional)" : "Matter"}</Text>
            {live?.matches.length ? (
              <View style={s.row}>
                {live.matches.map((m) => (
                  <Chip key={m.id} label={m.name} active={sid === m.id} onPress={() => setSpaceId(sid === m.id ? null : m.id)} />
                ))}
              </View>
            ) : (
              <Text style={type.small}>Mention the matter by name, client or case number.</Text>
            )}
          </View>
        ) : null}

        {summary && k !== "note" ? (
          <View style={s.understood}>
            <Text style={type.caption}>Understood</Text>
            <Text style={type.body}>{summary}</Text>
          </View>
        ) : null}

        <ErrorText>{error}</ErrorText>
        <Button title={`Save ${KIND_LABEL[k].toLowerCase()}`} onPress={save} busy={saving} disabled={!text.trim()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  input: { minHeight: 110, backgroundColor: c.card, borderRadius: radius.lg, padding: 16, fontSize: 18, lineHeight: 25, color: c.label, textAlignVertical: "top" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  understood: { backgroundColor: c.brandSoft, borderRadius: radius.md, padding: 12, gap: 4 },
});
