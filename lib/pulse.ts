// What Claude's hourly monitor knows that the site cannot: each student's next
// call on Dr. Marish's Google Calendar, and when they (and we) last messaged on
// WhatsApp. Written only by POST /api/pulse from the Mac; the Students tab reads
// it. Kept apart from the roster so a roster save can never wipe it, and it can
// never wipe a roster edit.

export type PulseEntry = {
  /** ISO time of the next calendar event with this student. Empty when none. */
  nextMeetingAt: string;
  /** That event's title, as on the calendar. */
  nextMeetingTitle: string;
  /** ISO time of the student's last WhatsApp message to us. */
  lastStudentMsgAt: string;
  /** ISO time of our last WhatsApp message to them. */
  lastOurMsgAt: string;
};

export type PulseDoc = {
  /** ISO time the monitor last wrote. */
  updatedAt: string | null;
  /** By student id. */
  students: Record<string, PulseEntry>;
};

export const EMPTY_PULSE: PulseDoc = { updatedAt: null, students: {} };

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function iso(v: unknown): string {
  if (typeof v !== "string" || !ISO_RE.test(v)) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

export function cleanPulseEntry(raw: unknown): PulseEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const e: PulseEntry = {
    nextMeetingAt: iso(r.nextMeetingAt),
    nextMeetingTitle:
      typeof r.nextMeetingTitle === "string" ? r.nextMeetingTitle.slice(0, 140) : "",
    lastStudentMsgAt: iso(r.lastStudentMsgAt),
    lastOurMsgAt: iso(r.lastOurMsgAt),
  };
  if (!e.nextMeetingAt) e.nextMeetingTitle = "";
  return e;
}

export function cleanPulse(raw: unknown): PulseDoc {
  if (!raw || typeof raw !== "object") return EMPTY_PULSE;
  const r = raw as Record<string, unknown>;
  const students: Record<string, PulseEntry> = {};
  if (r.students && typeof r.students === "object") {
    for (const [id, v] of Object.entries(r.students as Record<string, unknown>).slice(0, 500)) {
      const e = cleanPulseEntry(v);
      if (e && id.length <= 40) students[id] = e;
    }
  }
  const updatedAt = iso(r.updatedAt) || null;
  return { updatedAt, students };
}
