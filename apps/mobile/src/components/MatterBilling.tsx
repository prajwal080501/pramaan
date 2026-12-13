import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { api, newKey } from "@/lib/api";
import { fmtDate, fmtMinutes, money, rupeesOf, toYmd } from "@/lib/format";
import { useCan } from "@/lib/session";
import { c, radius, type } from "@/lib/theme";
import { invoiceStatus, type InvoiceDetail, type SpaceBilling } from "@/lib/types";
import { useLoad } from "@/lib/useLoad";
import { Button, Card, Choice, Empty, ErrorText, Field, Icon, Loading, Pill, Row, Screen, SectionTitle, Sheet, Stat } from "./ui";

const FEE_KINDS = ["fixed", "per_appearance", "hourly", "retainer"] as const;
type FeeKind = (typeof FEE_KINDS)[number];
const FEE_KIND_LABEL: Record<FeeKind, string> = { fixed: "Fixed fee", per_appearance: "Per hearing", hourly: "Per hour", retainer: "Retainer" };

/** Time, expenses, fees and invoices of a matter (the web app's Billing panel). Staff see only their own time. */
export function MatterBilling({ spaceId }: { spaceId: string }) {
  const canBill = useCan("billing");
  const base = `/spaces/${spaceId}/billing`;
  const { data: b, error, loading, refreshing, refresh, reload } = useLoad<SpaceBilling>(base);
  const [sheet, setSheet] = useState<"time" | "expense" | "fee" | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [timerStart, setTimerStart] = useState<number | null>(null);
  const [now, setNow] = useState(0);

  // A simple running timer for the hearing or call; stopping it opens the time sheet.
  useEffect(() => {
    if (!timerStart) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [timerStart]);
  const elapsedMin = timerStart ? Math.max(1, Math.round((now - timerStart) / 60000)) : 0;
  const [timedMinutes, setTimedMinutes] = useState<number | null>(null);

  async function createInvoice() {
    setBusy(true);
    setErr("");
    try {
      const inv = await api<InvoiceDetail>("/billing/invoices", { method: "POST", idempotent: newKey(), body: { spaceId, sources: "all" } });
      reload();
      router.push({ pathname: "/invoice/[id]", params: { id: inv.id } });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create the invoice");
    } finally {
      setBusy(false);
    }
  }

  const del = (path: string, what: string) =>
    Alert.alert(`Delete this ${what}?`, undefined, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => api(`${base}${path}`, { method: "DELETE" }).then(reload).catch((e) => setErr(e instanceof Error ? e.message : "Could not delete")) },
    ]);

  if (loading) return <Loading />;
  if (!b) return <Screen><ErrorText>{error}</ErrorText></Screen>;

  return (
    <Screen refreshing={refreshing} onRefresh={refresh} style={{ paddingTop: 4 }}>
      {!b.limited ? (
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Stat label="Not yet billed" value={money(b.unbilledTotal)} />
          <Stat label="Hourly rate" value={b.hourlyRate ? money(b.hourlyRate) : "—"} />
        </View>
      ) : null}

      <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
        <Pressable
          onPress={() => {
            if (timerStart) {
              setTimedMinutes(elapsedMin);
              setTimerStart(null);
              setSheet("time");
            } else { const t0 = Date.now(); setNow(t0); setTimerStart(t0); }
          }}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, height: 46, borderRadius: radius.md, backgroundColor: timerStart ? c.orangeSoft : c.brandSoft }}
        >
          <Icon name={timerStart ? "stop_circle" : "timer"} color={timerStart ? c.orange : c.brand} />
          <Text style={{ fontWeight: "600", fontSize: 16, color: timerStart ? c.orange : c.brand }}>{timerStart ? `Stop · ${fmtMinutes(elapsedMin)}` : "Start timer"}</Text>
        </Pressable>
        <Button title="Log time" kind="secondary" icon="add" onPress={() => { setTimedMinutes(null); setSheet("time"); }} style={{ flex: 1 }} />
      </View>
      {canBill ? (
        <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
          <Button title="Expense" kind="secondary" icon="receipt" onPress={() => setSheet("expense")} style={{ flex: 1 }} />
          <Button title="Fee" kind="secondary" icon="sell" onPress={() => setSheet("fee")} style={{ flex: 1 }} />
        </View>
      ) : null}
      {canBill && b.unbilledTotal > 0 ? (
        <Button title={`Create invoice · ${money(b.unbilledTotal)}`} icon="receipt_long" onPress={createInvoice} busy={busy} style={{ marginTop: 10 }} />
      ) : null}
      <ErrorText>{err}</ErrorText>

      <SectionTitle>Time</SectionTitle>
      {b.time.length ? (
        <Card style={{ padding: 0 }}>
          {b.time.slice(0, 30).map((t, i) => (
            <Row
              key={t.id}
              first={i === 0}
              title={t.description}
              subtitle={`${fmtDate(t.date)} · ${fmtMinutes(t.minutes)}${t.rate ? ` · ${money(Math.round((t.rate * t.minutes) / 60))}` : ""}${t.billable ? "" : " · not billable"}`}
              right={t.billed ? <Pill label="Billed" tone="green" /> : <Pressable hitSlop={10} onPress={() => del(`/time/${t.id}`, "time entry")} accessibilityLabel="Delete"><Icon name="delete" color={c.label3} size={18} /></Pressable>}
            />
          ))}
        </Card>
      ) : (
        <Empty icon="timer" title="No time logged" text="Start the timer when the hearing or call begins." />
      )}

      {!b.limited ? (
        <>
          <SectionTitle>Fees and expenses</SectionTitle>
          <Card style={{ padding: 0 }}>
            {b.fees.length + b.expenses.length === 0 ? <Row first title="None yet" /> : null}
            {b.fees.map((f, i) => (
              <Row
                key={f.id}
                first={i === 0}
                icon={f.status === "suggested" ? "auto_awesome" : "sell"}
                title={f.label}
                subtitle={`${FEE_KIND_LABEL[f.kind as FeeKind] ?? f.kind} · ${money(f.amount)}${f.status === "suggested" ? " · suggested" : ""}`}
                right={f.billed ? <Pill label="Billed" tone="green" /> : <Pressable hitSlop={10} onPress={() => del(`/fees/${f.id}`, "fee")} accessibilityLabel="Delete"><Icon name="delete" color={c.label3} size={18} /></Pressable>}
              />
            ))}
            {b.expenses.map((e, i) => (
              <Row
                key={e.id}
                first={i === 0 && b.fees.length === 0}
                icon={e.status === "suggested" ? "auto_awesome" : "receipt"}
                title={e.description}
                subtitle={`${fmtDate(e.date)} · ${money(e.amount)}`}
                right={e.billed ? <Pill label="Billed" tone="green" /> : <Pressable hitSlop={10} onPress={() => del(`/expenses/${e.id}`, "expense")} accessibilityLabel="Delete"><Icon name="delete" color={c.label3} size={18} /></Pressable>}
              />
            ))}
          </Card>

          <SectionTitle>Invoices</SectionTitle>
          <Card style={{ padding: 0 }}>
            {b.invoices.length === 0 ? <Row first title="No invoices yet" /> : null}
            {b.invoices.map((inv, i) => {
              const st = invoiceStatus(inv);
              return (
                <Row
                  key={inv.id}
                  first={i === 0}
                  title={inv.number ?? "Draft"}
                  subtitle={money(inv.total)}
                  right={<Pill label={st.label} tone={st.tone} />}
                  onPress={() => router.push({ pathname: "/invoice/[id]", params: { id: inv.id } })}
                />
              );
            })}
          </Card>
        </>
      ) : null}

      <TimeSheet visible={sheet === "time"} base={base} minutes={timedMinutes} rate={b.hourlyRate} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); reload(); }} />
      <ExpenseSheet visible={sheet === "expense"} base={base} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); reload(); }} />
      <FeeSheet visible={sheet === "fee"} base={base} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); reload(); }} />
    </Screen>
  );
}

function TimeSheet({ visible, base, minutes, rate, onClose, onSaved }: { visible: boolean; base: string; minutes: number | null; rate: number; onClose: () => void; onSaved: () => void }) {
  const [desc, setDesc] = useState("");
  const [mins, setMins] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = mins ?? (minutes ? String(minutes) : "");
  const presets: [string, number][] = [["15 min", 15], ["30 min", 30], ["1 h", 60], ["2 h", 120]];

  async function save() {
    const m = Number(value);
    if (!desc.trim()) return setError("What was the work?");
    if (!Number.isInteger(m) || m < 1) return setError("Enter the minutes");
    setBusy(true);
    setError("");
    try {
      await api(`${base}/time`, { method: "POST", body: { description: desc.trim(), minutes: m, date: toYmd(new Date()), rate: rate ? rate / 100 : undefined } });
      setDesc("");
      setMins(null);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Log time" onClose={onClose}>
      <Field placeholder="e.g. Hearing, drafting reply" value={desc} onChangeText={setDesc} />
      <Choice
        options={presets.map(([l]) => l)}
        value={presets.find(([, m]) => String(m) === value)?.[0] ?? null}
        onChange={(l) => setMins(String(presets.find(([x]) => x === l)![1]))}
        labels={Object.fromEntries(presets.map(([l]) => [l, l]))}
      />
      <Field label="Minutes" value={value} onChangeText={setMins} keyboardType="number-pad" />
      {rate ? <Text style={type.small}>At {money(rate)} an hour</Text> : null}
      <ErrorText>{error}</ErrorText>
      <Button title="Save" onPress={save} busy={busy} />
    </Sheet>
  );
}

function ExpenseSheet({ visible, base, onClose, onSaved }: { visible: boolean; base: string; onClose: () => void; onSaved: () => void }) {
  const [desc, setDesc] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const a = rupeesOf(amount);
    if (!desc.trim()) return setError("What was it for?");
    if (!a) return setError("Enter the amount in rupees");
    setBusy(true);
    setError("");
    try {
      await api(`${base}/expenses`, { method: "POST", body: { description: desc.trim(), amount: a, date: toYmd(new Date()) } });
      setDesc("");
      setAmount("");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Add expense" onClose={onClose}>
      <Field placeholder="e.g. Court fee, certified copies" value={desc} onChangeText={setDesc} />
      <Field label="Amount (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <ErrorText>{error}</ErrorText>
      <Button title="Save" onPress={save} busy={busy} />
    </Sheet>
  );
}

function FeeSheet({ visible, base, onClose, onSaved }: { visible: boolean; base: string; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<FeeKind>("fixed");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const a = rupeesOf(amount);
    if (!label.trim()) return setError("Name the fee");
    if (!a) return setError("Enter the amount in rupees");
    setBusy(true);
    setError("");
    try {
      await api(`${base}/fees`, { method: "POST", body: { label: label.trim(), kind, amount: a } });
      setLabel("");
      setAmount("");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Add fee" onClose={onClose}>
      <Field placeholder="e.g. Professional fee, appearance" value={label} onChangeText={setLabel} />
      <Choice options={FEE_KINDS} value={kind} onChange={setKind} labels={FEE_KIND_LABEL} />
      <Field label="Amount (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <ErrorText>{error}</ErrorText>
      <Button title="Save" onPress={save} busy={busy} />
    </Sheet>
  );
}
