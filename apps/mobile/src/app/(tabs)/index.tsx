import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { OutcomeSheet } from "@/components/OutcomeSheet";
import { Card, Chip, Empty, ErrorText, FadeIn, Hero, HeroButton, Icon, Loading, Pressy, SectionTitle, tick } from "@/components/ui";
import { api } from "@/lib/api";
import { openPdf } from "@/lib/pdf";
import { shareHearingWithClient } from "@/lib/whatsapp";
import { addDays, dayLabel, relativeDay, timeOf } from "@/lib/dates";
import { useCan, useSession } from "@/lib/session";
import { c, gradient, radius, shadow, type } from "@/lib/theme";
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
        <FadeIn>
          <Hero
            eyebrow={me?.firm?.name}
            title={shown ? relativeDay(shown, today) : "Today"}
            subtitle={shown ? dayLabel(shown, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : null}
            right={
              <HeroButton
                icon="picture_as_pdf"
                label="Day sheet PDF"
                onPress={() => openPdf(`/diary/${shown}/pdf`, `Diary ${shown}`).catch((e) => setError(e instanceof Error ? e.message : "Could not open the PDF"))}
              />
            }
          >
            <View style={{ flexDirection: "row", gap: 8 }}>
              <HeroStat value={data?.hearingCount ?? 0} label={data?.hearingCount === 1 ? "hearing" : "hearings"} />
              <HeroStat value={(data?.due.overdue.length ?? 0) + (data?.due.today.length ?? 0)} label="due" warn={!!data?.due.overdue.length} />
              <HeroStat value={data?.pending.length ?? 0} label="to record" warn={!!data?.pending.length} />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <HeroButton icon="chevron_left" label="Previous day" onPress={() => setDay(addDays(shown, -1))} />
              <Pressy
                accessibilityRole="button"
                accessibilityLabel="Back to today"
                haptic="select"
                disabled={isToday}
                onPress={() => setDay(null)}
                style={[s.todayPill, isToday && { backgroundColor: "rgba(255,255,255,0.95)" }]}
              >
                <Text style={{ color: isToday ? c.brand : "#fff", fontWeight: "700", fontSize: 14 }}>{isToday ? "Today" : "Back to today"}</Text>
              </Pressy>
              <HeroButton icon="chevron_right" label="Next day" onPress={() => setDay(addDays(shown, 1))} />
            </View>
          </Hero>
        </FadeIn>

        {error ? (
          <View style={{ marginTop: 16 }}>
            <ErrorText>{error}</ErrorText>
          </View>
        ) : null}

        <FadeIn key={shown} delay={80}>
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
                <HearingRow key={h.id} h={h} first={i === 0} today={today} onRecord={canRecord && h.status === "open" ? () => setSheet(h) : undefined}
                  onShare={canRecord ? () => void shareHearingWithClient(h.space.id, h.id) : undefined}
                />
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
        </FadeIn>
      </ScrollView>

      {toast ? (
        <FadeIn key={toast} style={s.toast}>
          <Icon name="check_circle" color="#5ee38a" size={20} />
          <Text style={{ color: "#fff", fontWeight: "600", flex: 1 }}>{toast}</Text>
        </FadeIn>
      ) : null}

      <Pressy
        accessibilityRole="button"
        accessibilityLabel="Quick capture"
        haptic="light"
        scaleTo={0.92}
        style={s.fab}
        onPress={() => router.push({ pathname: "/capture", params: shown && !isToday ? { day: shown } : {} })}
      >
        <Icon name="edit_note" color="#fff" size={22} />
        <Text style={{ color: "#fff", fontWeight: "700", fontSize: 15 }}>Capture</Text>
      </Pressy>

      <OutcomeSheet
        hearing={sheet}
        today={today}
        onClose={() => setSheet(null)}
        onSaved={(msg) => {
          tick("success");
          setSheet(null);
          setToast(msg);
          reload();
        }}
      />
    </SafeAreaView>
  );
}

function HeroStat({ value, label, warn }: { value: number; label: string; warn?: boolean }) {
  return (
    <View style={s.heroStat}>
      <Text style={{ color: "#fff", fontSize: 22, fontWeight: "800" }}>{value}</Text>
      <Text style={{ color: warn ? "#ffd8b0" : "rgba(255,255,255,0.85)", fontSize: 12, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

function HearingRow({ h, first, today, showDate, onRecord, onShare }: { h: Hearing; first: boolean; today: string; showDate?: boolean; onRecord?: () => void; onShare?: () => void }) {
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
          <View style={{ flexDirection: "row", marginTop: 4, gap: 8 }}>
            <Chip label={OUTCOME_LABEL[h.outcome]} tone="green" />
            {onShare ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Update ${h.space.name}'s client on WhatsApp`} onPress={onShare} hitSlop={6} style={s.wa}>
                <Icon name="chat" color="#128c4b" size={14} />
                <Text style={{ color: "#128c4b", fontWeight: "700", fontSize: 12 }}>Update client</Text>
              </Pressable>
            ) : null}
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
  heroStat: { flex: 1, backgroundColor: "rgba(255,255,255,0.16)", borderRadius: 16, paddingVertical: 10, paddingHorizontal: 12 },
  todayPill: { flex: 1, height: 38, borderRadius: 19, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  wa: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#e7f8ee", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  record: { backgroundColor: c.brandSoft, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, alignSelf: "center" },
  fab: {
    position: "absolute",
    right: 20,
    bottom: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: c.brand,
    experimental_backgroundImage: gradient,
    paddingHorizontal: 22,
    height: 56,
    borderRadius: 28,
    boxShadow: shadow.raised,
  },
  toast: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 92,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(29,29,31,0.94)",
    padding: 14,
    borderRadius: radius.lg,
    boxShadow: "0px 10px 30px rgba(0,0,0,0.25)",
  },
});
