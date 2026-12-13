import { Stack, router, useLocalSearchParams } from "expo-router";
import { Linking, Text, View } from "react-native";
import { Button, Card, ErrorText, Loading, Pill, Row, Screen, SectionTitle, Stat } from "@/components/ui";
import { fmtDate, formatDue, money } from "@/lib/format";
import { useCan } from "@/lib/session";
import { useLoad } from "@/lib/useLoad";
import { type } from "@/lib/theme";
import { CLIENT_TYPE_LABEL, KIND_LABEL, MATTER_STATUS_LABEL, invoiceStatus, type ClientDetail, type InvoiceSummary } from "@/lib/types";

type ClientBilling = { outstanding: number; overdue: number; retainer: number; invoices: InvoiceSummary[] };

export default function ClientScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const canBilling = useCan("billing");
  const canMatters = useCan("matters");
  const { data: cl, error, loading, refreshing, refresh } = useLoad<ClientDetail>(`/clients/${id}`);
  const billing = useLoad<ClientBilling>(canBilling ? `/billing/clients/${id}` : null);

  if (loading) return <Loading />;
  if (!cl) return <Screen><ErrorText>{error}</ErrorText></Screen>;

  const contact = [
    cl.contactPerson && { icon: "person" as const, title: cl.contactPerson, onPress: undefined },
    cl.phone && { icon: "call" as const, title: cl.phone, onPress: () => Linking.openURL(`tel:${cl.phone}`) },
    cl.email && { icon: "mail" as const, title: cl.email, onPress: () => Linking.openURL(`mailto:${cl.email}`) },
    cl.address && { icon: "location_on" as const, title: cl.address, onPress: undefined },
    cl.gstin && { icon: "badge" as const, title: `GSTIN ${cl.gstin}`, onPress: undefined },
  ].filter(Boolean) as { icon: "person"; title: string; onPress?: () => void }[];

  return (
    <Screen refreshing={refreshing} onRefresh={() => { refresh(); billing.reload(); }}>
      <Stack.Screen
        options={{
          title: cl.name,
          headerRight: () => <Button title="Edit" kind="plain" onPress={() => router.push({ pathname: "/client/edit", params: { id: cl.id } })} />,
        }}
      />
      <Text style={type.small}>{CLIENT_TYPE_LABEL[cl.type]}</Text>

      {contact.length ? (
        <Card style={{ padding: 0, marginTop: 12 }}>
          {contact.map((r, i) => (
            <Row key={r.title} first={i === 0} icon={r.icon} title={r.title} onPress={r.onPress} right={<View />} />
          ))}
        </Card>
      ) : null}
      {cl.notes ? <Text style={[type.small, { marginTop: 10 }]}>{cl.notes}</Text> : null}

      {billing.data ? (
        <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
          <Stat label="Outstanding" value={money(billing.data.outstanding)} />
          <Stat label="Overdue" value={money(billing.data.overdue)} tone={billing.data.overdue ? "orange" : undefined} />
        </View>
      ) : null}

      <SectionTitle right={canMatters ? <Button title="New matter" kind="plain" onPress={() => router.push({ pathname: "/matter/new", params: { clientId: cl.id, clientName: cl.name } })} /> : undefined}>
        Matters
      </SectionTitle>
      <Card style={{ padding: 0 }}>
        {cl.matters.length ? (
          cl.matters.map((m, i) => (
            <Row
              key={m.id}
              first={i === 0}
              title={m.name}
              subtitle={[m.caseNumber || m.matterNumber, m.court].filter(Boolean).join(" · ") || null}
              right={<Pill label={MATTER_STATUS_LABEL[m.status]} tone={m.status === "open" ? "green" : m.status === "on_hold" ? "orange" : "gray"} />}
              onPress={() => router.push({ pathname: "/matter/[id]", params: { id: m.id, name: m.name } })}
            />
          ))
        ) : (
          <Row first title="No matters yet" />
        )}
      </Card>

      {cl.reminders.length ? (
        <>
          <SectionTitle>Coming up</SectionTitle>
          <Card style={{ padding: 0 }}>
            {cl.reminders.slice(0, 8).map((r, i) => (
              <Row key={r.id} first={i === 0} title={r.title} subtitle={`${KIND_LABEL[r.kind]} · ${formatDue(r.dueAt, r.allDay)} · ${r.spaceName}`} />
            ))}
          </Card>
        </>
      ) : null}

      {billing.data?.invoices.length ? (
        <>
          <SectionTitle>Invoices</SectionTitle>
          <Card style={{ padding: 0 }}>
            {billing.data.invoices.slice(0, 10).map((inv, i) => {
              const st = invoiceStatus(inv);
              return (
                <Row
                  key={inv.id}
                  first={i === 0}
                  title={inv.number ?? "Draft"}
                  subtitle={`${money(inv.total)}${inv.issueDate ? ` · ${fmtDate(inv.issueDate)}` : ""}`}
                  right={<Pill label={st.label} tone={st.tone} />}
                  onPress={() => router.push({ pathname: "/invoice/[id]", params: { id: inv.id } })}
                />
              );
            })}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
