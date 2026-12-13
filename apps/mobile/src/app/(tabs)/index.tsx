import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { OutcomeSheet } from "@/components/OutcomeSheet";
import { Card, Chip, Empty, ErrorText, Icon, Loading, SectionTitle } from "@/components/ui";
import { api } from "@/lib/api";
import { openPdf } from "@/lib/pdf";
import { addDays, dayLabel, relativeDay, timeOf } from "@/lib/dates";
import { useCan, useSession } from "@/lib/session";
import { c, radius, type } from "@/lib/theme";
import { OUTCOME_LABEL, type DiaryDay, type DiaryReminder, type Hearing } from "@/lib/types";

export default function Today() {
  const { me } = useSession();
  const canRecord = useCan("matters");
  const [day, setDay] = useState<string | null>(null);
  const [data, setData] = useState<DiaryDay | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [sheet, setSheet] = useState<Hearing | null>(null);
  const [toast, setToast] = useState("");
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  // Load the day (the API answers "today" in the user's time zone when no date is given).
  useEffect(() => {
    let ignore = false;
    api<DiaryDay>(`/diary${day ? `?date=${day}` : ""}`)
      .then((d) => {
        if (ignore) return;
        setData(d);
        setError("");
      })
      .catch((e) => !ignore && setError(e instanceof Error ? e.message : "Could not load the diary"))
      .finally(() => !ignore && setRefreshing(false));
    return () => {
      ignore = true;
    };
  }, [day, version]);

  // Back from Quick Capture or a matter: show what changed (the first focus is the initial load).
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) reload();
      focused.current = true;
    }, [reload])
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!data && !error) return <Loading />;
  const today = data?.today ?? "";
  const shown = data?.date ?? today;
  const isToday = shown === today;
  const empty = data && data.hearingCount === 0 && !data.pending.length && !data.due.overdue.length && !data.due.today.length && !data.notes.length;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["top"]}>
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              reload();
            }}
            colors={[c.brand]}
          />
        }
      >
        <Text style={type.small}>{me?.firm?.name}</Text>
        <View style={s.header}>
          <Text style={type.title}>{shown ? relativeDay(shown, today) : "Today"}</Text>
          <View style={{ flexDirection: "row", gap: 4 }}>
            <RoundButton icon="chevron_left" label="Previous day" onPress={() => setDay(addDays(shown, -1))} />
            {!isToday ? <RoundButton icon="today" label="Back to today" onPress={() => setDay(null)} /> : null}
            <RoundButton icon="chevron_right" label="Next day" onPress={() => setDay(addDays(shown, 1))} />
            <RoundButton icon="picture_as_pdf" label="Day sheet PDF" onPress={() => openPdf(`/diary/${shown}/pdf`, `Diary ${shown}`).catch((e) => setError(e instanceof Error ? e.message : "Could not open the PDF"))} />
          </View>
        </View>
        {shown ? <Text style={type.small}>{dayLabel(shown, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</Text> : null}

        {error ? (
          <View style={{ marginTop: 16 }}>
            <ErrorText>{error}</ErrorText>
          </View>
        ) : null}

        {data && data.pending.length > 0 ? (
          <>
            <SectionTitle>Outcome not recorded</SectionTitle>
            <Card style={{ padding: 0 }}>
              {data.pending.map((h, i) => (
                <HearingRow key={h.id} h={h} first={i === 0} today={today} showDate onRecord={canRecord ? () => setSheet(h) : undefined} />
              ))}
            </Card>
          </>
        ) : null}

        {data?.courts.map((court) => (
          <View key={court.court}>
            <SectionTitle>{court.court}</SectionTitle>
            <Card style={{ padding: 0 }}>
              {court.hearings.map((h, i) => (
                <HearingRow key={h.id} h={h} first={i === 0} today={today} onRecord={canRecord && h.status === "open" ? () => setSheet(h) : undefined} />
              ))}
            </Card>
          </View>
        ))}

        {data && data.due.overdue.length + data.due.today.length > 0 ? (
          <>
            <SectionTitle>Due</SectionTitle>
            <Card style={{ padding: 0 }}>
              {[...data.due.overdue, ...data.due.today].map((r, i) => (
                <DueRow key={r.id} r={r} first={i === 0} today={today} overdue={data.due.overdue.includes(r)} />
              ))}
            </Card>
          </>
        ) : null}

        {data && data.notes.length > 0 ? (
          <>
            <SectionTitle>Notes</SectionTitle>
            <Card style={{ gap: 12 }}>
              {data.notes.map((n) => (
                <View key={n.id}>
                  <Text style={type.body}>{n.text}</Text>
                  <Text style={type.small}>{[n.space?.name, n.author?.name ?? n.author?.email].filter(Boolean).join(" · ")}</Text>
                </View>
              ))}
            </Card>
          </>
        ) : null}

        {empty ? <Empty icon="event_available" title={isToday ? "A clear day" : "Nothing on this day"} text="Hearings, deadlines and notes show up here." /> : null}
      </ScrollView>

      {toast ? (
        <View style={s.toast}>
          <Icon name="check_circle" color="#fff" size={18} />
          <Text style={{ color: "#fff", fontWeight: "600", flex: 1 }}>{toast}</Text>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Quick capture"
        style={({ pressed }) => [s.fab, pressed && { opacity: 0.85 }]}
        onPress={() => router.push({ pathname: "/capture", params: shown && !isToday ? { day: shown } : {} })}
      >
        <Icon name="edit_note" color="#fff" size={22} />
        <Text style={{ color: "#fff", fontWeight: "700", fontSize: 15 }}>Capture</Text>
      </Pressable>

      <OutcomeSheet
        hearing={sheet}
        today={today}
        onClose={() => setSheet(null)}
        onSaved={(msg) => {
          setSheet(null);
          setToast(msg);
          reload();
        }}
      />
    </SafeAreaView>
  );
}

function RoundButton({ icon, label, onPress }: { icon: "chevron_left" | "chevron_right" | "today" | "picture_as_pdf"; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={s.round} hitSlop={6}>
      <Icon name={icon} color={c.brand} />
    </Pressable>
  );
}

function HearingRow({ h, first, today, showDate, onRecord }: { h: Hearing; first: boolean; today: string; showDate?: boolean; onRecord?: () => void }) {
  const done = h.status === "done";
  const sub = [h.space.caseNumber || h.space.matterNumber, h.space.client?.name, h.space.judge && `Before ${h.space.judge}`].filter(Boolean).join(" · ");
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/matter/[id]", params: { id: h.space.id, name: h.space.name } })}
      android_ripple={{ color: "rgba(0,0,0,0.05)" }}
      style={[s.row, !first && s.divider]}
    >
      <View style={{ width: 64 }}>
        {showDate ? <Text style={{ fontSize: 11, fontWeight: "600", color: c.orange }}>{relativeDay(new Date(h.dueAt).toLocaleDateString("en-CA"), today)}</Text> : null}
        <Text style={{ fontSize: 13, fontWeight: "600", color: c.label }}>{timeOf(h)}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={type.heading} numberOfLines={1}>
          {h.space.name}
        </Text>
        {sub ? (
          <Text style={type.small} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
        {h.lastTime && !done ? (
          <Text style={type.small} numberOfLines={2}>
            <Text style={{ color: c.label3 }}>Last time: </Text>
            {h.lastTime.text}
          </Text>
        ) : null}
        {done && h.outcome ? (
          <View style={{ flexDirection: "row", marginTop: 4 }}>
            <Chip label={OUTCOME_LABEL[h.outcome]} tone="green" />
          </View>
        ) : null}
      </View>
      {onRecord && !done ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Record outcome for ${h.space.name}`} onPress={onRecord} style={s.record} hitSlop={8}>
          <Text style={{ color: c.brand, fontWeight: "700", fontSize: 13 }}>Outcome</Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}

function DueRow({ r, first, today, overdue }: { r: DiaryReminder; first: boolean; today: string; overdue: boolean }) {
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/matter/[id]", params: { id: r.space.id, name: r.space.name } })}
      android_ripple={{ color: "rgba(0,0,0,0.05)" }}
      style={[s.row, !first && s.divider]}
    >
      <Icon name={overdue ? "error" : "schedule"} color={overdue ? c.orange : c.label2} />
      <View style={{ flex: 1 }}>
        <Text style={type.body} numberOfLines={2}>
          {r.title}
        </Text>
        <Text style={[type.small, overdue && { color: c.orange }]} numberOfLines={1}>
          {r.space.name} · {overdue ? `due ${relativeDay(new Date(r.dueAt).toLocaleDateString("en-CA"), today)}` : timeOf(r)}
        </Text>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 },
  round: { width: 38, height: 38, borderRadius: 19, backgroundColor: c.card, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  record: { backgroundColor: c.brandSoft, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, alignSelf: "center" },
  fab: {
    position: "absolute",
    right: 20,
    bottom: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: c.brand,
    paddingHorizontal: 20,
    height: 54,
    borderRadius: 27,
    elevation: 4,
  },
  toast: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 92,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: c.label,
    padding: 14,
    borderRadius: radius.md,
  },
});
