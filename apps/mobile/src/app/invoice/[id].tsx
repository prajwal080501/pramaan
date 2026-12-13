import { Stack, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { Button, Card, Choice, ErrorText, Field, Loading, Pill, Row, Screen, SectionTitle, Sheet } from "@/components/ui";
import { api, newKey } from "@/lib/api";
import { fmtDate, money, rupeesOf, toYmd } from "@/lib/format";
import { openPdf } from "@/lib/pdf";
import { c, type } from "@/lib/theme";
import { METHOD_LABEL, invoiceStatus, type InvoiceDetail, type PaymentMethod } from "@/lib/types";
import { useLoad } from "@/lib/useLoad";

const METHODS: PaymentMethod[] = ["bank", "upi", "cash", "cheque", "other"];

/** An invoice: lines, totals, payments, and the actions its status allows (draft → issue; issued → payment, void). */
export default function InvoiceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: inv, setData, error, loading, refreshing, refresh } = useLoad<InvoiceDetail>(`/billing/invoices/${id}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [paying, setPaying] = useState(false);

  async function act(label: string, p: () => Promise<InvoiceDetail | void>) {
    setBusy(label);
    setErr("");
    try {
      const r = await p();
      if (r) setData(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <Loading />;
  if (!inv) return <Screen><ErrorText>{error}</ErrorText></Screen>;
  const st = invoiceStatus(inv);
  const open = inv.status === "issued" || inv.status === "partially_paid";
  const tax = inv.cgst + inv.sgst + inv.igst;

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Stack.Screen options={{ title: inv.number ?? "Draft invoice" }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pill label={st.label} tone={st.tone} />
        <Text style={type.small}>{inv.client?.name ?? "No client"}</Text>
      </View>
      <Text style={[type.title, { marginTop: 8 }]}>{money(inv.total)}</Text>
      <Text style={type.small}>
        {inv.issueDate ? `Issued ${fmtDate(inv.issueDate)}` : "Not issued yet"}
        {inv.dueDate ? ` · due ${fmtDate(inv.dueDate)}` : ""}
        {open && inv.amountPaid ? ` · ${money(inv.balance)} to pay` : ""}
      </Text>
      {inv.voidReason ? <Text style={[type.small, { color: c.red }]}>Void: {inv.voidReason}</Text> : null}

      <View style={{ gap: 10, marginTop: 16 }}>
        {inv.status === "draft" ? (
          <Button
            title="Issue invoice"
            icon="send"
            busy={busy === "issue"}
            onPress={() =>
              Alert.alert("Issue this invoice?", "It gets the next number and can't be edited after; only voided.", [
                { text: "Cancel", style: "cancel" },
                { text: "Issue", onPress: () => void act("issue", () => api<InvoiceDetail>(`/billing/invoices/${inv.id}/issue`, { method: "POST", idempotent: true })) },
              ])
            }
          />
        ) : null}
        {open ? <Button title="Record payment" icon="payments" onPress={() => setPaying(true)} /> : null}
        <Button title="Open PDF" kind="secondary" icon="picture_as_pdf" busy={busy === "pdf"} onPress={() => void act("pdf", () => openPdf(`/billing/invoices/${inv.id}/pdf`, inv.number ? `Invoice ${inv.number}` : "Draft invoice"))} />
      </View>
      <ErrorText>{err}</ErrorText>

      <SectionTitle>Lines</SectionTitle>
      <Card style={{ padding: 0 }}>
        {inv.lines.length === 0 ? <Row first title="No lines" /> : null}
        {inv.lines.map((l, i) => (
          <Row key={l.id} first={i === 0} title={l.description} right={<Text style={[type.body, { fontWeight: "600" }]}>{money(l.amount)}</Text>} />
        ))}
        <Row title="Subtotal" right={<Text style={type.body}>{money(inv.subtotal)}</Text>} />
        {tax ? <Row title="GST" right={<Text style={type.body}>{money(tax)}</Text>} /> : null}
        <Row title="Total" right={<Text style={[type.body, { fontWeight: "700" }]}>{money(inv.total)}</Text>} />
      </Card>

      {inv.allocations.length ? (
        <>
          <SectionTitle>Payments</SectionTitle>
          <Card style={{ padding: 0 }}>
            {inv.allocations.map((a, i) => (
              <Row
                key={a.id}
                first={i === 0}
                icon="check_circle"
                title={money(a.amount)}
                subtitle={`${fmtDate(a.payment.date)} · ${METHOD_LABEL[a.payment.method]}${a.payment.reference ? ` · ${a.payment.reference}` : ""}`}
              />
            ))}
          </Card>
        </>
      ) : null}

      {inv.status === "draft" ? (
        <Button
          title="Delete draft"
          kind="danger"
          style={{ marginTop: 24 }}
          onPress={() =>
            Alert.alert("Delete this draft?", "The work on it becomes unbilled again.", [
              { text: "Cancel", style: "cancel" },
              { text: "Delete", style: "destructive", onPress: () => void act("delete", async () => { await api(`/billing/invoices/${inv.id}`, { method: "DELETE" }); router.back(); }) },
            ])
          }
        />
      ) : inv.status !== "void" ? (
        <Button
          title="Void invoice"
          kind="danger"
          style={{ marginTop: 24 }}
          onPress={() =>
            Alert.alert("Void this invoice?", "The number stays used and the invoice is kept as void. Payments on it become unallocated.", [
              { text: "Cancel", style: "cancel" },
              { text: "Void", style: "destructive", onPress: () => void act("void", () => api<InvoiceDetail>(`/billing/invoices/${inv.id}/void`, { method: "POST", body: {} })) },
            ])
          }
        />
      ) : null}

      <PaymentSheet
        visible={paying}
        invoice={inv}
        onClose={() => setPaying(false)}
        onSaved={() => {
          setPaying(false);
          refresh();
        }}
      />
    </Screen>
  );
}

function PaymentSheet({ visible, invoice, onClose, onSaved }: { visible: boolean; invoice: InvoiceDetail; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState(String(invoice.balance / 100));
  const [method, setMethod] = useState<PaymentMethod>("bank");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [key] = useState(newKey);

  async function save() {
    const a = rupeesOf(amount);
    if (!a) return setError("Enter the amount received");
    setBusy(true);
    setError("");
    try {
      await api("/billing/payments", {
        method: "POST",
        idempotent: key,
        body: { invoiceId: invoice.id, clientId: invoice.client?.id ?? null, amount: a, date: toYmd(new Date()), method, reference: reference.trim() || null },
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not record the payment");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Record payment" onClose={onClose}>
      <Field label="Amount received (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <Choice options={METHODS} value={method} onChange={setMethod} labels={METHOD_LABEL} />
      <Field label="Reference (UTR, cheque no.)" value={reference} onChangeText={setReference} />
      <ErrorText>{error}</ErrorText>
      <Button title="Save payment" onPress={save} busy={busy} />
    </Sheet>
  );
}
