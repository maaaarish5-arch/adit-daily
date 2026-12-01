// Student Journeys: one internal record per student, written on Marish's Mac
// (Desktop/USMLE Vault/Student Journeys/students|past/<slug>/record.json) and
// pushed here as text-only JSON by tools/push_web.py. This app only shows them;
// nothing here edits a record. Passcode-locked (JOURNEYS_PASSCODE): the records
// hold real names, quotes and scores.

export type JTimeline = { date: string; type: string; text: string; source: string };
export type JScore = { date: string; kind: string; label: string; pct: number | null; source: string };
export type JQuote = { date: string; text: string; source: string };
export type JWin = { date: string; type: string; summary: string; evidence: string };
export type JUpcoming = { date: string; what: string; source: string };
export type JPosted = { platform: string; date: string; type: string; ref: string };
export type JProof = { date: string; what: string };
export type JAsset = { kind: string; ref: string; note: string };
export type JResult = { date: string; outcome: string; score: string; source: string };

export type Journey = {
  id: string | null;
  name: string;
  public: string;
  slug: string;
  status: string;
  exam: string;
  joined: string;
  exam_date: string;
  result: JResult | null;
  angles: string[];
  profile: string;
  baseline: string;
  timeline: JTimeline[];
  scores: JScore[];
  quotes: JQuote[];
  proof: JProof[];
  wins: JWin[];
  upcoming: JUpcoming[];
  posted: JPosted[];
  flags: string[];
  assets: JAsset[];
  updated: string;
  /** "students" or "past" — which folder the record came from. */
  folder: string;
};

export type JourneysDoc = { students: Journey[]; syncedAt: string | null };

export const MAX_JOURNEYS = 600;

/* -------------------------------- cleaning -------------------------------- */

const str = (v: unknown, max = 4000): string =>
  typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : "";

const arr = (v: unknown, max = 400): Record<string, unknown>[] =>
  Array.isArray(v)
    ? (v.filter((x) => x && typeof x === "object").slice(0, max) as Record<string, unknown>[])
    : [];

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number.parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Local file paths never reach the web: a proof row keeps only what it shows. */
const webRef = (v: unknown) => {
  const s = str(v, 600);
  return /^https?:\/\//.test(s) ? s : "";
};

export function cleanJourney(raw: unknown): Journey | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = str(r.name, 120).trim();
  const slug = str(r.slug, 160).trim();
  if (!name || !slug) return null;
  const res = r.result && typeof r.result === "object" ? (r.result as Record<string, unknown>) : null;
  const content = r.content && typeof r.content === "object" ? (r.content as Record<string, unknown>) : {};
  return {
    id: typeof r.id === "string" && r.id ? r.id.slice(0, 64) : null,
    name,
    public: str(r.public, 40),
    slug,
    status: str(r.status, 30).toLowerCase(),
    exam: str(r.exam, 40),
    joined: str(r.joined, 20),
    exam_date: str(r.exam_date, 20),
    result: res
      ? { date: str(res.date, 20), outcome: str(res.outcome, 40), score: str(res.score, 300), source: str(res.source, 600) }
      : null,
    angles: Array.isArray(r.angles) ? r.angles.map((a) => str(a, 60)).filter(Boolean).slice(0, 20) : [],
    profile: str(r.profile, 2000),
    baseline: str(r.baseline, 1000),
    timeline: arr(r.timeline).map((t) => ({ date: str(t.date, 20), type: str(t.type, 30), text: str(t.text, 800), source: str(t.source, 400) })),
    scores: arr(r.scores).map((s) => ({ date: str(s.date, 20), kind: str(s.kind, 30), label: str(s.label, 160), pct: num(s.pct), source: str(s.source, 400) })),
    quotes: arr(r.quotes, 100).map((q) => ({ date: str(q.date, 20), text: str(q.text, 2000), source: str(q.source, 400) })),
    proof: arr(r.proof, 100).map((p) => ({ date: str(p.date, 20), what: str(p.what, 300) })),
    wins: arr(r.wins, 100).map((w) => ({ date: str(w.date, 20), type: str(w.type, 40), summary: str(w.summary, 600), evidence: str(w.evidence, 400) })),
    upcoming: arr(r.upcoming, 50).map((u) => ({ date: str(u.date, 20), what: str(u.what, 300), source: str(u.source, 400) })),
    posted: arr(content.posted, 200).map((p) => ({ platform: str(p.platform, 30), date: str(p.date, 20), type: str(p.type, 40), ref: webRef(p.ref) })),
    flags: Array.isArray(r.flags) ? r.flags.map((f) => str(f, 600)).filter(Boolean).slice(0, 60) : [],
    assets: arr(r.assets, 60).map((a) => ({ kind: str(a.kind, 40), ref: webRef(a.ref), note: str(a.note, 400) })),
    updated: str(r.updated, 20),
    folder: str(r.folder, 20) || (str(r.status, 30) === "passed" ? "past" : "students"),
  };
}

export function cleanJourneys(raw: unknown): Journey[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Journey[] = [];
  for (const r of raw.slice(0, MAX_JOURNEYS)) {
    const j = cleanJourney(r);
    if (!j) continue;
    // A student who passed one Step and studies for the next has two records
    // (past/ and students/) under the same slug: both are kept.
    const key = `${j.folder}:${j.slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(j);
  }
  return out;
}

/* ------------------------------ the sections ------------------------------ */

const FULL = /^\d{4}-\d{2}-\d{2}$/;
export const isFullDate = (d: string) => FULL.test(d);

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Today's date in IST — the team works in IST. */
export const istToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export const isPassed = (j: Journey) =>
  j.status === "passed" || /pass/i.test(j.result?.outcome ?? "");

/** Flags that mean "a win exists that has not been posted/quoted yet". */
const WIN_FLAG = /^(unposted_win|just_joined|progress_6wk|going_to_pass|score_jump|passed)(?![_\w])/i;
/** A progress_6wk flag that only says when it falls due is not a win yet. */
const NOT_YET = /^progress_6wk\b[^:]*\bdue\b|^progress_6wk\s*:\s*due\b/i;
export const winFlags = (j: Journey) =>
  j.flags.filter((f) => WIN_FLAG.test(f.trim()) && !NOT_YET.test(f.trim()));
export const flagKey = (f: string) => (f.match(/^[A-Za-z0-9_]+/)?.[0] ?? "").toLowerCase();

export type UpcomingRow = { j: Journey; date: string; what: string; exam: boolean };

export function sectionsOf(all: Journey[], today: string) {
  const live = all.filter((j) => j.status !== "left");

  const onboarded = all
    .filter((j) => isFullDate(j.joined) && j.joined <= today && daysBetween(j.joined, today) <= 60)
    .sort((a, b) => b.joined.localeCompare(a.joined));

  const horizon = addDays(today, 21);
  const upcoming: UpcomingRow[] = [];
  for (const j of live) {
    if (isPassed(j)) continue;
    const seen = new Set<string>();
    if (isFullDate(j.exam_date) && j.exam_date >= today && j.exam_date <= horizon) {
      upcoming.push({ j, date: j.exam_date, what: `${j.exam || "Exam"} — exam day`, exam: true });
      seen.add(j.exam_date);
    }
    for (const u of j.upcoming) {
      if (!isFullDate(u.date) || u.date < today || u.date > horizon) continue;
      // Assessments and exam days only — not calls, study blocks or result dates.
      const assessment = /nbme|uwsa|free\s*120|amboss|cbse|cbss|assessment|self[- ]?assess|mock/i.test(u.what);
      const examLike = !assessment && /\b(step\s*[123]|exam|ccs)\b/i.test(u.what);
      if (!assessment && !examLike) continue;
      if (/\bresult|\bcall\b|registration|scheduling|book(ing)?\b/i.test(u.what)) continue;
      if (examLike && seen.has(u.date)) continue;
      upcoming.push({ j, date: u.date, what: u.what, exam: examLike });
    }
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date) || a.j.name.localeCompare(b.j.name));

  const pending = live
    .filter(
      (j) =>
        !isPassed(j) &&
        !(j.result && j.result.outcome) &&
        ((isFullDate(j.exam_date) && j.exam_date < today) ||
          j.status === "awaiting" ||
          j.flags.some((f) => flagKey(f) === "result_pending"))
    )
    .sort((a, b) => (a.exam_date || "9").localeCompare(b.exam_date || "9"));

  const wins = all
    .filter((j) => winFlags(j).length > 0)
    .sort((a, b) => {
      const u = (j: Journey) => (winFlags(j).some((f) => flagKey(f) === "unposted_win") ? 1 : 0);
      return u(b) - u(a) || winFlags(b).length - winFlags(a).length || a.name.localeCompare(b.name);
    });

  const pastSlugs = new Set(all.filter((j) => j.folder === "past").map((j) => j.slug));
  const past = all
    .filter((j) => isPassed(j) && (j.folder === "past" || !pastSlugs.has(j.slug)))
    .sort((a, b) => (b.result?.date ?? "").localeCompare(a.result?.date ?? "") || a.name.localeCompare(b.name));

  return { onboarded, upcoming, pending, wins, past };
}

/** Stable key for a record: the same slug can live in students/ and past/. */
export const jKey = (j: Journey) => `${j.folder}:${j.slug}`;
