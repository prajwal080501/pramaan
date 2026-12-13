import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { Alert, Share, Text, View } from "react-native";
import { Button, Card, Choice, ErrorText, Field, Loading, Pill, Row, Screen, SectionTitle, Sheet, tick } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useSession } from "@/lib/session";
import { type } from "@/lib/theme";
import { ROLES, ROLE_HINT, ROLE_LABEL, type Invitation, type Member, type Role, type TeamInfo } from "@/lib/types";
import { useLoad } from "@/lib/useLoad";

/** The firm's people and invitations. Admins change roles, invite and remove; anyone can leave. */
export default function Team() {
  const { me, refresh: refreshMe, signOut } = useSession();
  const [connecting, setConnecting] = useState(false);
  const { data, error, loading, refreshing, refresh, reload } = useLoad<TeamInfo>("/team");
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [err, setErr] = useState("");

  const run = (p: Promise<unknown>, after = reload) => p.then(after).catch((e) => setErr(e instanceof Error ? e.message : "Something went wrong"));

  if (loading) return <Loading />;
  if (!data) return <Screen><ErrorText>{error}</ErrorText></Screen>;
  const admin = data.role === "admin";

  const shareInvite = async (inv: Invitation, url?: string, from?: string | null) => {
    tick("success");
    const body = `${inv.email} gets an email${from ? ` from ${from}` : ""} with the link. It works once, for 7 days.`;
    const share = () => void Share.share({ message: `You're invited to join ${data.firm.name} on Pramaan as ${ROLE_LABEL[inv.role]}: ${url}` });
    Alert.alert("Invitation sent", body, url ? [{ text: "Share link", onPress: share }, { text: "Done", style: "cancel" }] : undefined);
  };

  // Gmail: the API gives a 5-minute link; Google returns to the app at pramaan://gmail.
  async function connectGmail() {
    setConnecting(true);
    setErr("");
    try {
      const { url } = await api<{ url: string }>("/auth/google/gmail/ticket", { method: "POST" });
      const result = await WebBrowser.openAuthSessionAsync(url, "pramaan://gmail");
      if (result.type === "success") {
        const q = new URL(result.url).searchParams;
        if (q.get("status") === "connected") {
          tick("success");
          await refreshMe();
        } else setErr(q.get("message") || "Gmail wasn't connected.");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gmail couldn't be connected");
    } finally {
      setConnecting(false);
    }
  }

  const disconnectGmail = () =>
    Alert.alert("Stop sending from Gmail?", "Invitations will go out from Pramaan's email service instead.", [
      { text: "Cancel", style: "cancel" },
      { text: "Disconnect", style: "destructive", onPress: () => void run(api("/auth/google/gmail", { method: "DELETE" }), () => refreshMe()) },
    ]);

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Text style={type.title}>{data.firm.name}</Text>
      <Text style={type.small}>You are {ROLE_LABEL[data.role].toLowerCase()} here</Text>
      <ErrorText>{err}</ErrorText>

      <SectionTitle right={admin ? <Button title="Invite" kind="plain" icon="person_add" onPress={() => setInviting(true)} /> : undefined}>People</SectionTitle>
      <Card style={{ padding: 0 }}>
        {data.members.map((m, i) => (
          <Row
            key={m.id}
            first={i === 0}
            icon="person"
            title={`${m.name || m.email}${m.you ? " (you)" : ""}`}
            subtitle={m.name ? m.email : null}
            right={<Pill label={ROLE_LABEL[m.role]} tone={m.role === "admin" ? "blue" : "gray"} />}
            onPress={admin || m.you ? () => setEditing(m) : undefined}
          />
        ))}
      </Card>

      {admin && (me?.gmailSender || me?.googleAvailable) ? (
        <>
          <SectionTitle>Send invitations from</SectionTitle>
          <Card style={{ padding: 0 }}>
            {me.gmailSender ? (
              <Row first icon="mail" title={me.gmailSender} subtitle="Your Gmail · tap to disconnect" right={<Pill label="Connected" tone="green" />} onPress={disconnectGmail} />
            ) : (
              <Row first icon="mail" title="Pramaan's email service" subtitle="Send from your own Gmail instead, so invitations come from you" right={<Button title="Use Gmail" kind="secondary" busy={connecting} onPress={connectGmail} style={{ minHeight: 36, paddingHorizontal: 12 }} />} />
            )}
          </Card>
          <Text style={[type.small, { paddingHorizontal: 4, marginTop: 6 }]}>Pramaan can only send email as you. It can&apos;t read your mailbox.</Text>
        </>
      ) : null}

      {data.invitations.length ? (
        <>
          <SectionTitle>Invitations</SectionTitle>
          <Card style={{ padding: 0 }}>
            {data.invitations.map((inv, i) => (
              <Row
                key={inv.id}
                first={i === 0}
                icon="mail"
                title={inv.email}
                subtitle={`${ROLE_LABEL[inv.role]} · ${inv.expired ? "expired" : `expires ${fmtDate(inv.expiresAt)}`}`}
                onPress={
                  admin
                    ? () =>
                        Alert.alert(inv.email, undefined, [
                          { text: "Cancel", style: "cancel" },
                          { text: "Revoke", style: "destructive", onPress: () => void run(api(`/team/invitations/${inv.id}`, { method: "DELETE" })) },
                          {
                            text: inv.expired ? "Send again" : "Resend",
                            onPress: () =>
                              void run(api<{ inviteUrl?: string; sentFrom?: string | null }>(`/team/invitations/${inv.id}/resend`, { method: "POST" }).then((r) => shareInvite(inv, r.inviteUrl, r.sentFrom))),
                          },
                        ])
                    : undefined
                }
              />
            ))}
          </Card>
        </>
      ) : null}

      <InviteSheet
        visible={inviting}
        onClose={() => setInviting(false)}
        onSent={(inv) => {
          setInviting(false);
          reload();
          void shareInvite(inv, inv.inviteUrl, inv.sentFrom);
        }}
      />
      <MemberSheet
        member={editing}
        admin={admin}
        onClose={() => setEditing(null)}
        onChanged={async (left) => {
          setEditing(null);
          if (left) {
            await refreshMe().catch(() => signOut());
            return;
          }
          reload();
          refreshMe().catch(() => {});
        }}
      />
    </Screen>
  );
}

function InviteSheet({ visible, onClose, onSent }: { visible: boolean; onClose: () => void; onSent: (inv: Invitation) => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("lawyer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (!email.trim()) return setError("Enter their email");
    setBusy(true);
    setError("");
    try {
      const inv = await api<Invitation>("/team/invitations", { method: "POST", body: { email: email.trim(), role } });
      setEmail("");
      onSent(inv);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not invite");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Invite someone" onClose={onClose}>
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
      <Choice options={ROLES} value={role} onChange={setRole} labels={ROLE_LABEL} />
      <Text style={type.small}>{ROLE_HINT[role]}</Text>
      <ErrorText>{error}</ErrorText>
      <Button title="Send invitation" icon="send" onPress={send} busy={busy} />
    </Sheet>
  );
}

function MemberSheet({ member, admin, onClose, onChanged }: { member: Member | null; admin: boolean; onClose: () => void; onChanged: (left: boolean) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!member) return null;

  const call = async (p: Promise<unknown>, left = false) => {
    setBusy(true);
    setError("");
    try {
      await p;
      onChanged(left);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible title={member.name || member.email} onClose={onClose}>
      {admin ? (
        <>
          <Text style={type.small}>Role</Text>
          <Choice options={ROLES} value={member.role} onChange={(role) => void call(api(`/team/members/${member.id}`, { method: "PATCH", body: { role } }))} labels={ROLE_LABEL} />
          <Text style={type.small}>{ROLE_HINT[member.role]}</Text>
        </>
      ) : null}
      <ErrorText>{error}</ErrorText>
      <View style={{ marginTop: 4 }}>
        <Button
          title={member.you ? "Leave this firm" : "Remove from firm"}
          kind="danger"
          busy={busy}
          onPress={() =>
            Alert.alert(member.you ? "Leave this firm?" : `Remove ${member.name || member.email}?`, "Their work stays with the firm; their open reminders move to you.", [
              { text: "Cancel", style: "cancel" },
              { text: member.you ? "Leave" : "Remove", style: "destructive", onPress: () => void call(api(`/team/members/${member.id}`, { method: "DELETE" }), member.you) },
            ])
          }
        />
      </View>
    </Sheet>
  );
}
