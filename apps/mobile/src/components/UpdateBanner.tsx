import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FadeIn, Icon, Pressy, tick } from "./ui";
import { c, gradient, shadow } from "@/lib/theme";

/**
 * Over-the-air updates (EAS Update). expo-updates checks on every launch and downloads in the
 * background; we also check when the app comes back to the foreground (at most every 15 minutes).
 * A downloaded update applies on the next cold start, or at once from this banner.
 * Disabled in development and Expo Go, where Updates.isEnabled is false.
 */

const CHECK_EVERY_MS = 15 * 60 * 1000;

/** Check and download now; true when an update is ready to apply. */
export async function fetchUpdateNow(): Promise<boolean> {
  if (!Updates.isEnabled || __DEV__) return false;
  const check = await Updates.checkForUpdateAsync();
  if (!check.isAvailable) return false;
  await Updates.fetchUpdateAsync();
  return true;
}

export function UpdateBanner() {
  const { isUpdatePending } = Updates.useUpdates();
  const [dismissed, setDismissed] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!Updates.isEnabled || __DEV__) return;
    let last = Date.now(); // the launch check just ran
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" || Date.now() - last < CHECK_EVERY_MS) return;
      last = Date.now();
      fetchUpdateNow().catch(() => {}); // offline or server error: try again next time
    });
    return () => sub.remove();
  }, []);

  if (!isUpdatePending || dismissed) return null;
  return (
    <FadeIn style={[s.wrap, { top: insets.top + 8 }]}>
      <View style={s.banner}>
        <Icon name="system_update" color="#fff" size={20} />
        <View style={{ flex: 1 }}>
          <Text style={s.title}>A new version is ready</Text>
          <Text style={s.sub}>Restart to get the latest Pramaan.</Text>
        </View>
        <Pressy
          accessibilityRole="button"
          haptic="light"
          onPress={() => {
            tick("success");
            Updates.reloadAsync().catch(() => setDismissed(true));
          }}
          style={s.restart}
        >
          <Text style={{ color: c.brand, fontWeight: "700" }}>Restart</Text>
        </Pressy>
        <Pressy accessibilityRole="button" accessibilityLabel="Later" onPress={() => setDismissed(true)} hitSlop={8} scaleTo={0.85}>
          <Icon name="close" color="rgba(255,255,255,0.85)" size={18} />
        </Pressy>
      </View>
    </FadeIn>
  );
}

const s = StyleSheet.create({
  wrap: { position: "absolute", left: 12, right: 12, zIndex: 100 },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 20,
    backgroundColor: c.brand,
    experimental_backgroundImage: gradient,
    boxShadow: shadow.raised,
  },
  title: { color: "#fff", fontWeight: "700", fontSize: 15 },
  sub: { color: "rgba(255,255,255,0.85)", fontSize: 12 },
  restart: { backgroundColor: "#fff", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
});
