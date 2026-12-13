import * as Haptics from "expo-haptics";
import { SymbolView, type AndroidSymbol } from "expo-symbols";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { c, gradient, radius, shadow, type } from "@/lib/theme";

/** Light haptic tick; never throws (some phones have no vibrator). */
export const tick = (kind: "select" | "light" | "success" | "warning" = "light") => {
  const p =
    kind === "select"
      ? Haptics.selectionAsync()
      : kind === "success"
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : kind === "warning"
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  p.catch(() => {});
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** A Pressable that springs down a little when touched, with an optional haptic tick. */
export function Pressy({
  style,
  scaleTo = 0.96,
  haptic,
  onPress,
  onPressIn,
  onPressOut,
  children,
  ...rest
}: Omit<PressableProps, "style" | "children"> & { style?: StyleProp<ViewStyle>; scaleTo?: number; haptic?: "select" | "light"; children?: ReactNode }) {
  const [scale] = useState(() => new Animated.Value(1));
  const to = (v: number) => Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 40, bounciness: v === 1 ? 8 : 0 }).start();
  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(e) => {
        to(scaleTo);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        to(1);
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptic) tick(haptic);
        onPress?.(e);
      }}
      style={[style, { transform: [{ scale }] }]}
    >
      {children}
    </AnimatedPressable>
  );
}

/** Fades and lifts its children in once, when first shown. */
export function FadeIn({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: StyleProp<ViewStyle> }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 320, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [v, delay]);
  return (
    <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }]}>{children}</Animated.View>
  );
}

/** The brand-gradient header used at the top of the main screens. */
export function Hero({ eyebrow, title, subtitle, right, children, style }: { eyebrow?: string | null; title: string; subtitle?: string | null; right?: ReactNode; children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[s.hero, style]}>
      <View style={s.heroGlow} />
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          {eyebrow ? <Text style={s.heroEyebrow} numberOfLines={1}>{eyebrow}</Text> : null}
          <Text style={s.heroTitle} numberOfLines={2}>{title}</Text>
          {subtitle ? <Text style={s.heroSub} numberOfLines={2}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

/** Round translucent icon button for use on the Hero. */
export function HeroButton({ icon, label, onPress }: { icon: AndroidSymbol; label: string; onPress: () => void }) {
  return (
    <Pressy accessibilityRole="button" accessibilityLabel={label} onPress={onPress} haptic="select" hitSlop={6} scaleTo={0.9} style={s.heroButton}>
      <Icon name={icon} color="#fff" size={20} />
    </Pressy>
  );
}

/** A switch with a haptic tick. */
export function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Switch
      value={value}
      onValueChange={(v) => {
        tick("select");
        onChange(v);
      }}
      trackColor={{ true: c.brand, false: c.line }}
      thumbColor="#fff"
    />
  );
}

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
    <Pressy
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      haptic="light"
      android_ripple={{ color: "rgba(255,255,255,0.18)" }}
      style={[
        s.button,
        kind === "primary" && { experimental_backgroundImage: gradient, backgroundColor: c.brand, boxShadow: disabled || busy ? undefined : shadow.raised },
        kind === "secondary" && { backgroundColor: c.brandSoft },
        kind === "danger" && { backgroundColor: c.redSoft },
        kind === "plain" && { backgroundColor: "transparent", paddingHorizontal: 8 },
        (disabled || busy) && { opacity: 0.5 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={[s.buttonText, { color: fg }]}>{title}</Text>
    </Pressy>
  );
}

export function Field(props: ComponentProps<typeof TextInput> & { label?: string }) {
  const { label, style, onFocus, onBlur, ...rest } = props;
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={[type.small, { fontWeight: "600" }]}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={c.label3}
        cursorColor={c.brand}
        selectionColor={c.brand}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[s.input, focused && s.inputFocused, style]}
        {...rest}
      />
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
    <Pressy onPress={onPress} disabled={!onPress} haptic="select" scaleTo={0.92} style={[s.chip, { backgroundColor: bg }, active && { boxShadow: shadow.raised }]} accessibilityRole={onPress ? "button" : "text"}>
      <Text style={{ color: fg, fontSize: 13, fontWeight: "600" }}>{label}</Text>
    </Pressy>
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

/** Skeleton placeholders that pulse while a screen loads. */
export function Loading() {
  const [v] = useState(() => new Animated.Value(0.5));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0.5, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, padding: 16, gap: 12 }} accessibilityLabel="Loading">
      <Animated.View style={{ opacity: v, gap: 12 }}>
        <View style={[s.skeleton, { height: 120, borderRadius: radius.lg }]} />
        <View style={[s.skeleton, { width: "40%", height: 14 }]} />
        {[0, 1, 2].map((i) => (
          <View key={i} style={[s.skeleton, { height: 64, borderRadius: radius.lg }]} />
        ))}
      </Animated.View>
    </View>
  );
}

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
      android_ripple={onPress ? { color: "rgba(0,113,227,0.08)" } : undefined}
      style={[s.row, !first && s.divider]}
    >
      {icon ? (
        <View style={[s.rowIcon, danger && { backgroundColor: c.redSoft }]}>
          <Icon name={icon} size={18} color={danger ? c.red : c.brand} />
        </View>
      ) : null}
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
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
        <Pressable style={{ flex: 1, backgroundColor: "rgba(10,20,40,0.38)" }} onPress={onClose} accessibilityLabel="Close" />
        <SlideUp style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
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
        </SlideUp>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SlideUp({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.spring(v, { toValue: 1, useNativeDriver: true, speed: 16, bounciness: 4 }).start();
  }, [v]);
  return <Animated.View style={[style, { transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [400, 0] }) }] }]}>{children}</Animated.View>;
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
      <FadeIn>{children}</FadeIn>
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
  stat: { flex: 1, minWidth: "45%", backgroundColor: c.card, borderRadius: radius.lg, padding: 16, gap: 4, boxShadow: shadow.card },
  sheet: { backgroundColor: c.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingTop: 10, maxHeight: "88%", boxShadow: "0px -8px 30px rgba(0,0,0,0.12)" },
  rowIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: c.brandSoft, alignItems: "center", justifyContent: "center" },
  skeleton: { backgroundColor: "#e3e6ec", borderRadius: 8, height: 16 },
  inputFocused: { borderColor: c.brand, borderWidth: 1.5, boxShadow: "0px 0px 0px 4px rgba(0,113,227,0.12)" },
  hero: { experimental_backgroundImage: gradient, backgroundColor: c.brand, borderRadius: 26, padding: 20, gap: 14, overflow: "hidden", boxShadow: shadow.raised },
  heroGlow: { position: "absolute", right: -60, top: -70, width: 200, height: 200, borderRadius: 100, backgroundColor: "rgba(255,255,255,0.12)" },
  heroEyebrow: { color: "rgba(255,255,255,0.8)", fontSize: 13, fontWeight: "600" },
  heroTitle: { color: "#fff", fontSize: 30, fontWeight: "800", letterSpacing: -0.6 },
  heroSub: { color: "rgba(255,255,255,0.85)", fontSize: 14 },
  heroButton: { width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" },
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
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: c.label,
  },
  card: { backgroundColor: c.card, borderRadius: radius.lg, padding: 16, boxShadow: shadow.card, overflow: "hidden" },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  section: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 20, marginBottom: 8, paddingHorizontal: 4 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 40, paddingHorizontal: 24 },
  emptyIcon: { width: 64, height: 64, borderRadius: 22, backgroundColor: c.brandSoft, alignItems: "center", justifyContent: "center", marginBottom: 4 },
  error: { color: c.red, backgroundColor: c.redSoft, padding: 12, borderRadius: radius.sm, fontSize: 14, overflow: "hidden" },
});
