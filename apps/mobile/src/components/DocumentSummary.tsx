import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import { api } from "@/lib/api";
import { openPdf } from "@/lib/pdf";
import { c, radius, type } from "@/lib/theme";
import type { DocumentRow } from "@/lib/types";
import { Button, FadeIn, Icon, Pressy, Sheet, tick } from "./ui";

type SummaryState =
  | { status: "loading" | "generating" }
  | { status: "ready"; summary: string; suggestedQuestions: string[] }
  | { status: "unavailable"; reason: string };

/**
 * "About this document": the saved summary of this version. The first open of a version writes it
 * (one small AI call on the server); every later open reads it from the database.
 */
export function DocumentSummary({
  spaceId,
  doc,
  onClose,
  onAsk,
  onSummary,
}: {
  spaceId: string;
  doc: DocumentRow | null;
  onClose: () => void;
  onAsk: (q: string) => void;
  onSummary: (docId: string, summary: string, suggestedQuestions: string[]) => void;
}) {
  return (
    <Sheet visible={!!doc} title="About this document" onClose={onClose}>
      {doc ? <Body key={doc.id} spaceId={spaceId} doc={doc} onClose={onClose} onAsk={onAsk} onSummary={onSummary} /> : null}
    </Sheet>
  );
}

function Body({ spaceId, doc, onClose, onAsk, onSummary }: { spaceId: string; doc: DocumentRow; onClose: () => void; onAsk: (q: string) => void; onSummary: (docId: string, summary: string, q: string[]) => void }) {
  const [state, setState] = useState<SummaryState>(
    doc.summary ? { status: "ready", summary: doc.summary, suggestedQuestions: doc.suggestedQuestions ?? [] } : { status: "loading" }
  );
  const [opening, setOpening] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (doc.summary) return;
    let ignore = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const load = () =>
      api<SummaryState>(`/spaces/${spaceId}/documents/${doc.id}/summary`)
        .then((s) => {
          if (ignore) return;
          if (s.status === "generating" && tries++ < 12) {
            setState(s);
            timer = setTimeout(load, 2500);
            return;
          }
          if (s.status === "ready") {
            tick("success");
            onSummary(doc.id, s.summary, s.suggestedQuestions);
          }
          setState(s.status === "generating" ? { status: "unavailable", reason: "The summary is taking longer than usual. Try again in a minute." } : s);
        })
        .catch(() => !ignore && setState({ status: "unavailable", reason: "The summary couldn't be loaded." }));
    load();
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [spaceId, doc.id, doc.summary, onSummary]);

  const busy = state.status === "loading" || state.status === "generating";

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={s.docIcon}>
          <Icon name="picture_as_pdf" color={c.brand} />
        </View>
        <Text style={[type.heading, { flex: 1 }]} numberOfLines={2}>
          {doc.name}
        </Text>
      </View>

      <View style={s.card}>
        <View style={s.glow} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 }}>
          <Sparkle active={busy} />
          <Text style={type.caption}>{busy ? "Reading the document…" : "In short"}</Text>
        </View>
        {busy ? <Shimmer /> : null}
        {state.status === "ready" ? (
          <FadeIn>
            <Text style={{ fontSize: 15, lineHeight: 22, color: c.label }}>{state.summary}</Text>
            <Text style={[type.small, { color: c.label3, fontSize: 11, marginTop: 10 }]}>Written by AI from this version. Check the pages before relying on it.</Text>
          </FadeIn>
        ) : null}
        {state.status === "unavailable" ? <Text style={type.small}>{state.reason}</Text> : null}
      </View>

      {state.status === "ready" && state.suggestedQuestions.length ? (
        <FadeIn delay={150} style={{ gap: 8 }}>
          <Text style={type.caption}>Ask</Text>
          {state.suggestedQuestions.slice(0, 3).map((q) => (
            <Pressy
              key={q}
              haptic="select"
              scaleTo={0.97}
              onPress={() => {
                onClose();
                onAsk(q);
              }}
              style={s.suggest}
            >
              <Icon name="auto_awesome" size={16} color={c.brand} />
              <Text style={{ color: c.brand, fontSize: 14, flex: 1 }}>{q}</Text>
            </Pressy>
          ))}
        </FadeIn>
      ) : null}

      {err ? <Text style={[type.small, { color: c.red }]}>{err}</Text> : null}
      <Button
        title="Open PDF"
        icon="open_in_new"
        busy={opening}
        onPress={async () => {
          setOpening(true);
          setErr("");
          try {
            await openPdf(`/spaces/${spaceId}/documents/${doc.id}`, doc.name);
          } catch (e) {
            setErr(e instanceof Error ? e.message : "Could not open the PDF");
          } finally {
            setOpening(false);
          }
        }}
      />
    </View>
  );
}

/** The sparkle pulses and turns while the summary is being written. */
function Sparkle({ active }: { active: boolean }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active) {
      v.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, v]);
  return (
    <Animated.View
      style={{
        transform: [
          { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.25] }) },
          { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "14deg"] }) },
        ],
      }}
    >
      <Icon name="auto_awesome" size={16} color={c.brand} />
    </Animated.View>
  );
}

function Shimmer() {
  const [v] = useState(() => new Animated.Value(0.4));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 650, useNativeDriver: true }),
        Animated.timing(v, { toValue: 0.4, duration: 650, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return (
    <Animated.View style={{ opacity: v, gap: 8 }}>
      {["100%", "92%", "60%"].map((w) => (
        <View key={w} style={{ height: 12, width: w as `${number}%`, borderRadius: 6, backgroundColor: "#e3e6ec" }} />
      ))}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  docIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: c.brandSoft, alignItems: "center", justifyContent: "center" },
  card: { backgroundColor: "#f7faff", borderRadius: radius.lg, padding: 16, overflow: "hidden", borderWidth: 1, borderColor: c.brandSoft },
  glow: { position: "absolute", right: -40, top: -50, width: 140, height: 140, borderRadius: 70, backgroundColor: "rgba(0,113,227,0.08)" },
  suggest: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.brandSoft, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md },
});
