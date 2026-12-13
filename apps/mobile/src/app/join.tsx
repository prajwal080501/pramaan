import { router } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";
import { Button, Card, ErrorText, Field, Row, Screen } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { type } from "@/lib/theme";
import { ROLE_LABEL, type Role } from "@/lib/types";

type Preview = { firm: { id: string; name: string }; role: Role; email: string };

/** Accept an invitation by pasting its link (or just the code at the end of it). */
export default function Join() {
  const { me, refresh } = useSession();
  const [link, setLink] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const token = link.trim().split(/[/?#]/).filter(Boolean).pop() ?? "";

  async function check() {
    if (!token) return setError("Paste the invitation link");
    setBusy(true);
    setError("");
    try {
      setPreview(await api<Preview>(`/invitations/${encodeURIComponent(token)}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That link doesn't work");
    } finally {
      setBusy(false);
    }
  }

  async function accept() {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ firm: { id: string } }>(`/invitations/${encodeURIComponent(token)}/accept`, { method: "POST" });
      await api("/auth/switch-firm", { method: "POST", body: { firmId: r.firm.id } }).catch(() => {});
      await refresh();
      router.dismissTo("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not join");
      setBusy(false);
    }
  }

  return (
    <Screen style={{ gap: 12 }}>
      <Text style={type.small}>Paste the link from your invitation email. It works once, for {me?.email}.</Text>
      <Field placeholder="https://…/invite/…" value={link} onChangeText={(v) => { setLink(v); setPreview(null); }} autoCapitalize="none" autoCorrect={false} />
      {preview ? (
        <Card style={{ padding: 0 }}>
          <Row first icon="business" title={preview.firm.name} subtitle={`Join as ${ROLE_LABEL[preview.role]}${preview.email !== me?.email ? ` · sent to ${preview.email}` : ""}`} />
        </Card>
      ) : null}
      <ErrorText>{error}</ErrorText>
      {preview ? <Button title={`Join ${preview.firm.name}`} onPress={accept} busy={busy} /> : <Button title="Check link" onPress={check} busy={busy} />}
    </Screen>
  );
}
