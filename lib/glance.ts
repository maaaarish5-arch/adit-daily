// "What's next with this student", worked out from data the site already has
// (the roster, the trackers) plus the hourly pulse (next call, last message).
// Nothing here is stored: the Students tab computes it on every render.

import { keyOf, parseKey } from "./date";
import type { PulseEntry } from "./pulse";
import { onCheckin, type Student } from "./roster";
import type { TrackerSummary } from "./trackers";

export type Glance = {
  /** The student's newest live tracker (latest end date). */
  tracker: TrackerSummary | null;
  /** Days from today to the tracker's last day: 0 = ends today, negative = ended. */
  trackerLeft: number | null;
  /** Trial only: day N of the trial, counted from phaseSince (day 1 = start). */
  trialDay: number | null;
  /** Trial only: days past the tracker's end. Null while still inside it. */
  trialOver: number | null;
  /** The "Follow-up: …" line from the notes, if there is one. */
  followUp: string;
  /** Next call, if the monitor found one on the calendar. */
  meetingAt: Date | null;
  meetingTitle: string;
  /** Last WhatsApp from the student / from us. */
  lastIn: Date | null;
  lastOut: Date | null;
  /** DND end date when a do-not-disturb stretch covers today. */
  pausedUntil: string;
  /** Lower = needs Dr. Marish sooner. Drives the "Needs me soonest" sort. */
  urgency: number;
};

const DAY = 86_400_000;

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((parseKey(toKey).getTime() - parseKey(fromKey).getTime()) / DAY);
}

function when(iso: string): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The newest live tracker per student id. */
export function latestTrackers(trackers: TrackerSummary[]): Map<string, TrackerSummary> {
  const out = new Map<string, TrackerSummary>();
  for (const t of trackers) {
    if (t.archived || !t.studentId) continue;
    const have = out.get(t.studentId);
    if (!have || (t.end || "") > (have.end || "")) out.set(t.studentId, t);
  }
  return out;
}

export function glanceOf(
  s: Student,
  tracker: TrackerSummary | null,
  pulse: PulseEntry | undefined,
  now: Date = new Date()
): Glance {
  const today = keyOf(now);
  const trackerLeft = tracker?.end ? daysBetween(today, tracker.end) : null;
  const trial = s.status === "Trial";
  const trialDay = trial && s.phaseSince ? daysBetween(s.phaseSince, today) + 1 : null;
  const trialOver = trial && trackerLeft !== null && trackerLeft < 0 ? -trackerLeft : null;
  const fu = /Follow-?up:\s*([^.|\n]+)/i.exec(s.notes || "");
  const meetingAt = when(pulse?.nextMeetingAt ?? "");
  // A meeting already over is not "next".
  const nextMeeting = meetingAt && meetingAt.getTime() > now.getTime() - 60 * 60_000 ? meetingAt : null;
  const pausedUntil =
    s.dndUntil && s.dndUntil >= today && (!s.dndFrom || s.dndFrom <= today) ? s.dndUntil : "";

  // Ranking, lowest first:
  //   trials past their end (the longer, the higher) →
  //   a call within 48 h (soonest first) →
  //   a trial with no tracker →
  //   a live tracker ending within 2 days or already ended →
  //   other trials, by days left →
  //   everyone else with a call booked, by how far off →
  //   the rest. Paused and off-check-in students sink.
  const hoursToCall = nextMeeting ? (nextMeeting.getTime() - now.getTime()) / 3_600_000 : null;
  let urgency = 10_000;
  if (trialOver !== null) urgency = -100 - trialOver;
  else if (hoursToCall !== null && hoursToCall <= 48) urgency = Math.max(0, hoursToCall);
  else if (trial && !tracker) urgency = 60;
  else if (onCheckin(s) && trackerLeft !== null && trackerLeft <= 2) urgency = 100 + trackerLeft;
  else if (trial && trackerLeft !== null) urgency = 200 + trackerLeft;
  else if (hoursToCall !== null) urgency = 500 + hoursToCall / 24;
  if (pausedUntil || !onCheckin(s)) urgency += 20_000;

  return {
    tracker,
    trackerLeft,
    trialDay,
    trialOver,
    followUp: fu && !/^(none|not set|tbd|-)/i.test(fu[1].trim()) ? fu[1].trim().slice(0, 60) : "",
    meetingAt: nextMeeting,
    meetingTitle: nextMeeting ? pulse?.nextMeetingTitle ?? "" : "",
    lastIn: when(pulse?.lastStudentMsgAt ?? ""),
    lastOut: when(pulse?.lastOurMsgAt ?? ""),
    pausedUntil,
    urgency,
  };
}

/* ------------------------------ read-outs ------------------------------ */

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today 4:30 PM", "Tomorrow 10 AM", "Thu 10 Dec, 9 PM". Device time zone. */
export function meetingLabel(d: Date, now: Date = new Date()): string {
  const h = d.getHours();
  const m = d.getMinutes();
  const time = `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
  const diff = daysBetween(keyOf(now), keyOf(d));
  if (diff === 0) return `Today ${time}`;
  if (diff === 1) return `Tomorrow ${time}`;
  return `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}, ${time}`;
}

/** "12 Dec" from YYYY-MM-DD. */
export function shortDay(key: string): string {
  const d = parseKey(key);
  return `${d.getDate()} ${MO[d.getMonth()]}`;
}

/** "3h ago", "2d ago", "just now". */
export function ago(d: Date, now: Date = new Date()): string {
  const mins = Math.max(0, Math.round((now.getTime() - d.getTime()) / 60_000));
  if (mins < 60) return mins < 5 ? "just now" : `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

/** "ends today", "ends in 3d", "ended 2d ago". */
export function trackerEndLabel(left: number): string {
  if (left === 0) return "ends today";
  if (left > 0) return `ends in ${left}d`;
  return `ended ${-left}d ago`;
}
