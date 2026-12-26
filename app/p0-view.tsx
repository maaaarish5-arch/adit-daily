"use client";

// The P0 tab: students who have just converted from a trial, until P0 ends. Two
// boxes a day each — Adit in the morning, Shreeman by the evening — and what came
// out of it. Who is here is set by the P0 button on Check-in or Students.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { P0_END, daysBetween, longDay, onDnd, today, type Student } from "@/lib/roster";
import { P0_ROUNDS, p0Count, p0EntryFor, p0Students, type P0Entries, type P0Entry } from "@/lib/p0";
import { longDate, shiftDays, todayKey } from "@/lib/date";
import { messageOrder } from "@/lib/timezones";
import HomeTime from "./home-time";
import { useCopyName } from "./copy-name";
import type { TrackerSummary } from "@/lib/trackers";

type SyncState = "idle" | "saving" | "saved" | "error";

const PASSCODE_KEY = "adit-daily:passcode";

export default function P0View() {
  const [date, setDate] = useState<string | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [entries, setEntries] = useState<P0Entries>({});
  const [loading, setLoading] = useState(true);
  const [sync, setSync] = useState<SyncState>("idle");
  const [storeError, setStoreError] = useState<string | null>(null);
  /** Each student's newest live tracker, for the ring beside the name. */
  const [trackers, setTrackers] = useState<Record<string, TrackerSummary>>({});
  const { copiedName, copyName } = useCopyName();

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);
  /** Rows changed here and not yet saved. */
  const changed = useRef(new Map<string, P0Entry>());
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => setDate(todayKey()), []);

  /* -------------------------------- loading -------------------------------- */

  const loadRoster = useCallback(() => {
    fetch("/api/roster", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setStudents(d.students ?? []))
      .catch(() => undefined);
    fetch("/api/trackers", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!Array.isArray(d.trackers)) return;
        const latest: Record<string, TrackerSummary> = {};
        for (const t of d.trackers as TrackerSummary[]) {
          if (!t.archived && !latest[t.studentId]) latest[t.studentId] = t;
        }
        setTrackers(latest);
      })
      .catch(() => undefined);
  }, []);

  const loadDay = useCallback((d: string, initial = false) => {
    fetch(`/api/p0-checkin?date=${d}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((doc) => {
        setStoreError(doc.error ?? null);
        // Never clobber something being typed right now.
        if (!pending.current) setEntries(doc.entries ?? {});
        if (initial) setLoading(false);
      })
      .catch(() => {
        if (initial) setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadRoster();
  }, [loadRoster]);

  useEffect(() => {
    if (!date) return;
    setLoading(true);
    pending.current = false;
    changed.current.clear();
    setEntries({});
    loadDay(date, true);
  }, [date, loadDay]);

  // Two-way: pick up the other person's ticks without a reload.
  useEffect(() => {
    if (!date) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (pending.current) return;
      const active = document.activeElement;
      if (active && rootRef.current?.contains(active)) return;
      loadDay(date);
      loadRoster();
    };
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), 60_000); // 26 Dec: 15 s → 60 s, only while visible (Redis bandwidth)
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [date, loadDay, loadRoster]);

  /* -------------------------------- saving --------------------------------- */

  // Both of us tick here, so a save lays only the rows changed on this screen
  // over a fresh copy of the day: one person's save never wipes the other's tick.
  const save = useCallback(async (d: string) => {
    const sending = new Map(changed.current);
    setSync("saving");
    try {
      const doc = await fetch(`/api/p0-checkin?date=${d}`, { cache: "no-store" }).then((r) => r.json());
      if (doc.error || !doc.entries) throw new Error("day unavailable");
      const next: P0Entries = { ...doc.entries, ...Object.fromEntries(sending) };
      const r = await fetch("/api/p0-checkin", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-passcode": localStorage.getItem(PASSCODE_KEY) ?? "",
        },
        body: JSON.stringify({ date: d, entries: next }),
      });
      if (!r.ok) throw new Error("save failed");
      // Anything changed again while this was on its way waits for the next save.
      for (const [id, e] of sending) if (changed.current.get(id) === e) changed.current.delete(id);
      pending.current = changed.current.size > 0;
      if (!pending.current) setEntries(next);
      setSync("saved");
    } catch {
      setSync("error");
    }
  }, []);

  const patch = useCallback(
    (id: string, next: Partial<P0Entry>) => {
      if (!date) return;
      setEntries((prev) => {
        const entry = { ...p0EntryFor(prev, id), ...next };
        changed.current.set(id, entry);
        pending.current = true;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => save(date), 500);
        return { ...prev, [id]: entry };
      });
    },
    [date, save]
  );

  /* -------------------------------- derived -------------------------------- */

  // Whoever is 6 AM at home comes first, the same order Check-in uses.
  const rows = useMemo(() => {
    if (!date) return [];
    const at = new Date();
    return p0Students(students, entries, date).sort(
      (a, b) => messageOrder(a.tz, at) - messageOrder(b.tz, at)
    );
  }, [students, entries, date]);

  if (!date) return <p className="skeleton">Reading the clock…</p>;

  const { owed, done, each } = p0Count(students, entries, date);
  const ticks = each.reduce((a, b) => a + b, 0);
  const pct = owed.length ? Math.round((ticks / (owed.length * 2)) * 100) : 0;
  const isToday = date === todayKey();
  const left = daysBetween(today(), P0_END);

  const toggle = (s: Student, i: number) => {
    const r = [...p0EntryFor(entries, s.id).r] as P0Entry["r"];
    r[i] = !r[i];
    patch(s.id, { r });
  };

  return (
    <div className="checkin p0-section" ref={rootRef}>
      <div className="roster-head">
        <div>
          <h2>P0 · Newly joined</h2>
          <p className="hint">
            Two check-ins a day for everyone just converted: Adit in the morning, Shreeman by the
            evening.{" "}
            {left >= 0
              ? `P0 runs until ${longDay(P0_END)} (${left === 0 ? "last day" : `${left} days left`}), then everyone here moves to P1.`
              : `P0 ended on ${longDay(P0_END)}.`}
          </p>
        </div>
        <span className="roster-sync">
          <span className="sync-dot" data-state={sync} />
          {sync === "saving"
            ? "Saving"
            : sync === "error"
              ? "Not saved"
              : sync === "saved"
                ? "Saved"
                : "Synced"}
        </span>
      </div>

      {storeError && (
        <div className="lock">
          <span>Storage not connected — P0 check-ins will not save</span>
        </div>
      )}

      <div className="checkin-bar">
        <button className="btn ghost" onClick={() => setDate(shiftDays(date, -1))}>
          ← Prev
        </button>
        <input
          type="date"
          defaultValue={date}
          key={date}
          onChange={(e) => e.target.value && setDate(e.target.value)}
          aria-label="P0 check-in date"
        />
        <button className="btn ghost" onClick={() => setDate(shiftDays(date, 1))}>
          Next →
        </button>
        {!isToday && (
          <button className="btn ghost" onClick={() => setDate(todayKey())}>
            Today
          </button>
        )}
        <span className="checkin-date">{longDate(date)}</span>
      </div>

      <div className="pulse">
        <div className="pulse-strip">
          {owed.flatMap((s) =>
            p0EntryFor(entries, s.id).r.map((on, i) => (
              <i key={`${s.id}-${i}`} className="tick" data-on={on ? "1" : "0"} title={`${s.name} · ${P0_ROUNDS[i].who}`} />
            ))
          )}
        </div>
        <div className="pulse-read">
          <span>
            <b>{done}</b> of {owed.length} done (both) ·{" "}
            {P0_ROUNDS.map((round, i) => `${round.who} ${each[i]}/${owed.length}`).join(" · ")}
          </span>
          <span>{pct}%</span>
        </div>
      </div>

      {loading ? (
        <p className="skeleton">Loading {longDate(date)}…</p>
      ) : rows.length === 0 ? (
        <p className="empty">
          Nobody is in P0 on this day. Double-click <b>P0</b> on a student in Check-in (search
          their name), or click it on the <b>Students</b> tab.
        </p>
      ) : (
        rows.map((s) => {
          const e = p0EntryFor(entries, s.id);
          const dnd = onDnd(s, date);
          const t = trackers[s.id];
          const tPct = t && t.total ? Math.round((t.done / t.total) * 100) : 0;
          return (
            <div key={s.id} className="trial-row" data-on={String(e.r.every(Boolean))} data-dnd={String(dnd)}>
              <div className="who">
                <div className="nm">
                  <button
                    type="button"
                    className="nm-copy"
                    onClick={() => copyName(s.id, s.name)}
                    title="Click to copy the first name"
                  >
                    {s.name}
                  </button>
                  {copiedName === s.id && <span className="nm-copied">Copied</span>}
                  {t && (
                    <a
                      className="trk-dot"
                      href={`/t/${t.token}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{ ["--p" as string]: `${tPct}%` }}
                      title={`${t.title} · ${t.done} of ${t.total} tasks done · opens their tracker`}
                      aria-label={`Open ${s.name}'s tracker, ${t.done} of ${t.total} tasks done`}
                    >
                      <i />
                    </a>
                  )}
                  <HomeTime tz={s.tz} />
                </div>
                {dnd && (
                  <div className="dnd" data-on="true">
                    <span className="dnd-tag">DND</span>
                    <span>Don&rsquo;t message · back {longDay(s.dndUntil)}</span>
                  </div>
                )}
              </div>

              <div className="rounds">
                {P0_ROUNDS.map((round, i) => (
                  <button
                    key={round.id}
                    className="round"
                    data-on={String(e.r[i])}
                    aria-pressed={e.r[i]}
                    aria-label={`${s.name} checked by ${round.who}, ${round.when.toLowerCase()}`}
                    title={`${round.who} · ${round.when.toLowerCase()}`}
                    onClick={() => toggle(s, i)}
                  >
                    <span className="box" data-on={String(e.r[i])}>
                      <svg viewBox="0 0 24 24">
                        <polyline points="4,12 10,18 20,6" />
                      </svg>
                    </span>
                    <small>{round.who}</small>
                  </button>
                ))}
              </div>

              <div className="note-col">
                <input
                  className="note"
                  value={e.n}
                  onChange={(ev) => patch(s.id, { n: ev.target.value })}
                  placeholder="What came out of the update…"
                  aria-label={`Note for ${s.name}`}
                />
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
