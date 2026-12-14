import { useCallback, useEffect, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { c, radius, shadow, type } from "@/lib/theme";
import type { DocumentRow, ParseStatus } from "@/lib/types";
import { pickPdfs, uploadPdf } from "@/lib/upload";
import { DocumentSummary } from "./DocumentSummary";
import { PaperBookSheet } from "./PaperBookSheet";
import { Button, Chip, Empty, ErrorText, Icon, Loading, Pressy } from "./ui";

const WORKING: ParseStatus[] = ["pending", "parsing", "chunking"];
const STATUS_LABEL: Record<ParseStatus, string> = {
  pending: "Queued",
  parsing: "Reading",
  chunking: "Indexing",
  done: "Ready",
  failed: "Failed",
};

export function DocumentsPanel({ spaceId, matterName = "Matter", onAsk }: { spaceId: string; matterName?: string; onAsk: (q: string) => void }) {
  const canUpload = useCan("documents");
  const [docs, setDocs] = useState<DocumentRow[] | null>(null);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<DocumentRow | null>(null);
  const [book, setBook] = useState(false);
  const onSummary = useCallback(
    (docId: string, summary: string, suggestedQuestions: string[]) =>
      setDocs((prev) => prev?.map((d) => (d.id === docId ? { ...d, summary, suggestedQuestions } : d)) ?? prev),
    []
  );

  useEffect(() => {
    let ignore = false;
    api<DocumentRow[]>(`/spaces/${spaceId}/documents`)
      .then((d) => !ignore && setDocs(d))
      .catch((e) => !ignore && setError(e instanceof Error ? e.message : "Could not load documents"))
      .finally(() => !ignore && setRefreshing(false));
    return () => {
      ignore = true;
    };
  }, [spaceId, version]);

  // While anything is still processing, check again every few seconds.
  const working = docs?.some((d) => WORKING.includes(d.parseStatus) || (d.pending && WORKING.includes(d.pending.parseStatus)));
  useEffect(() => {
    if (!working) return;
    const t = setTimeout(() => setVersion((v) => v + 1), 4000);
    return () => clearTimeout(t);
  }, [working, docs]);

  async function add() {
    setError("");
    const assets = await pickPdfs();
    if (!assets) return;
    try {
      for (const a of assets) {
        setUploading(a.name);
        await uploadPdf(spaceId, a);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(null);
      setVersion((v) => v + 1);
    }
  }

  if (!docs && !error) return <Loading />;

  return (
    <>
    <FlatList
      data={docs ?? []}
      keyExtractor={(d) => d.id}
      contentContainerStyle={{ padding: 16, paddingTop: 8, gap: 10, paddingBottom: 40 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            setVersion((v) => v + 1);
          }}
          colors={[c.brand]}
        />
      }
      ListHeaderComponent={
        <View style={{ gap: 10, marginBottom: 2 }}>
          {canUpload ? (
            <Button
              title={uploading ? `Uploading ${uploading}` : "Add PDF"}
              icon="upload_file"
              kind="secondary"
              busy={!!uploading}
              onPress={add}
            />
          ) : null}
          {docs?.some((d) => d.parseStatus === "done") ? (
            <Button title="Paper book" icon="menu_book" kind="secondary" onPress={() => setBook(true)} />
          ) : null}
          <ErrorText>{error}</ErrorText>
        </View>
      }
      ListEmptyComponent={docs ? <Empty icon="description" title="No documents yet" text="Add PDFs to ask questions about them. Answers cite the page." /> : undefined}
      renderItem={({ item: d }) => {
        const status = d.pending ? d.pending.parseStatus : d.parseStatus;
        const failed = d.parseStatus === "failed" || d.pending?.parseStatus === "failed";
        return (
          <Pressy style={s.card} scaleTo={0.98} haptic="select" disabled={d.parseStatus !== "done"} onPress={() => setOpen(d)} accessibilityRole="button" accessibilityHint="Shows a short summary and opens the PDF">
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Icon name="picture_as_pdf" color={failed ? c.red : c.brand} />
              <View style={{ flex: 1 }}>
                <Text style={type.heading} numberOfLines={2}>
                  {d.name}
                </Text>
                <Text style={type.small}>
                  {d.versionCount > 1 ? `Version ${d.version} · ` : ""}
                  {new Date(d.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                </Text>
              </View>
              <Chip
                label={d.pending && WORKING.includes(d.pending.parseStatus) ? `v${d.pending.version} ${STATUS_LABEL[status].toLowerCase()}` : STATUS_LABEL[d.parseStatus]}
                tone={d.parseStatus === "done" && !d.pending ? "green" : failed ? undefined : "orange"}
              />
            </View>
            {failed ? <Text style={[type.small, { color: c.red }]}>{d.pending?.parseError ?? d.parseError ?? "Could not process this file."}</Text> : null}
            {d.summary ? (
              <Text style={type.small} numberOfLines={3}>
                {d.summary}
              </Text>
            ) : d.parseStatus === "done" ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="auto_awesome" size={15} color={c.brand} />
                <Text style={{ color: c.brand, fontSize: 13, fontWeight: "600" }}>Tap for a short summary</Text>
              </View>
            ) : null}
            {d.parseStatus === "done" && d.suggestedQuestions?.length ? (
              <View style={{ gap: 6 }}>
                {d.suggestedQuestions.slice(0, 3).map((q) => (
                  <Text key={q} onPress={() => onAsk(q)} style={s.suggest} suppressHighlighting>
                    {q}
                  </Text>
                ))}
              </View>
            ) : null}
          </Pressy>
        );
      }}
    />
    {book ? (
      <PaperBookSheet
        visible
        spaceId={spaceId}
        matterName={matterName}
        docs={(docs ?? []).filter((d) => d.parseStatus === "done").map((d) => ({ id: d.id, name: d.name }))}
        onClose={() => setBook(false)}
      />
    ) : null}
    <DocumentSummary spaceId={spaceId} doc={open} onClose={() => setOpen(null)} onAsk={onAsk} onSummary={onSummary} />
    </>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: c.card, borderRadius: radius.lg, padding: 16, gap: 10, boxShadow: shadow.card },
  suggest: { color: c.brand, backgroundColor: c.brandSoft, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.sm, fontSize: 14, overflow: "hidden" },
});
