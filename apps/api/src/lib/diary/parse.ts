/**
 * Quick Capture: one typed or spoken line ("Mehta adjourned to 15 Jan for arguments") turned into
 * a preview the user confirms. Rules only, no LLM: dates the way Indian courts and lawyers write
 * them, a few intent keywords, and a fuzzy match against the matters the user can see.
 * Pure functions, so the e2e script and the mobile app get the same answers.
 */

export const OUTCOMES = ["adjourned", "heard", "reserved", "disposed", "not_reached"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type Intent = "adjournment" | "outcome" | "reminder" | "note";

export interface ParsedDate {
  /** YYYY-MM-DD */
  date?: string;
  /** HH:MM, 24-hour */
  time?: string;
  /** The text with the date and time phrases taken out. */
  rest: string;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_RE = "(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday|sday)?";
const NUM_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10 };

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function valid(y: number, m: number, d: number) {
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Add days (or months) to a YYYY-MM-DD, in calendar terms. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** A date without a year is the next one on or after today ("15 Jan" in December is next January). */
function withYear(today: string, m: number, d: number, y?: number): string | undefined {
  if (y !== undefined) {
    if (y < 100) y += 2000;
    return valid(y, m, d) ? ymd(y, m, d) : undefined;
  }
  const ty = Number(today.slice(0, 4));
  for (const year of [ty, ty + 1]) {
    if (valid(year, m, d) && ymd(year, m, d) >= today) return ymd(year, m, d);
  }
  return undefined;
}

/** Court hours: a bare "at 2" means 2 PM, "at 10" means 10 AM. */
function clock(h: number, min: number, ampm?: string): string | undefined {
  if (ampm) {
    const pm = ampm.startsWith("p");
    if (h < 1 || h > 12) return undefined;
    h = (h % 12) + (pm ? 12 : 0);
  } else if (h >= 1 && h <= 7) h += 12;
  if (h > 23 || min > 59) return undefined;
  return `${pad(h)}:${pad(min)}`;
}

/**
 * The first date and time in the text. `today` is YYYY-MM-DD in the user's zone. Day-first, as
 * written in India: 05/01/27 is 5 January 2027.
 */
export function parseDate(text: string, today: string): ParsedDate {
  let rest = ` ${text} `;
  let time: string | undefined;
  let date: string | undefined;
  const cut = (m: RegExpExecArray) => {
    rest = rest.slice(0, m.index) + " " + rest.slice(m.index + m[0].length);
  };

  // Time first, so "10.30" is not read as a date.
  const timeRes: [RegExp, (m: RegExpExecArray) => string | undefined][] = [
    [/\b(?:at\s+)?(\d{1,2})[:.](\d{2})\s*([ap])\.?m\.?(?=\W)/i, (m) => clock(+m[1], +m[2], m[3].toLowerCase())],
    [/\b(?:at\s+)?(\d{1,2})\s*([ap])\.?m\.?(?=\W)/i, (m) => clock(+m[1], 0, m[2].toLowerCase())],
    [/\bat\s+(\d{1,2})[:.](\d{2})\b/i, (m) => clock(+m[1], +m[2])],
    [/\b(\d{1,2}):(\d{2})\b/, (m) => clock(+m[1], +m[2])],
    [/\bat\s+(\d{1,2})\b(?![/.-]\d)(?!\s*(?:st|nd|rd|th)\b)(?!\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i, (m) => clock(+m[1], 0)],
  ];
  for (const [re, fn] of timeRes) {
    const m = re.exec(rest);
    const t = m && fn(m);
    if (m && t) {
      time = t;
      cut(m);
      break;
    }
  }

  const dateRes: [RegExp, (m: RegExpExecArray) => string | undefined][] = [
    // 15 Jan, 15th January 2027, 15-Jan-27
    [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]*(?:of\\s+)?${MONTH_RE}\\b\\.?(?:[\\s,-]+(\\d{4}|\\d{2})\\b)?`, "i"),
      (m) => withYear(today, MONTHS[m[2].toLowerCase()], +m[1], m[3] ? +m[3] : undefined)],
    // Jan 15, January 15th, 2027
    [new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`, "i"),
      (m) => withYear(today, MONTHS[m[1].toLowerCase()], +m[2], m[3] ? +m[3] : undefined)],
    // 15/01/2027, 15.1.27, 15-01
    [/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?\b/, (m) => withYear(today, +m[2], +m[1], m[3] ? +m[3] : undefined)],
    [/\bday after(?:\s+tomorrow)?\b/i, () => addDays(today, 2)],
    [/\b(?:tomorrow|tmrw|tmr|tomm?orow)\b/i, () => addDays(today, 1)],
    [/\btoday\b/i, () => today],
    [/\b(?:in|after)\s+(\d+|a|an|one|two|three|four|five|six|seven|eight|ten)\s+(day|week|month)s?\b/i, (m) => {
      const n = /^\d+$/.test(m[1]) ? +m[1] : NUM_WORDS[m[1].toLowerCase()];
      const unit = m[2].toLowerCase();
      return unit === "month" ? addMonths(today, n) : addDays(today, unit === "week" ? n * 7 : n);
    }],
    [/\bnext\s+(week|month)\b/i, (m) => (m[1].toLowerCase() === "week" ? addDays(today, 7) : addMonths(today, 1))],
    // next Monday / on Friday: the coming one, never today
    [new RegExp(`\\b(?:next\\s+|on\\s+|this\\s+)?${DAY_RE}\\b`, "i"), (m) => {
      const key = m[1].toLowerCase().slice(0, 3);
      const target = DAYS.findIndex((d) => d.startsWith(key));
      if (target < 0) return undefined;
      const diff = ((target - weekday(today) + 7) % 7) || 7;
      return addDays(today, diff);
    }],
  ];
  for (const [re, fn] of dateRes) {
    const m = re.exec(rest);
    const d = m && fn(m);
    if (m && d) {
      date = d;
      cut(m);
      break;
    }
  }

  return { date, time, rest: rest.replace(/\s+/g, " ").trim() };
}

/* ---------- Intent ---------- */

const ADJOURN = /\b(adjourned|adjourn|adj\.|next date|n\.d\.|listed (?:on|for)|stood over|s\.o\.|posted (?:to|for|on)|put up (?:on|for)|fixed (?:for|on)|re-?notified|renotify|to come up on|next hearing)\b/i;
const OUTCOME_WORDS: [Outcome, RegExp][] = [
  ["not_reached", /\b(not reached|not taken up|did not reach|didn'?t reach|could not be taken up|board did not)\b/i],
  ["disposed", /\b(disposed(?: of)?|dismissed|allowed|decreed|withdrawn|settled|quashed)\b/i],
  ["reserved", /\b(reserved|order reserved|judgment reserved|judgement reserved|closed for (?:orders|judgment))\b/i],
  ["heard", /\b(heard|part[- ]heard|arguments (?:concluded|done|completed|advanced))\b/i],
];
const REMIND = /\b(file|filing|submit|deadline|due|remind(?: me)?|limitation|last date|serve|deposit|pay|send|call|draft|prepare)\b/i;

export function detectIntent(text: string, hasDate: boolean): { intent: Intent; outcome?: Outcome } {
  const adjourn = ADJOURN.test(text);
  const outcome = OUTCOME_WORDS.find(([, re]) => re.test(text))?.[0];
  if (adjourn || (hasDate && (outcome === "not_reached" || outcome === "heard"))) {
    return { intent: "adjournment", outcome: outcome === "not_reached" || outcome === "heard" ? outcome : "adjourned" };
  }
  if (outcome) return { intent: "outcome", outcome };
  if (hasDate && REMIND.test(text)) return { intent: "reminder" };
  return { intent: "note" };
}

/** "for arguments", "for evidence of PW-2": what the next date is for. */
export function purposeOf(rest: string): string | undefined {
  const m = /\bfor\s+([^,.;]{3,80})/i.exec(rest);
  return m ? m[1].trim() : undefined;
}

/* ---------- Matter matching ---------- */

export interface MatterCandidate {
  id: string;
  name: string;
  matterNumber: string | null;
  caseNumber: string | null;
  clientName: string | null;
  parties: string[];
}

export interface MatterMatch {
  id: string;
  name: string;
  matterNumber: string | null;
  caseNumber: string | null;
  score: number;
}

// Words that say nothing about which matter is meant.
const STOP = new Set([
  "the", "and", "for", "with", "from", "into", "this", "that", "then", "than", "vs", "versus", "ors", "others", "anr", "another",
  "ltd", "limited", "pvt", "private", "llp", "inc", "co", "company", "state", "union", "india", "govt", "government", "case", "matter",
  "suit", "petition", "appeal", "writ", "court", "high", "district", "civil", "criminal", "bench", "hon", "honble", "today", "tomorrow",
  "next", "date", "adjourned", "adjourn", "listed", "hearing", "heard", "reserved", "disposed", "order", "orders", "arguments", "argument",
  "evidence", "reply", "filed", "file", "remind", "deadline", "note", "notes", "client", "call", "week", "weeks", "month", "months",
  "day", "days", "not", "reached", "stood", "over", "posted", "fixed", "mr", "mrs", "ms", "dr", "adv", "shri", "smt", "sir",
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec", "january", "february", "march", "april", "june",
  "july", "august", "september", "october", "november", "december", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
]);

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Levenshtein distance, stopping early once it passes `max`. */
function within(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}

/** 1 for the same word, 0.85 for a typo or a prefix ("Meh" no, "Mehtaa" yes), else 0. */
function wordScore(token: string, word: string): number {
  if (token === word) return 1;
  if (word.length >= 5 && token.length >= 4 && word.startsWith(token)) return 0.85;
  const max = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
  return max && within(token, word, max) ? 0.85 : 0;
}

/**
 * Up to three matters the text most likely refers to. A matter or case number in the text is a
 * sure match; otherwise distinctive words of the name, client or parties are compared, with
 * room for one or two typos.
 */
export function matchMatters(text: string, matters: MatterCandidate[], limit = 3): MatterMatch[] {
  const tokens = [...new Set(words(text))];
  const flat = squash(text);
  const scored: MatterMatch[] = [];

  for (const m of matters) {
    let score = 0;
    for (const num of [m.caseNumber, m.matterNumber]) {
      const n = num && squash(num);
      if (n && n.length >= 3 && flat.includes(n)) score = 1;
    }
    if (score < 1 && tokens.length) {
      for (const field of [m.name, m.clientName, ...m.parties]) {
        const fw = field ? [...new Set(words(field))] : [];
        if (!fw.length) continue;
        let hit = 0;
        let matched = 0;
        for (const w of fw) {
          const best = Math.max(0, ...tokens.map((t) => wordScore(t, w)));
          if (best) {
            hit += best;
            matched++;
          }
        }
        if (!matched) continue;
        // One distinctive word is a good sign; every word of the name is better.
        const s = (0.55 + 0.4 * (matched / fw.length)) * (hit / matched) * (field === m.name ? 1 : 0.92);
        score = Math.max(score, s);
      }
    }
    if (score >= 0.5) scored.push({ id: m.id, name: m.name, matterNumber: m.matterNumber, caseNumber: m.caseNumber, score: Math.round(score * 100) / 100 });
  }
  return scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}

/* ---------- The whole line ---------- */

export interface Capture {
  text: string;
  intent: Intent;
  outcome?: Outcome;
  date?: string;
  time?: string;
  purpose?: string;
  matches: MatterMatch[];
}

export function parseCapture(text: string, today: string, matters: MatterCandidate[]): Capture {
  const { date, time, rest } = parseDate(text, today);
  const { intent, outcome } = detectIntent(text, !!date);
  const purpose = intent === "adjournment" ? purposeOf(rest) : undefined;
  // Words that went into the date are not matter names.
  const matches = matchMatters(rest, matters);
  return { text, intent, outcome, date, time, purpose, matches };
}
