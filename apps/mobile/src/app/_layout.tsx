import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Loading } from "@/components/ui";
import { UpdateBanner } from "@/components/UpdateBanner";
import { SessionProvider, useSession } from "@/lib/session";
import { c } from "@/lib/theme";

function Root() {
  const { ready, me } = useSession();
  if (!ready) return <Loading />;
  const signedIn = !!me;
  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: c.bg },
        headerTintColor: c.brand,
        headerTitleStyle: { color: c.label },
        contentStyle: { backgroundColor: c.bg },
      }}
    >
      <Stack.Protected guard={signedIn} redirectTo="login">
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="matter/[id]" options={{ title: "" }} />
        <Stack.Screen name="capture" options={{ presentation: "modal", title: "Quick capture" }} />
        <Stack.Screen name="matter/new" options={{ title: "New matter" }} />
        <Stack.Screen name="client/[id]" options={{ title: "" }} />
        <Stack.Screen name="client/edit" options={{ title: "Client" }} />
        <Stack.Screen name="invoice/[id]" options={{ title: "Invoice" }} />
        <Stack.Screen name="team" options={{ title: "Team" }} />
        <Stack.Screen name="join" options={{ title: "Join a firm" }} />
        <Stack.Screen name="gmail" options={{ headerShown: false, animation: "none" }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn} redirectTo="(tabs)">
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="signup" options={{ title: "Create account" }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function Layout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SessionProvider>
        <Root />
        <UpdateBanner />
      </SessionProvider>
    </SafeAreaProvider>
  );
}
