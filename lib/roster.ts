// The student roster — the monthly tracker, made live.
//
// Adit edits it, Dr. Marish opens the same URL and sees the same rows. It lives
// in Redis under one key, next to the daily ticks.

import { cleanProgress, type Progress } from "./progress";
import { cleanTz } from "./timezones";
import { MEMO_MAX, cleanStamp } from "./memo";

export const STATUSES = [
  "Active",
  "Paused",
  // On a trial, not enrolled yet. Checked in daily like Active, shown orange.
  "Trial",
  "Trial ended",
  // Exam written, results not out yet. Set by itself the day after the exam
  // date (see "exam follow-up"); off the daily check-in like Completed.
  "Awaiting results",
  "Completed",
  "Left",
  "Pending",
  // Missing in action: not seeing our messages, or not doing anything. Off the
  // daily check-in like Paused, with a band of its own so they aren't lost.
  "MIA",
] as const;
export type Status = (typeof STATUSES)[number];

/** Active and Trial students are both on the daily check-in. */
export function onCheckin(s: { status: Status; archivedAt?: string }): boolean {
  return !s.archivedAt && (s.status === "Active" || s.status === "Trial");
}

export const PAYMENTS = ["Paid", "Partial", "Pending", "Overdue"] as const;
export type Payment = (typeof PAYMENTS)[number];

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** How many months ago a join month was, assuming it falls in the last year.
 *  The roster stores only the month name, so a month later than this one is
 *  read as last year's — January 2027 sorts above December 2026. */
export function monthsAgo(month: string, now: number): number {
  const i = MONTHS.indexOf(month as (typeof MONTHS)[number]);
  if (i < 0) return 12;
  return (now - i + 12) % 12;
}

/* --------------------------------- phases --------------------------------- */
// Where a student is in the programme, and so how hard they need watching.
//   0 — P0, newly joined (30 Nov – 10 Dec 2026): just converted from a trial.
//       Checked twice a day on the P0 tab (Adit in the morning, Shreeman by the
//       evening) and off the Check-in list. After P0_END they read as Phase 1.
//   1 — New student: constant, high-priority attention.
//   2 — Maintenance.
//   3 — Exam coming up, sitting NBMEs: high priority.
//   4 — Exam date set: the highest priority of all. Carries the date itself in `examDate`.
//       A Phase 3 student can carry an exam date too; a week before it they
//       read as Phase 4 on their own (or are moved by hand any time).
//   5 — Match. Stored as 5 but always shown as "M", never "Phase 5".
//   6 — Trial. Stored as 6 but always shown as "T", never "Phase 6". No clock:
//       a trial student stays here until moved by hand.
// Phase 1 lasts two weeks, then the student drops to Phase 2 on their own.
// Students stored as 4 before 5 Oct 2026 were "E/M"; they now read as Phase 4.

export const PHASES = [0, 1, 2, 3, 4, 5, 6] as const;
export type Phase = (typeof PHASES)[number];

export const PHASE_LABELS: Record<Phase, string> = {
  0: "Newly joined",
  1: "New student",
  2: "Maintenance",
  3: "NBME",
  4: "Exam date set",
  5: "Match",
  6: "Trial",
};

/** The short tag on the toggle buttons: P0, P1, P2, P3, P4, M, T. */
export const PHASE_TAGS: Record<Phase, string> = {
  0: "P0",
  1: "P1",
  2: "P2",
  3: "P3",
  4: "P4",
  5: "M",
  6: "T",
};

/** Full name for filters and tooltips: "Phase 1 · New student", "Match phase" or "Trial phase". */
export function phaseName(p: Phase): string {
  return p === 5 || p === 6 ? `${PHASE_LABELS[p]} phase` : `Phase ${p} · ${PHASE_LABELS[p]}`;
}

/** Priority order, highest first — how the check-in list is stacked. */
export const PHASE_PRIORITY: Phase[] = [0, 4, 3, 1, 6, 2, 5];

export const PHASE1_DAYS = 14;

/** The last day of P0, and the day its students start reading as Phase 1. */
export const P0_END = "2026-12-10";
export const P0_AFTER = "2026-12-11";

/** The buttons to offer: P0 goes away once it has ended. */
export function phaseChoices(): Phase[] {
  return PHASES.filter((p) => p !== 0 || today() <= P0_END);
}

/** Was this student in P0 on `day`? From the day they were moved in, to the end. */
export function inP0(s: Pick<Student, "phase" | "phaseSince">, day: string): boolean {
  return s.phase === 0 && day <= P0_END && (!s.phaseSince || day >= s.phaseSince);
}

function daysSince(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  const [ty, tm, td] = today().split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d)) / 86_400_000);
}

/** A Phase 3 student with an exam date reads as Phase 4 from this many days out. */
export const PHASE4_DAYS = 7;

type PhaseFields = Pick<Student, "phase" | "phaseSince"> & { examDate?: string };

/** The phase a student is actually in today — derived, so nobody has to
 *  remember to move them:
 *    Phase 1 expires into Phase 2 two weeks after it was set.
 *    Phase 3 with an exam date becomes Phase 4 a week before the exam. */
export function currentPhase(s: PhaseFields): Phase {
  if (s.phase === 0) {
    if (today() <= P0_END) return 0;
    return daysSince(P0_AFTER) >= PHASE1_DAYS ? 2 : 1;
  }
  if (s.phase === 1 && s.phaseSince && daysSince(s.phaseSince) >= PHASE1_DAYS) return 2;
  if (s.phase === 3 && s.examDate && -daysSince(s.examDate) <= PHASE4_DAYS) return 4;
  return s.phase;
}

/** Days until the exam, or null with no date. Negative once it has passed. */
export function examDaysLeft(s: { examDate?: string }): number | null {
  return s.examDate ? -daysSince(s.examDate) : null;
}

/** Days before a Phase 3 student with an exam date moves to Phase 4 by
 *  themselves, or null if that doesn't apply. */
export function phase4In(s: PhaseFields): number | null {
  if (currentPhase(s) !== 3 || !s.examDate) return null;
  return -daysSince(s.examDate) - PHASE4_DAYS;
}

/** Days left before a Phase 1 student moves to Phase 2, or null if not in Phase 1. */
export function phase1DaysLeft(s: Pick<Student, "phase" | "phaseSince">): number | null {
  if (currentPhase(s) !== 1 || !s.phaseSince) return null;
  // Out of P0, the two weeks run from the day P0 ended.
  return PHASE1_DAYS - daysSince(s.phase === 0 ? P0_AFTER : s.phaseSince);
}

/* ---------------------------- do not disturb ----------------------------- */
// A student can ask not to be messaged for a few days. While they are on DND
// they owe no update, so Check-in moves them aside and the day's score does not
// count them. It ends by itself on `dndUntil` — nobody has to switch it off.

/** The lengths offered on Check-in, in days. */
export const DND_CHOICES = [1, 2, 3, 7] as const;

/** The longest DND the custom "__ days" box accepts. */
export const DND_MAX_DAYS = 90;

/** On DND for this day? `dndFrom` is the first quiet day, `dndUntil` the day
 *  they can be messaged again, so a 2-day DND set on the 5th covers the 5th and
 *  6th and is over on the 7th. */
export function onDnd(s: Pick<Student, "dndFrom" | "dndUntil">, day: string): boolean {
  return Boolean(s.dndUntil) && Boolean(day) && s.dndFrom <= day && day < s.dndUntil;
}

/* ------------------------------ match rhythm ------------------------------ */
// Match students gave an update every other day until 10 Nov 2026; from
// MATCH_DAILY_FROM (11 Nov 2026, Dr. Marish's call) they are daily again, so
// every day is a check-in day. The every-other-day rhythm below still applies
// to days before that, so past check-ins read as they did. The first check-in
// day is 11 Oct 2026 (the rule began on the 10th), or the day after they were
// moved to Match if that is later; then every second day from there. On the
// days between they owe no update, so Check-in leaves them out of the list, the
// bar and the count. Days before their first check-in day keep the daily rule,
// so past check-ins still read right.

export const MATCH_EVERY = 2;
export const MATCH_FROM = "2026-10-11";
export const MATCH_DAILY_FROM = "2026-11-11";

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function isoOf(n: number): string {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

/** The first every-other-day check-in for a Match student. */
function matchStart(s: Pick<Student, "phaseSince">): number {
  const from = dayNumber(MATCH_FROM);
  return s.phaseSince ? Math.max(from, dayNumber(s.phaseSince) + 1) : from;
}

/** Is an update owed from this student on this day? Always yes, except a
 *  Match student between their every-other-day check-ins. */
export function checkinDue(s: Pick<Student, "phase" | "phaseSince">, day: string): boolean {
  if (currentPhase(s) !== 5 || !day || day >= MATCH_DAILY_FROM) return true;
  const gap = dayNumber(day) - matchStart(s);
  return gap < 0 || gap % MATCH_EVERY === 0;
}

/** The first day after `day` that this student is due. */
export function nextCheckin(s: Pick<Student, "phase" | "phaseSince">, day: string): string {
  let n = dayNumber(day) + 1;
  while (!checkinDue(s, isoOf(n))) n++;
  return isoOf(n);
}

/* ---------------------------- exam follow-up ----------------------------- */
// Once a student's exam date has passed:
//   - an Active student moves to Awaiting results by themselves (once per exam
//     date, so setting them back to Active by hand sticks);
//   - from the day after the exam, Check-in asks for a written review until it
//     is marked received.
// Exams before 1 Oct 2026 are left alone: that history predates this rule.

export const REVIEW_FROM = "2026-10-01";
export const REVIEW_MAX = 8000;

/** Has this student's exam happened before `day`? */
export function examPassed(s: Pick<Student, "examDate">, day: string): boolean {
  return Boolean(s.examDate) && s.examDate >= REVIEW_FROM && s.examDate < day;
}

/** Where the written review stands for the current exam date. */
export function reviewState(
  s: Pick<Student, "examDate" | "reviewFor" | "reviewAskedAt" | "reviewDoneAt">
): "todo" | "asked" | "done" {
  if (s.reviewFor !== s.examDate) return "todo";
  if (s.reviewDoneAt) return "done";
  return s.reviewAskedAt ? "asked" : "todo";
}

/** Days after the exam when a review still not asked for counts as missed. */
export const REVIEW_MISSED_DAYS = 2;

/** Whole days from `from` to `to`, both YYYY-MM-DD. */
export function daysBetween(from: string, to: string): number {
  const at = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((at(to) - at(from)) / 86_400_000);
}

/** Nobody has asked for the review yet, REVIEW_MISSED_DAYS or more after the
 *  exam. Once it is asked for, it is no longer missed, received or not. */
export function reviewMissed(
  s: Pick<Student, "examDate" | "reviewFor" | "reviewAskedAt" | "reviewDoneAt">,
  day: string
): boolean {
  return (
    examPassed(s, day) &&
    reviewState(s) === "todo" &&
    daysBetween(s.examDate, day) >= REVIEW_MISSED_DAYS
  );
}

/** Students Check-in should ask for a written review from on `day`. */
export function reviewsDue(students: Student[], day: string): Student[] {
  return students
    .filter((s) => s.status !== "Left" && examPassed(s, day) && reviewState(s) !== "done")
    .sort((a, b) => a.examDate.localeCompare(b.examDate) || a.name.localeCompare(b.name));
}

/** Apply the automatic move to Awaiting results. Returns the same array when
 *  nothing changes. */
export function moveExamPassed(students: Student[], day: string): Student[] {
  let changed = false;
  const next = students.map((s) => {
    if (s.status !== "Active" || !examPassed(s, day) || s.awaitedFor === s.examDate) return s;
    changed = true;
    return { ...s, status: "Awaiting results" as const, awaitedFor: s.examDate };
  });
  return changed ? next : students;
}

export const CURRENCIES = ["USD", "INR"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** One scheduled payment: what is owed, when, and whether it has landed. */
export type Installment = {
  id: string;
  amount: number;
  /** YYYY-MM-DD. Empty when no date has been set yet. */
  due: string;
  paid: boolean;
  /** YYYY-MM-DD — when it actually landed, which is not always the due date. */
  paidOn: string;
};

export type Student = {
  id: string;
  name: string;
  /** Month they joined. */
  month: string;
  status: Status;
  /** Moved out of the live roster but retained in the Archive view. */
  archivedAt: string;
  /** Passed Step 1; independent of current enrolment status. */
  passedStep1: boolean;
  /** Quoted potential value for an unconverted prospect; null means no quote found. */
  pipelineValue: number | null;
  /** As last set by hand. Read it through currentPhase(), which applies the
   *  two-week Phase 1 → Phase 2 move. */
  phase: Phase;
  /** YYYY-MM-DD the phase was set. Starts the two-week Phase 1 clock. */
  phaseSince: string;
  /** YYYY-MM-DD of the exam, entered when the student is moved to Phase 4.
   *  Kept if they move on, so it is not lost. Empty until set. */
  examDate: string;
  /** YYYY-MM-DD, first day of a do-not-disturb stretch. Empty when none. */
  dndFrom: string;
  /** YYYY-MM-DD the DND is over and they can be messaged again. Empty when none. */
  dndUntil: string;
  /** Home time zone (IANA, from lib/timezones). Empty until set. */
  tz: string;
  currency: Currency;
  /** The full fee agreed in the contract. */
  total: number;
  installments: Installment[];
  /** Legacy free-typed fields, kept so nothing entered before the rebuild is
   *  lost. Used only when a student has no total and no instalments yet. */
  payment: Payment;
  remaining: number;
  notes: string;
  /** Systems finished and NBME scores — see lib/progress.ts. */
  progress: Progress;
  /** The Notes box on Check-in — see lib/memo.ts. Written only by /api/memo. */
  memo: string;
  /** ISO time the notes were last changed. Empty until then. */
  memoEditedAt: string;
  /** ISO time the Notes box was last opened. Clears the red dot. */
  memoSeenAt: string;
  /** The written review after the exam — see "exam follow-up" below. Written
   *  only by /api/review. `reviewFor` is the exam date these belong to; when
   *  the exam date changes, they no longer count. */
  reviewFor: string;
  /** ISO time someone marked the review as asked for. */
  reviewAskedAt: string;
  /** ISO time the review was marked received. */
  reviewDoneAt: string;
  /** The review itself, pasted in when it arrives. Optional. */
  review: string;
  /** The exam date this student was last moved to Awaiting results for, so
   *  the move happens once and a manual change back sticks. */
  awaitedFor: string;
};

export type Roster = { students: Student[]; updatedAt: string | null };

export const EMPTY_ROSTER: Roster = { students: [], updatedAt: null };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(v: unknown): string {
  return typeof v === "string" && DATE_RE.test(v) ? v : "";
}

function cleanMoney(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 100_000_000) : 0;
}

function cleanInstallment(raw: unknown, i: number): Installment | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return {
    id: typeof r.id === "string" && r.id ? r.id.slice(0, 40) : `i${i}`,
    amount: cleanMoney(r.amount),
    due: cleanDate(r.due),
    paid: r.paid === true,
    paidOn: cleanDate(r.paidOn),
  };
}

/** Sanitise one row coming off the wire or out of the store. */
export function cleanStudent(raw: unknown, index: number): Student | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id =
    typeof r.id === "string" && r.id ? r.id.slice(0, 40) : `s${index}-${Date.now()}`;
  const status = STATUSES.includes(r.status as Status)
    ? (r.status as Status)
    : "Active";
  const payment = PAYMENTS.includes(r.payment as Payment)
    ? (r.payment as Payment)
    : "Pending";
  const installments = Array.isArray(r.installments)
    ? (r.installments
        .slice(0, 24)
        .map((x, i) => cleanInstallment(x, i))
        .filter(Boolean) as Installment[])
    : [];
  return {
    id,
    name: typeof r.name === "string" ? r.name.slice(0, 120) : "",
    month: MONTHS.includes(r.month as (typeof MONTHS)[number])
      ? (r.month as string)
      : MONTHS[new Date().getMonth()],
    status,
    archivedAt: cleanDate(r.archivedAt),
    passedStep1: r.passedStep1 === true,
    pipelineValue: r.pipelineValue === null || r.pipelineValue === undefined
      ? null
      : cleanMoney(r.pipelineValue),
    // Students on the tracker before phases existed are past their first two
    // weeks, so they start in Maintenance.
    phase: PHASES.includes(r.phase as Phase) ? (r.phase as Phase) : 2,
    phaseSince: cleanDate(r.phaseSince),
    examDate: cleanDate(r.examDate),
    dndFrom: cleanDate(r.dndFrom),
    dndUntil: cleanDate(r.dndUntil),
    tz: cleanTz(r.tz),
    currency: CURRENCIES.includes(r.currency as Currency)
      ? (r.currency as Currency)
      : "USD",
    total: cleanMoney(r.total),
    installments,
    payment,
    remaining: cleanMoney(r.remaining),
    notes: typeof r.notes === "string" ? r.notes.slice(0, 2000) : "",
    progress: cleanProgress(r.progress),
    memo: typeof r.memo === "string" ? r.memo.slice(0, MEMO_MAX) : "",
    memoEditedAt: cleanStamp(r.memoEditedAt),
    memoSeenAt: cleanStamp(r.memoSeenAt),
    reviewFor: cleanDate(r.reviewFor),
    reviewAskedAt: cleanStamp(r.reviewAskedAt),
    reviewDoneAt: cleanStamp(r.reviewDoneAt),
    review: typeof r.review === "string" ? r.review.slice(0, REVIEW_MAX) : "",
    awaitedFor: cleanDate(r.awaitedFor),
  };
}

export function cleanRoster(raw: unknown): Student[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 500)
    .map((s, i) => cleanStudent(s, i))
    .filter(Boolean) as Student[];
}

export function blankStudent(): Student {
  return {
    // Random enough for a roster; the store is last-write-wins either way.
    id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: "",
    month: MONTHS[new Date().getMonth()],
    status: "Active",
    archivedAt: "",
    passedStep1: false,
    pipelineValue: null,
    phase: 1,
    phaseSince: today(),
    examDate: "",
    dndFrom: "",
    dndUntil: "",
    tz: "",
    currency: "USD",
    total: 0,
    installments: [],
    payment: "Pending",
    remaining: 0,
    notes: "",
    progress: { sys: {}, nbme: {} },
    memo: "",
    memoEditedAt: "",
    memoSeenAt: "",
    reviewFor: "",
    reviewAskedAt: "",
    reviewDoneAt: "",
    review: "",
    awaitedFor: "",
  };
}

export function blankInstallment(): Installment {
  return {
    id: `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    amount: 0,
    due: "",
    paid: false,
    paidOn: "",
  };
}

export function money(n: number, currency: Currency = "USD"): string {
  // INR groups in lakhs, which is how the amounts actually arrive from students.
  if (currency === "INR") return `\u20B9${n.toLocaleString("en-IN")}`;
  return `$${n.toLocaleString("en-US")}`;
}

export function today(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** "18 September 2026" — readable, unambiguous about which number is the day. */
export function longDay(iso: string): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/* ------------------------------ derived money ----------------------------- */

export type PaymentSummary = {
  /** The agreed fee. */
  total: number;
  /** Sum of instalments marked paid. */
  paid: number;
  /** What is still owed. */
  remaining: number;
  status: Payment;
  /** Next unpaid instalment with a date, soonest first. */
  nextDue: Installment | null;
  /** Unpaid instalments whose date has passed. */
  overdue: Installment[];
  /** True when nothing has been structured yet and we are reading legacy fields. */
  legacy: boolean;
};

/**
 * Status and balance are DERIVED, never typed by hand. That is the whole point
 * of the rebuild: it was previously possible to mark someone Paid while leaving
 * a balance sitting next to their name, and several rows did exactly that.
 */
export function summarise(s: Student): PaymentSummary {
  const structured = s.total > 0 || s.installments.length > 0;

  if (!structured) {
    return {
      total: 0,
      paid: 0,
      remaining: s.remaining,
      status: s.payment,
      nextDue: null,
      overdue: [],
      legacy: true,
    };
  }

  const paid = s.installments
    .filter((i) => i.paid)
    .reduce((sum, i) => sum + i.amount, 0);

  // The fee is whatever was agreed; if no total was set, the instalments are it.
  const scheduled = s.installments.reduce((sum, i) => sum + i.amount, 0);
  const total = s.total > 0 ? s.total : scheduled;
  const remaining = Math.max(0, total - paid);

  const t = today();
  const unpaid = s.installments.filter((i) => !i.paid);
  const overdue = unpaid.filter((i) => i.due && i.due < t);
  const nextDue =
    unpaid
      .filter((i) => i.due)
      .sort((a, b) => a.due.localeCompare(b.due))[0] ?? null;

  let status: Payment;
  if (remaining <= 0 && total > 0) status = "Paid";
  else if (overdue.length) status = "Overdue";
  else if (paid > 0) status = "Partial";
  else status = "Pending";

  return { total, paid, remaining, status, nextDue, overdue, legacy: false };
}

/** One instalment falling due on a given day, with enough context to show it. */
export type DueItem = {
  student: Student;
  installment: Installment;
  /** 1-based position in the student's schedule, by due date; `of` counts
   *  every instalment, dated or not. */
  number: number;
  of: number;
};

/**
 * Every instalment scheduled for `day` (YYYY-MM-DD), read straight off the
 * instalment dates. Unpaid first, then the ones already in; A-Z within each.
 */
export function dueOn(students: Student[], day: string): DueItem[] {
  const out: DueItem[] = [];
  for (const student of students) {
    const dated = student.installments
      .filter((i) => i.due)
      .sort((a, b) => a.due.localeCompare(b.due));
    dated.forEach((installment, idx) => {
      if (installment.due === day) {
        // Undated instalments still count toward "of", so 1 of 2 stays honest.
        out.push({
          student,
          installment,
          number: idx + 1,
          of: student.installments.length,
        });
      }
    });
  }
  return out.sort((a, b) => {
    if (a.installment.paid !== b.installment.paid) return a.installment.paid ? 1 : -1;
    return a.student.name.localeCompare(b.student.name);
  });
}

export type Totals = {
  students: number;
  active: number;
  owedBy: number;
  paid: number;
  /** Outstanding is kept per currency — summing dollars and rupees would be a lie. */
  outstanding: Record<Currency, number>;
  passed: number;
  pipeline: Record<Currency, number>;
  pipelineUnknown: number;
};

export function totals(students: Student[]): Totals {
  const outstanding: Record<Currency, number> = { USD: 0, INR: 0 };
  const pipeline: Record<Currency, number> = { USD: 0, INR: 0 };
  let owedBy = 0;
  let paidUp = 0;
  let pipelineUnknown = 0;

  for (const s of students) {
    const sum = summarise(s);
    outstanding[s.currency] += sum.remaining;
    if (sum.status === "Paid") paidUp += 1;
    else owedBy += 1;
    if (s.pipelineValue !== null && ["Trial", "Pending", "Paused", "Trial ended"].includes(s.status)) {
      pipeline[s.currency] += s.pipelineValue;
    } else if (s.status === "Trial" && !s.archivedAt) {
      pipelineUnknown += 1;
    }
  }

  return {
    students: students.length,
    active: students.filter((s) => s.status === "Active").length,
    owedBy,
    paid: paidUp,
    outstanding,
    passed: new Set(
      students
        .filter((s) => s.passedStep1)
        .map((s) => s.name.trim().replace(/\s*\(step 2\)$/i, "").toLowerCase())
    ).size,
    pipeline,
    pipelineUnknown,
  };
}

/** One month's cohort: who actually enrolled, what they have paid, what they still owe.
 *  "Onboarded" = joined that month, not Trial/Left, and either Active or has a fee set.
 *  Money is per currency. */
export type MonthCash = {
  onboarded: number;
  collected: Record<Currency, number>;
  due: Record<Currency, number>;
};

export function monthCash(students: Student[], month: string): MonthCash {
  const collected: Record<Currency, number> = { USD: 0, INR: 0 };
  const due: Record<Currency, number> = { USD: 0, INR: 0 };
  let onboarded = 0;
  for (const s of students) {
    if (s.month !== month || s.status === "Trial" || s.status === "Left") continue;
    // A paused trial with no fee never enrolled; an Active student without a fee yet still did.
    if (s.status !== "Active" && s.total <= 0 && s.installments.length === 0) continue;
    onboarded += 1;
    const sum = summarise(s);
    collected[s.currency] += sum.paid;
    due[s.currency] += sum.remaining;
  }
  return { onboarded, collected, due };
}

/** "$4,000 · ₹1,50,000" for a per-currency amount; "$0" when empty. */
export function cashLabel(by: Record<Currency, number>): string {
  const parts = CURRENCIES.filter((c) => by[c] > 0).map((c) => money(by[c], c));
  return parts.length ? parts.join(" · ") : "$0";
}

/** "$7,265 · ₹2,07,000" — only the currencies actually in play. */
export function outstandingLabel(t: Totals): string {
  const parts = CURRENCIES.filter((c) => t.outstanding[c] > 0).map((c) =>
    money(t.outstanding[c], c)
  );
  return parts.length ? parts.join(" · ") : "$0";
}
