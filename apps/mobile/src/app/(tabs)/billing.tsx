import { router } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Card, Choice, Empty, ErrorText, Loading, Pill, Row, Screen, SectionTitle, Stat } from "@/components/ui";
import { fmtDate, money } from "@/lib/format";
import { useLoad } from "@/lib/useLoad";
import { c, type } from "@/lib/theme";
import { invoiceStatus, type InvoiceSummary, type ReceivablesSummary } from "@/lib/types";

const FILTERS = ["unpaid", "overdue", "draft", "paid", "all"] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABEL: Record<Filter, string> = { unpaid: "Unpaid", overdue: "Overdue", draft: "Drafts", paid: "Paid", all: "All" };

export default function Billing() {
  const [filter, setFilter] = useState<Filter>("unpaid");
  const summary = useLoad<ReceivablesSummary>("/billing/summary");
  const list = useLoad<{ invoices: InvoiceSummary[] }>(`/billing/invoices?status=${filter}`);

  if (summary.loading) return <Loading />;
  const sum = summary.data;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["top"]}>
      <Screen
        refreshing={summary.refreshing}
        onRefresh={() => {
          summary.refresh();
          list.reload();
        }}
      >
        <Text style={type.title}>Billing</Text>
        <ErrorText>{summary.error}</ErrorText>
        {sum ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
            <Stat label="Outstanding" value={money(sum.outstanding)} />
            <Stat label="Overdue" value={money(sum.overdue)} tone={sum.overdue ? "orange" : undefined} />
            <Stat label="Collected this month" value={money(sum.collectedThisMonth)} tone="green" />
            <Stat label="Not yet billed" value={money(sum.unbilled)} />
          </View>
        ) : null}

        {sum && sum.unbilledMatters.length ? (
          <>
            <SectionTitle>Ready to bill</SectionTitle>
            <Card style={{ padding: 0 }}>
              {sum.unbilledMatters.slice(0, 5).map((m, i) => (
                <Row
                  key={m.spaceId}
                  first={i === 0}
                  title={m.name}
                  subtitle={[m.clientName, `${m.items} item${m.items === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
                  right={<Text style={[type.body, { fontWeight: "600" }]}>{money(m.amount)}</Text>}
                  onPress={() => router.push({ pathname: "/matter/[id]", params: { id: m.spaceId, name: m.name, tab: "billing" } })}
                />
              ))}
            </Card>
          </>
        ) : null}

        <SectionTitle>Invoices</SectionTitle>
        <Choice options={FILTERS} value={filter} onChange={setFilter} labels={FILTER_LABEL} />
        <View style={{ height: 10 }} />
        <ErrorText>{list.error}</ErrorText>
        {list.loading ? (
          <Loading />
        ) : list.data?.invoices.length ? (
          <Card style={{ padding: 0 }}>
            {list.data.invoices.map((inv, i) => {
              const st = invoiceStatus(inv);
              return (
                <Row
                  key={inv.id}
                  first={i === 0}
                  title={`${inv.number ?? "Draft"} · ${inv.client?.name ?? inv.space?.name ?? "No client"}`}
                  subtitle={`${money(inv.status === "paid" || inv.status === "draft" ? inv.total : inv.balance)}${inv.dueDate ? ` · due ${fmtDate(inv.dueDate)}` : ""}`}
                  right={<Pill label={st.label} tone={st.tone} />}
                  onPress={() => router.push({ pathname: "/invoice/[id]", params: { id: inv.id } })}
                />
              );
            })}
          </Card>
        ) : (
          <Empty icon="receipt_long" title={`No ${FILTER_LABEL[filter].toLowerCase()} invoices`} text="Create invoices from a matter's Billing tab." />
        )}
      </Screen>
    </SafeAreaView>
  );
}
