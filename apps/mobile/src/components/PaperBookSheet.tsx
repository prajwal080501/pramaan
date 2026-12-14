import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { openPdf } from "@/lib/pdf";
import { c, radius, type } from "@/lib/theme";
import { Button, ErrorText, Field, Icon, Sheet, tick } from "./ui";

interface Item {
  id: string;
  name: string;
  include: boolean;
  label: string;
}

/**
 * Paper book (web: Documents → Paper book): pick documents, order them, label annexures, and get
 * one PDF with an index and page numbers running through. The server builds it from stored files.
 */
export function PaperBookSheet({ spaceId, matterName, docs, visible, onClose }: { spaceId: string; matterName: string; docs: { id: string; name: string }[]; visible: boolean; onClose: () => void }) {
  const [items, setItems] = useState<Item[]>(() => docs.map((d, i) => ({ id: d.id, name: d.name, include: true, label: i === 0 ? "" : `Annexure P-${i}` })));
  const [title, setTitle] = useState("Paper Book");
  const [start, setStart] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const chosen = items.filter((i) => i.include);
  const patch = (id: string, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const move = (idx: number, by: -1 | 1) => {
    tick("select");
    setItems((xs) => {
      const j = idx + by;
      if (j < 0 || j >= xs.length) return xs;
      const next = [...xs];
      [next[idx], next[j]] = [next[j]!, next[idx]!];
      return next;
    });
  };
  const renumber = () => {
    let n = 0;
    setItems((xs) => xs.map((x) => (!x.include ? x : n++ === 0 ? { ...x, label: "" } : { ...x, label: `Annexure P-${n - 1}` })));
  };

  async function build() {
    setBusy(true);
    setError("");
    try {
      const q = new URLSearchParams({
        items: JSON.stringify(chosen.map((i) => ({ id: i.id, label: i.label.trim() }))),
        title: title.trim(),
        start: String(Math.max(1, Number.parseInt(start, 10) || 1)),
      });
      await openPdf(`/spaces/${spaceId}/documents/paper-book.pdf?${q}`, `${title.trim() || "Paper Book"} - ${matterName}`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not build the paper book");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Paper book" onClose={onClose}>
      <Text style={type.small}>One PDF with an index, page numbers running through, and annexure labels.</Text>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Field label="Title on the index" value={title} onChangeText={setTitle} maxLength={80} />
        </View>
        <View style={{ width: 96 }}>
          <Field label="First page" value={start} onChangeText={setStart} keyboardType="number-pad" maxLength={4} />
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={[type.caption, { flex: 1 }]}>Documents, in filing order</Text>
        <Button title="Renumber" kind="plain" onPress={renumber} />
      </View>
      <View style={{ backgroundColor: c.fill, borderRadius: radius.md, overflow: "hidden" }}>
        {items.map((it, idx) => (
          <View key={it.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderTopWidth: idx ? 0.5 : 0, borderTopColor: c.line, opacity: it.include ? 1 : 0.5 }}>
            <Pressable hitSlop={8} accessibilityRole="checkbox" accessibilityState={{ checked: it.include }} accessibilityLabel={`Include ${it.name}`} onPress={() => patch(it.id, { include: !it.include })}>
              <Icon name={it.include ? "check_box" : "check_box_outline_blank"} color={c.brand} size={22} />
            </Pressable>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={type.body} numberOfLines={1}>
                {it.name}
              </Text>
              <TextInput
                value={it.label}
                onChangeText={(t) => patch(it.id, { label: t })}
                placeholder="No label"
                placeholderTextColor={c.label3}
                editable={it.include}
                maxLength={40}
                style={{ backgroundColor: c.card, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 6, fontSize: 14, color: c.label }}
              />
            </View>
            <View>
              <Pressable hitSlop={6} disabled={idx === 0} onPress={() => move(idx, -1)} accessibilityLabel="Move up">
                <Icon name="keyboard_arrow_up" color={idx === 0 ? c.line : c.label2} size={22} />
              </Pressable>
              <Pressable hitSlop={6} disabled={idx === items.length - 1} onPress={() => move(idx, 1)} accessibilityLabel="Move down">
                <Icon name="keyboard_arrow_down" color={idx === items.length - 1 ? c.line : c.label2} size={22} />
              </Pressable>
            </View>
          </View>
        ))}
      </View>
      <ErrorText>{error}</ErrorText>
      <Button title={`Build PDF (${chosen.length})`} icon="menu_book" onPress={build} busy={busy} disabled={!chosen.length} />
    </Sheet>
  );
}
