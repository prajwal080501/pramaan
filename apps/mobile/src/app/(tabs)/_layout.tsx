import { NativeTabs } from "expo-router/native-tabs";
import { useCan } from "@/lib/session";
import { c } from "@/lib/theme";

/** The same sections as the web app's switcher; Clients and Billing only for roles that have them. */
export default function TabsLayout() {
  const clients = useCan("clients");
  const billing = useCan("billing");
  return (
    // Colours set explicitly: left to the system, Android draws a dark bar under light screens.
    <NativeTabs
      backgroundColor={c.card}
      tintColor={c.brand}
      indicatorColor={c.brandSoft}
      rippleColor="rgba(0,113,227,0.12)"
      iconColor={{ default: c.label2, selected: c.brand }}
      labelStyle={{ default: { color: c.label2, fontSize: 12 }, selected: { color: c.brand, fontSize: 12, fontWeight: "700" } }}
      labelVisibilityMode="labeled"
    >
      <NativeTabs.Trigger name="index" contentStyle={{ backgroundColor: c.bg }}>
        <NativeTabs.Trigger.Label>Today</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="calendar" md="today" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="matters" contentStyle={{ backgroundColor: c.bg }}>
        <NativeTabs.Trigger.Label>Matters</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="folder" md="folder" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="clients" hidden={!clients} contentStyle={{ backgroundColor: c.bg }}>
        <NativeTabs.Trigger.Label>Clients</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.2" md="group" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="billing" hidden={!billing} contentStyle={{ backgroundColor: c.bg }}>
        <NativeTabs.Trigger.Label>Billing</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="indianrupeesign" md="currency_rupee" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings" contentStyle={{ backgroundColor: c.bg }}>
        <NativeTabs.Trigger.Label>Me</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.crop.circle" md="account_circle" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
