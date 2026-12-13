/** One light theme, matching the web app's colours. */
export const c = {
  bg: "#f5f5f7",
  card: "#ffffff",
  label: "#1d1d1f",
  label2: "#6e6e73",
  label3: "#a1a1a6",
  line: "#e5e5ea",
  fill: "#f2f2f7",
  brand: "#0071e3",
  brandSoft: "#eef5ff",
  green: "#248a3d",
  greenSoft: "#e8f5ec",
  orange: "#c93400",
  orangeSoft: "#fff2e8",
  red: "#d70015",
  redSoft: "#ffeef0",
} as const;

export const radius = { sm: 10, md: 14, lg: 20 } as const;

export const type = {
  title: { fontSize: 28, fontWeight: "700", color: c.label, letterSpacing: -0.4 },
  heading: { fontSize: 17, fontWeight: "600", color: c.label },
  body: { fontSize: 15, color: c.label },
  small: { fontSize: 13, color: c.label2 },
  caption: { fontSize: 12, fontWeight: "600", color: c.label3, textTransform: "uppercase", letterSpacing: 0.4 },
} as const;
