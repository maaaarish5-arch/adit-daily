// P0 check-ins — the newly joined. A student just converted from a trial is
// checked twice a day until P0 ends: by Adit in the morning and by Shreeman by
// the evening. One entry per student per day: a tick each and a note. A student
// counts as done for the day only with both ticks.
//
// Stored apart from Check-in (`adit:p0checkin:<date>`); P0 students are not on
// the Check-in list while they are here.

import { inP0, onCheckin, onDnd, type Student } from "./roster";

export const P0_ROUNDS = [
  { id: "adit", who: "Adit", when: "Morning" },
  { id: "shreeman", who: "Shreeman", when: "Evening" },
] as const;

export type P0Entry = {
  /** One tick per person, in P0_ROUNDS order. */
  r: [boolean, boolean];
  /** What came out of the update. */
  n: string;
};

export type P0Entries = Record<string, P0Entry>;

export type P0Doc = { entries: P0Entries; updatedAt: string | null };

export const EMPTY_P0: P0Doc = { entries: {}, updatedAt: null };

export function p0EntryFor(entries: P0Entries, id: string): P0Entry {
  return entries[id] ?? { r: [false, false], n: "" };
}

export function cleanP0Entries(raw: unknown): P0Entries {
  if (!raw || typeof raw !== "object") return {};
  const out: P0Entries = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (id.length > 40) continue;
    if (!value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    const r: [boolean, boolean] = Array.isArray(v.r)
      ? [v.r[0] === true, v.r[1] === true]
      : [false, false];
    const n = typeof v.n === "string" ? v.n.slice(0, 2000) : "";
    // A row with no tick and no note carries no information.
    if (!r.some(Boolean) && !n) continue;
    out[id] = { r, n };
    if (Object.keys(out).length >= 1000) break;
  }
  return out;
}

export function parseP0Doc(raw: unknown): P0Doc {
  if (!raw) return EMPTY_P0;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return {
      entries: cleanP0Entries(parsed?.entries),
      updatedAt: parsed?.updatedAt ?? null,
    };
  } catch {
    return EMPTY_P0;
  }
}

/** Who the tab lists for a day: in P0 then, plus anyone already ticked or noted
 *  that day, so a past day still reads after they have moved on. */
export function p0Students(students: Student[], entries: P0Entries, day: string): Student[] {
  return students.filter((s) => (onCheckin(s) && inP0(s, day)) || Boolean(entries[s.id]));
}

/** Done = both ticks. Students on DND that day are not owed a check. */
export function p0Count(students: Student[], entries: P0Entries, day: string) {
  const owed = p0Students(students, entries, day).filter((s) => !onDnd(s, day));
  const ticks = owed.map((s) => p0EntryFor(entries, s.id).r);
  return {
    owed,
    done: ticks.filter((r) => r.every(Boolean)).length,
    /** Ticks so far for each person, in P0_ROUNDS order. */
    each: P0_ROUNDS.map((_, i) => ticks.filter((r) => r[i]).length),
  };
}
