import { router } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { api } from "@/lib/api";
import { addDays, parseTyped } from "@/lib/dates";
import { formatDue, isOverdue, toYmd } from "@/lib/format";
import { useCan } from "@/lib/session";
import { c, type } from "@/lib/theme";
import { KIND_LABEL, MATTER_STATUS_LABEL, PARTY_ROLE_LABEL, type MatterDetail, type MatterStatus, type Party, type PartyRole, type Reminder, type ReminderKind, type Task } from "@/lib/types";
import { useLoad } from "@/lib/useLoad";
import { ListOfDates } from "./ListOfDates";
import { ClientPicker, type PickedClient } from "./ClientPicker";
import { Button, Card, Choice, ErrorText, Field, Icon, Loading, Pill, Row, Screen, SectionTitle, Sheet } from "./ui";

const STATUSES: MatterStatus[] = ["open", "on_hold", "closed"];
const KINDS: ReminderKind[] = ["hearing", "deadline", "followup", "other"];
const PARTY_ROLES = Object.keys(PARTY_ROLE_LABEL) as PartyRole[];

/** The matter's details, reminders, tasks and parties (the web app's Matter panel). */
export function MatterDetails({ spaceId, onRenamed }: { spaceId: string; onRenamed: (name: string) => void }) {
  const canEdit = useCan("matters");
  const base = `/spaces/${spaceId}`;
  const matter = useLoad<MatterDetail>(`${base}/matter`);
  const reminders = useLoad<Reminder[]>(`${base}/reminders`);
  const tasks = useLoad<Task[]>(`${base}/tasks`);
  const parties = useLoad<Party[]>(`${base}/parties`);
  const [sheet, setSheet] = useState<"edit" | "reminder" | "party" | null>(null);
  const [newTask, setNewTask] = useState("");
  const [error, setError] = useState("");

  const run = (p: Promise<unknown>, after: () => void) =>
    p.then(after).catch((e) => setError(e instanceof Error ? e.message : "Could not save"));

  if (matter.loading) return <Loading />;
  const m = matter.data;
  if (!m) return <Screen><ErrorText>{matter.error}</ErrorText></Screen>;

  const open = (reminders.data ?? []).filter((r) => r.status === "open");
  const suggested = (reminders.data ?? []).filter((r) => r.status === "suggested");
  const done = (reminders.data ?? []).filter((r) => r.status === "done").slice(-5).reverse();
  const info = [
    m.client && { icon: "person" as const, title: m.client.name, onPress: () => router.push({ pathname: "/client/[id]", params: { id: m.client!.id } }) },
    m.court && { icon: "account_balance" as const, title: m.court },
    m.caseNumber && { icon: "tag" as const, title: m.caseNumber },
    m.judge && { icon: "gavel" as const, title: `Before ${m.judge}` },
    m.matterNumber && { icon: "folder" as const, title: `Matter ${m.matterNumber}` },
  ].filter(Boolean) as { icon: "person"; title: string; onPress?: () => void }[];

  return (
    <Screen
      refreshing={matter.refreshing}
      onRefresh={() => {
        matter.refresh();
        reminders.reload();
        tasks.reload();
        parties.reload();
      }}
      style={{ paddingTop: 4 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pill label={MATTER_STATUS_LABEL[m.status]} tone={m.status === "open" ? "green" : m.status === "on_hold" ? "orange" : "gray"} />
        {m.restricted ? <Pill label="Restricted" tone="blue" /> : null}
        <View style={{ flex: 1 }} />
        {canEdit ? <Button title="Edit" kind="plain" onPress={() => setSheet("edit")} /> : null}
      </View>
      {info.length ? (
        <Card style={{ padding: 0, marginTop: 10 }}>
          {info.map((r, i) => (
            <Row key={r.title} first={i === 0} icon={r.icon} title={r.title} onPress={r.onPress} />
          ))}
        </Card>
      ) : null}
      {m.description ? <Text style={[type.small, { marginTop: 10 }]}>{m.description}</Text> : null}
      <ErrorText>{error}</ErrorText>

      <SectionTitle right={canEdit ? <Button title="Add" kind="plain" icon="add" onPress={() => setSheet("reminder")} /> : undefined}>Reminders</SectionTitle>
      <Card style={{ padding: 0 }}>
        {open.length === 0 && suggested.length === 0 ? <Row first title="Nothing coming up" /> : null}
        {open.map((r, i) => (
          <Row
            key={r.id}
            first={i === 0}
            icon={r.kind === "hearing" ? "gavel" : "schedule"}
            title={r.title}
            subtitle={`${KIND_LABEL[r.kind]} · ${formatDue(r.dueAt, r.allDay)}${r.assignee ? ` · ${r.assignee.name ?? r.assignee.email}` : ""}`}
            right={
              canEdit ? (
                <Pressable hitSlop={10} accessibilityLabel={`Mark ${r.title} done`} onPress={() => run(api(`${base}/reminders/${r.id}/complete`, { method: "POST" }), reminders.reload)}>
                  <Icon name="radio_button_unchecked" color={isOverdue(r) ? c.orange : c.label3} size={24} />
                </Pressable>
              ) : undefined
            }
          />
        ))}
        {suggested.map((r, i) => (
          <Row
            key={r.id}
            first={i === 0 && open.length === 0}
            icon="auto_awesome"
            title={r.title}
            subtitle={`Suggested from ${r.sourceDocumentName ?? "a document"}${r.sourcePage ? `, p. ${r.sourcePage}` : ""} · ${formatDue(r.dueAt, r.allDay)}`}
            right={
              canEdit ? (
                <View style={{ flexDirection: "row", gap: 14 }}>
                  <Pressable hitSlop={8} accessibilityLabel="Dismiss" onPress={() => run(api(`${base}/reminders/${r.id}/dismiss`, { method: "POST" }), reminders.reload)}>
                    <Icon name="close" color={c.label3} />
                  </Pressable>
                  <Pressable hitSlop={8} accessibilityLabel="Add to reminders" onPress={() => run(api(`${base}/reminders/${r.id}/confirm`, { method: "POST", body: {} }), reminders.reload)}>
                    <Icon name="check" color={c.brand} />
                  </Pressable>
                </View>
              ) : undefined
            }
          />
        ))}
      </Card>
      {done.length ? (
        <Card style={{ padding: 0, marginTop: 8, opacity: 0.75 }}>
          {done.map((r, i) => (
            <Row
              key={r.id}
              first={i === 0}
              icon="check_circle"
              title={r.title}
              subtitle={`Done · ${formatDue(r.dueAt, r.allDay)}`}
              onPress={canEdit ? () => run(api(`${base}/reminders/${r.id}/reopen`, { method: "POST" }), reminders.reload) : undefined}
              right={<View />}
            />
          ))}
        </Card>
      ) : null}

      <ListOfDates spaceId={spaceId} matterName={m.name} canEdit={canEdit} />

      <SectionTitle>Tasks</SectionTitle>
      <Card style={{ padding: 0 }}>
        {(tasks.data ?? []).map((t, i) => (
          <Row
            key={t.id}
            first={i === 0}
            icon={t.done ? "check_box" : "check_box_outline_blank"}
            title={t.title}
            onPress={() => run(api(`${base}/tasks/${t.id}`, { method: "PATCH", body: { done: !t.done } }), tasks.reload)}
            right={
              <Pressable hitSlop={10} accessibilityLabel={`Delete ${t.title}`} onPress={() => run(api(`${base}/tasks/${t.id}`, { method: "DELETE" }), tasks.reload)}>
                <Icon name="delete" color={c.label3} size={18} />
              </Pressable>
            }
          />
        ))}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 10 }}>
          <View style={{ flex: 1 }}>
            <Field
              placeholder="Add a task"
              value={newTask}
              onChangeText={setNewTask}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (!newTask.trim()) return;
                run(api(`${base}/tasks`, { method: "POST", body: { title: newTask.trim() } }), () => {
                  setNewTask("");
                  tasks.reload();
                });
              }}
              style={{ backgroundColor: c.fill, borderWidth: 0 }}
            />
          </View>
        </View>
      </Card>

      <SectionTitle right={canEdit ? <Button title="Add" kind="plain" icon="add" onPress={() => setSheet("party")} /> : undefined}>People</SectionTitle>
      <Card style={{ padding: 0 }}>
        {(parties.data ?? []).length === 0 ? <Row first title="No parties yet" /> : null}
        {(parties.data ?? []).map((p, i) => (
          <Row
            key={p.id}
            first={i === 0}
            icon={p.status === "suggested" ? "auto_awesome" : "person"}
            title={p.name}
            subtitle={[PARTY_ROLE_LABEL[p.role], p.organisation, p.phone, p.status === "suggested" ? "suggested" : null].filter(Boolean).join(" · ")}
            right={
              p.status === "suggested" && canEdit ? (
                <View style={{ flexDirection: "row", gap: 14 }}>
                  <Pressable hitSlop={8} accessibilityLabel="Dismiss" onPress={() => run(api(`${base}/parties/${p.id}/dismiss`, { method: "POST" }), parties.reload)}>
                    <Icon name="close" color={c.label3} />
                  </Pressable>
                  <Pressable hitSlop={8} accessibilityLabel="Confirm" onPress={() => run(api(`${base}/parties/${p.id}/confirm`, { method: "POST", body: {} }), parties.reload)}>
                    <Icon name="check" color={c.brand} />
                  </Pressable>
                </View>
              ) : p.phone ? (
                <Icon name="call" color={c.brand} size={18} />
              ) : undefined
            }
          />
        ))}
      </Card>

      <EditMatterSheet
        visible={sheet === "edit"}
        matter={m}
        onClose={() => setSheet(null)}
        onSaved={(updated) => {
          setSheet(null);
          matter.setData(updated);
          onRenamed(updated.name);
        }}
        onDeleted={() => router.back()}
        spaceId={spaceId}
      />
      <ReminderSheet visible={sheet === "reminder"} spaceId={spaceId} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); reminders.reload(); }} />
      <PartySheet visible={sheet === "party"} spaceId={spaceId} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); parties.reload(); }} />
    </Screen>
  );
}

function EditMatterSheet({ visible, matter, spaceId, onClose, onSaved, onDeleted }: { visible: boolean; matter: MatterDetail; spaceId: string; onClose: () => void; onSaved: (m: MatterDetail) => void; onDeleted: () => void }) {
  const canDelete = useCan("matters.delete");
  const [f, setF] = useState({ name: matter.name, matterNumber: matter.matterNumber ?? "", court: matter.court ?? "", caseNumber: matter.caseNumber ?? "", judge: matter.judge ?? "", description: matter.description ?? "" });
  const [status, setStatus] = useState<MatterStatus>(matter.status);
  const [client, setClient] = useState<PickedClient>(matter.client);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    setBusy(true);
    setError("");
    try {
      const body = { ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null])), name: f.name.trim() || matter.name, status, clientId: client?.id ?? null };
      onSaved(await api<MatterDetail>(`/spaces/${spaceId}/matter`, { method: "PATCH", body }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Matter details" onClose={onClose}>
      <Field label="Name" value={f.name} onChangeText={set("name")} />
      <Choice options={STATUSES} value={status} onChange={setStatus} labels={MATTER_STATUS_LABEL} />
      <Row first title={client?.name ?? "No client"} subtitle="Client" icon="person" onPress={() => setPicking(true)} />
      <Field label="Court" value={f.court} onChangeText={set("court")} />
      <Field label="Case number" value={f.caseNumber} onChangeText={set("caseNumber")} />
      <Field label="Judge" value={f.judge} onChangeText={set("judge")} />
      <Field label="Matter number" value={f.matterNumber} onChangeText={set("matterNumber")} />
      <Field label="Description" value={f.description} onChangeText={set("description")} multiline />
      <ErrorText>{error}</ErrorText>
      <Button title="Save" onPress={save} busy={busy} />
      {canDelete ? (
        <Button
          title="Delete matter"
          kind="danger"
          onPress={() =>
            Alert.alert(`Delete ${matter.name}?`, "Its documents, answers and files are deleted for everyone. This can't be undone.", [
              { text: "Cancel", style: "cancel" },
              {
                text: "Delete",
                style: "destructive",
                onPress: () => api(`/spaces/${spaceId}`, { method: "DELETE" }).then(onDeleted).catch((e) => setError(e instanceof Error ? e.message : "Could not delete")),
              },
            ])
          }
        />
      ) : null}
      <ClientPicker visible={picking} onClose={() => setPicking(false)} onPick={(x) => { setClient(x); setPicking(false); }} />
    </Sheet>
  );
}

function ReminderSheet({ visible, spaceId, onClose, onSaved }: { visible: boolean; spaceId: string; onClose: () => void; onSaved: () => void }) {
  const today = toYmd(new Date());
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<ReminderKind>("hearing");
  const [day, setDay] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const date = day ?? (typed ? parseTyped(typed) : null);

  async function save() {
    if (!title.trim()) return setError("Give it a title");
    if (!date) return setError("Pick a date (or type DD/MM/YYYY)");
    const t = time.trim().match(/^(\d{1,2})[:.](\d{2})$/);
    if (time.trim() && !t) return setError("Type the time as HH:MM, e.g. 10:30");
    setBusy(true);
    setError("");
    try {
      const [y, mo, d] = date.split("-").map(Number);
      const body = t
        ? { title: title.trim(), kind, allDay: false, dueAt: new Date(y, mo - 1, d, Number(t[1]), Number(t[2])).toISOString() }
        : { title: title.trim(), kind, allDay: true, date };
      await api(`/spaces/${spaceId}/reminders`, { method: "POST", body });
      setTitle("");
      setDay(null);
      setTyped("");
      setTime("");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="New reminder" onClose={onClose}>
      <Field placeholder="e.g. Next hearing, file reply" value={title} onChangeText={setTitle} />
      <Choice options={KINDS} value={kind} onChange={setKind} labels={KIND_LABEL} />
      <Choice
        options={["d0", "d1", "d7", "d14"] as const}
        value={day === today ? "d0" : day === addDays(today, 1) ? "d1" : day === addDays(today, 7) ? "d7" : day === addDays(today, 14) ? "d14" : null}
        onChange={(v) => {
          setDay(addDays(today, { d0: 0, d1: 1, d7: 7, d14: 14 }[v]));
          setTyped("");
        }}
        labels={{ d0: "Today", d1: "Tomorrow", d7: "In a week", d14: "In 2 weeks" }}
      />
      <Field placeholder="or date DD/MM/YYYY" value={typed} onChangeText={(v) => { setTyped(v); setDay(null); }} keyboardType="numbers-and-punctuation" />
      <Field placeholder="Time HH:MM (leave empty for all day)" value={time} onChangeText={setTime} keyboardType="numbers-and-punctuation" />
      <ErrorText>{error}</ErrorText>
      <Button title="Add reminder" onPress={save} busy={busy} />
    </Sheet>
  );
}

function PartySheet({ visible, spaceId, onClose, onSaved }: { visible: boolean; spaceId: string; onClose: () => void; onSaved: () => void }) {
  const [role, setRole] = useState<PartyRole>("opposing_party");
  const [f, setF] = useState({ name: "", organisation: "", phone: "", email: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    if (!f.name.trim()) return setError("Enter a name");
    setBusy(true);
    setError("");
    try {
      await api(`/spaces/${spaceId}/parties`, { method: "POST", body: { role, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null])) } });
      setF({ name: "", organisation: "", phone: "", email: "" });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Add a person" onClose={onClose}>
      <Choice options={PARTY_ROLES} value={role} onChange={setRole} labels={PARTY_ROLE_LABEL} />
      <Field label="Name" value={f.name} onChangeText={set("name")} />
      <Field label="Organisation" value={f.organisation} onChangeText={set("organisation")} />
      <Field label="Phone" value={f.phone} onChangeText={set("phone")} keyboardType="phone-pad" />
      <Field label="Email" value={f.email} onChangeText={set("email")} keyboardType="email-address" autoCapitalize="none" />
      <ErrorText>{error}</ErrorText>
      <Button title="Add" onPress={save} busy={busy} />
    </Sheet>
  );
}
