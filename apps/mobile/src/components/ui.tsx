import { SymbolView, type AndroidSymbol } from "expo-symbols";
import type { ComponentProps, ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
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

const s = StyleSheet.create({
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
