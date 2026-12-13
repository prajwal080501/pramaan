/** One light theme, matching the web app's colours. */
export const c = {
  bg: "#f2f3f7",
  card: "#ffffff",
  label: "#1d1d1f",
  label2: "#6e6e73",
  label3: "#a1a1a6",
  line: "#e5e5ea",
  fill: "#eef0f4",
  brand: "#0071e3",
  brandDeep: "#0a4fbf",
  brandSoft: "#e8f1ff",
  green: "#248a3d",
  greenSoft: "#e5f6ea",
  orange: "#c93400",
  orangeSoft: "#fff0e5",
  red: "#d70015",
  redSoft: "#ffecef",
} as const;

export const radius = { sm: 10, md: 14, lg: 22 } as const;

/** Brand gradient (the logo's), for headers and the main action. */
export const gradient = "linear-gradient(135deg, #2e8fff 0%, #0071e3 55%, #0a4fbf 100%)";

/** Soft, layered shadows (iOS-style depth on Android too). */
export const shadow = {
  card: "0px 1px 2px rgba(16, 24, 40, 0.04), 0px 4px 14px rgba(16, 24, 40, 0.06)",
  raised: "0px 8px 24px rgba(0, 113, 227, 0.32)",
} as const;

export const type = {
  title: { fontSize: 30, fontWeight: "800", color: c.label, letterSpacing: -0.6 },
  heading: { fontSize: 17, fontWeight: "600", color: c.label, letterSpacing: -0.2 },
  body: { fontSize: 15, color: c.label },
  small: { fontSize: 13, color: c.label2 },
  caption: { fontSize: 12, fontWeight: "700", color: c.label3, textTransform: "uppercase", letterSpacing: 0.6 },
} as const;
