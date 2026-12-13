import { SymbolView, type AndroidSymbol } from "expo-symbols";
import type { ComponentProps, ReactNode } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { c, radius, type } from "@/lib/theme";

export function Icon({ name, size = 20, color = c.label2 }: { name: AndroidSymbol; size?: number; color?: string }) {
  return <SymbolView name={{ ios: "circle", android: name }} size={size} tintColor={color} />;
}

type ButtonProps = {
  title: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "plain" | "danger";
  busy?: boolean;
  disabled?: boolean;
  icon?: AndroidSymbol;
  style?: StyleProp<ViewStyle>;
};

export function Button({ title, onPress, kind = "primary", busy, disabled, icon, style }: ButtonProps) {
  const fg = kind === "primary" ? "#fff" : kind === "danger" ? c.red : c.brand;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      android_ripple={{ color: "rgba(0,0,0,0.08)" }}
      style={({ pressed }) => [
        s.button,
        kind === "primary" && { backgroundColor: c.brand },
        kind === "secondary" && { backgroundColor: c.brandSoft },
        kind === "danger" && { backgroundColor: c.redSoft },
        kind === "plain" && { backgroundColor: "transparent", paddingHorizontal: 8 },
        (disabled || busy) && { opacity: 0.5 },
        pressed && { opacity: 0.85 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={[s.buttonText, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Field(props: ComponentProps<typeof TextInput> & { label?: string }) {
  const { label, style, ...rest } = props;
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={type.small}>{label}</Text> : null}
      <TextInput placeholderTextColor={c.label3} style={[s.input, style]} {...rest} />
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function Chip({ label, active, onPress, tone }: { label: string; active?: boolean; onPress?: () => void; tone?: "orange" | "green" }) {
  const bg = active ? c.brand : tone === "orange" ? c.orangeSoft : tone === "green" ? c.greenSoft : c.fill;
  const fg = active ? "#fff" : tone === "orange" ? c.orange : tone === "green" ? c.green : c.label;
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[s.chip, { backgroundColor: bg }]} accessibilityRole={onPress ? "button" : "text"}>
      <Text style={{ color: fg, fontSize: 13, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export function SectionTitle({ children, right }: { children: string; right?: ReactNode }) {
  return (
    <View style={s.section}>
      <Text style={type.caption}>{children}</Text>
      {right}
    </View>
  );
}

export function Empty({ icon, title, text, action }: { icon: AndroidSymbol; title: string; text?: string; action?: ReactNode }) {
  return (
    <View style={s.empty}>
      <View style={s.emptyIcon}>
        <Icon name={icon} size={26} color={c.brand} />
      </View>
      <Text style={type.heading}>{title}</Text>
      {text ? <Text style={[type.small, { textAlign: "center" }]}>{text}</Text> : null}
      {action}
    </View>
  );
}

export function ErrorText({ children }: { children: string }) {
  if (!children) return null;
  return <Text style={s.error}>{children}</Text>;
}

export const Loading = () => (
  <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
    <ActivityIndicator color={c.brand} />
  </View>
);

export type Tone = "gray" | "blue" | "orange" | "green" | "red";
const TONES: Record<Tone, [string, string]> = {
  gray: [c.fill, c.label2],
  blue: [c.brandSoft, c.brand],
  orange: [c.orangeSoft, c.orange],
  green: [c.greenSoft, c.green],
  red: [c.redSoft, c.red],
};

/** Small status label, like the web app's pills. */
export function Pill({ label, tone = "gray" }: { label: string; tone?: Tone }) {
  const [bg, fg] = TONES[tone];
  return (
    <View style={{ backgroundColor: bg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: "flex-start" }}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

/** A tappable row inside a Card list. */
export function Row({
  title,
  subtitle,
  icon,
  right,
  onPress,
  first,
  danger,
}: {
  title: string;
  subtitle?: string | null;
  icon?: AndroidSymbol;
  right?: ReactNode;
  onPress?: () => void;
  first?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      android_ripple={onPress ? { color: "rgba(0,0,0,0.05)" } : undefined}
      style={[s.row, !first && s.divider]}
    >
      {icon ? <Icon name={icon} color={danger ? c.red : c.label2} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.body, danger && { color: c.red }]} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={type.small} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ?? (onPress && !danger ? <Icon name="chevron_right" color={c.label3} size={18} /> : null)}
    </Pressable>
  );
}

/** A figure with a caption, for summaries. */
export function Stat({ label, value, tone }: { label: string; value: string; tone?: "orange" | "green" }) {
  return (
    <View style={s.stat}>
      <Text style={type.small}>{label}</Text>
      <Text style={{ fontSize: 20, fontWeight: "700", color: tone === "orange" ? c.orange : tone === "green" ? c.green : c.label }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

/** Bottom sheet with a title, for forms. */
export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
        <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.3)" }} onPress={onClose} accessibilityLabel="Close" />
        <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={s.grabber} />
          <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 12 }}>
            <Text style={[type.heading, { flex: 1 }]}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
              <Icon name="close" color={c.label2} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12 }}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A scrolling screen with pull to refresh. */
export function Screen({ children, refreshing, onRefresh, style }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={[{ padding: 16, paddingBottom: 48 }, style]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[c.brand]} /> : undefined}
    >
      {children}
    </ScrollView>
  );
}

/** Chips to pick one option. */
export function Choice<T extends string>({ options, value, onChange, labels }: { options: readonly T[]; value: T | null; onChange: (v: T) => void; labels: Record<T, string> }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map((o) => (
        <Chip key={o} label={labels[o]} active={value === o} onPress={() => onChange(o)} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 13 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  stat: { flex: 1, minWidth: "45%", backgroundColor: c.card, borderRadius: radius.lg, padding: 14, gap: 4 },
  sheet: { backgroundColor: c.card, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: 20, paddingTop: 10, maxHeight: "88%" },
  grabber: { alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: c.line, marginBottom: 12 },
  button: {
    minHeight: 46,
    borderRadius: radius.md,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    overflow: "hidden",
  },
  buttonText: { fontSize: 16, fontWeight: "600" },
  input: {
    backgroundColor: c.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: c.label,
  },
  card: { backgroundColor: c.card, borderRadius: radius.lg, padding: 16 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  section: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 20, marginBottom: 8, paddingHorizontal: 4 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 40, paddingHorizontal: 24 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: c.brandSoft, alignItems: "center", justifyContent: "center", marginBottom: 4 },
  error: { color: c.red, backgroundColor: c.redSoft, padding: 12, borderRadius: radius.sm, fontSize: 14, overflow: "hidden" },
});
