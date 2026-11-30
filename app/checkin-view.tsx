"use client";


import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DND_CHOICES,
  DND_MAX_DAYS,
  MONTHS,
  PHASE_LABELS,
  PHASE_PRIORITY,
  PHASE_TAGS,
  currentPhase,
  examDaysLeft,
  longDay,
  nextCheckin,
  onCheckin,
  phase1DaysLeft,
  phase4In,
  phaseChoices,
  phaseName,
  reviewMissed,
  reviewsDue,
  today,
  type Phase,
  type Student,
} from "@/lib/roster";
import {
  BANDS,
  DND_BAND,
  activeRows,
  buildRows,
  entryFor,
  owedRows,
  rankOf,
  takenCount,
  type Entries,
  type Row,
} from "@/lib/checkin";
import { longDate, shiftDays, todayKey } from "@/lib/date";
import HomeTime, { useNow } from "./home-time";
import { lateNight } from "@/lib/timezones";
import ProgressPills from "./progress-pills";
import { nbmesFor, pillsFor } from "@/lib/progress";
import MemoBox from "./memo-box";
import ReviewDue, { ReviewMissed, type ReviewChange } from "./review-due";
import { MEMO_STALE_DAYS, memoStale } from "@/lib/memo";
import type { TrackerSummary } from "@/lib/trackers";

type SyncState = "idle" | "saving" | "saved" | "error";

const PASSCODE_KEY = "adit-daily:passcode";

export default function CheckinView() {
  const [date, setDate] = useState<string | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [entries, setEntries] = useState<Entries>({});
  const [loading, setLoading] = useState(true);
  const [sync, setSync] = useState<SyncState>("idle");
  const [storeError, setStoreError] = useState<string | null>(null);

  const [month, setMonth] = useState("all");
  const [phase, setPhase] = useState("all");
  const [openOnly, setOpenOnly] = useState(false);
  const [query, setQuery] = useState("");
  // Phase bands folded shut, by band rank. Remembered on this device; the
  // Do not disturb band is left out on purpose — it starts shut every time.
  const FOLD_KEY = "adit:checkin-folded";
  const [folded, setFolded] = useState<number[]>([]);
  const [dndBandOpen, setDndBandOpen] = useState(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(FOLD_KEY) ?? "[]");
      if (Array.isArray(saved)) setFolded(saved.filter((x) => typeof x === "number"));
    } catch {
      // Storage blocked or corrupt: every phase starts open.
    }
  }, []);
  const toggleFold = (rank: number) => {
    if (rank === DND_BAND) return setDndBandOpen((o) => !o);
    const next = folded.includes(rank) ? folded.filter((x) => x !== rank) : [...folded, rank];
    setFolded(next);
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(next));
    } catch {
      // Could not save; the fold still works for this visit.
    }
  };
  const [copied, setCopied] = useState(false);
  /** The student whose name was just copied (clicking a name copies it). */
  const [copiedName, setCopiedName] = useState<string | null>(null);
  const copyName = async (id: string, name: string) => {
    // First name only: no "Dr.", no surname.
    const text = name
      .replace(/^\s*dr(\.\s*|\s+)/i, "")
      .trim()
      .split(/\s+/)[0]
      .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedName(id);
      setTimeout(() => setCopiedName((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      setCopiedName(null);
    }
  };
  /** The student whose DND length picker is open, if any. */
  const [dndOpen, setDndOpen] = useState<string | null>(null);
  /** What is typed in the picker's custom "__ days" box. */
  const [dndDays, setDndDays] = useState("");
  /** The student whose Notes box is open, if any, and one folding away. */
  const [memoOpen, setMemoOpen] = useState<string | null>(null);
  const [memoClosing, setMemoClosing] = useState<string | null>(null);
  /** Each student's newest live tracker, for the Tracker button. */
  const [trackers, setTrackers] = useState<Record<string, TrackerSummary>>({});

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => setDate(todayKey()), []);

  /* -------------------------------- loading -------------------------------- */

  const loadRoster = useCallback(() => {
    fetch("/api/roster", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setStudents(d.students ?? []))
      .catch(() => undefined);
    // Newest first from the route, so the first live one per student wins.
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
    fetch(`/api/checkin?date=${d}`, { cache: "no-store" })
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
    const id = setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [date, loadDay, loadRoster]);

  /* -------------------------------- saving --------------------------------- */

  const save = useCallback((d: string, next: Entries) => {
    setSync("saving");
    fetch("/api/checkin", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-passcode": localStorage.getItem(PASSCODE_KEY) ?? "",
      },
      body: JSON.stringify({ date: d, entries: next }),
    })
      .then((r) => {
        if (!r.ok) throw new Error("save failed");
        pending.current = false;
        setSync("saved");
      })
      .catch(() => setSync("error"));
  }, []);

  const patch = useCallback(
    (id: string, next: Partial<{ c: boolean; n: string }>) => {
      if (!date) return;
      setEntries((prev) => {
        const current = prev[id] ?? { c: false, n: "" };
        const merged = { ...prev, [id]: { ...current, ...next } };
        pending.current = true;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => save(date, merged), 500);
        return merged;
      });
    },
    [date, save]
  );

  // Phase and DND live on the roster, not the day. Re-read the roster first
  // and change only this one student, so a stale copy here never overwrites an
  // edit made on the Students tab in the meantime.
  const patchStudent = useCallback(async (id: string, change: Partial<Student>) => {
    const patchOne = (list: Student[]) =>
      list.map((s) => (s.id === id ? { ...s, ...change } : s));
    setStudents(patchOne);
    setSync("saving");
    try {
      const fresh = await fetch("/api/roster", { cache: "no-store" }).then((r) => r.json());
      if (!Array.isArray(fresh.students)) throw new Error("roster unavailable");
      const next = patchOne(fresh.students);
      const r = await fetch("/api/roster", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-passcode": localStorage.getItem(PASSCODE_KEY) ?? "",
        },
        body: JSON.stringify({ students: next }),
      });
      if (!r.ok) throw new Error("save failed");
      setStudents(next);
      setSync("saved");
    } catch {
      setSync("error");
      loadRoster();
    }
  }, [loadRoster]);

  // Progress has its own route that changes one pill on the server, so this
  // never sends the whole roster and can never overwrite anyone else's edit.
  const saveProgress = useCallback(
    async (id: string, kind: "sys" | "nbme", key: string, pct: number | null) => {
      setSync("saving");
      try {
        const r = await fetch("/api/progress", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-passcode": localStorage.getItem(PASSCODE_KEY) ?? "",
          },
          body: JSON.stringify({ id, kind, key, pct }),
        });
        const d = await r.json();
        if (!r.ok || !d.progress) throw new Error(d.error ?? "save failed");
        setStudents((list) => list.map((s) => (s.id === id ? { ...s, progress: d.progress } : s)));
        setSync("saved");
        return true;
      } catch {
        setSync("error");
        return false;
      }
    },
    []
  );

  // The written review has its own route too, for the same reason.
  const saveReview = useCallback(async (id: string, change: ReviewChange) => {
    setSync("saving");
    try {
      const r = await fetch("/api/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-passcode": localStorage.getItem(PASSCODE_KEY) ?? "",
        },
        body: JSON.stringify({ id, ...change }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error ?? "save failed");
      setStudents((list) => list.map((s) => (s.id === id ? { ...s, ...d } : s)));
      setSync("saved");
      return true;
    } catch {
      setSync("error");
      return false;
    }
  }, []);

  // Notes have their own route that changes one student's notes on the server,
  // like progress, so the whole roster is never sent.
  const postMemo = useCallback(async (id: string, body: { text?: string; seen?: true }) => {
    const r = await fetch("/api/memo", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-passcode": localStorage.getItem(PASSCODE_KEY) ?? "",
      },
      body: JSON.stringify({ id, ...body }),
    });
    const d = await r.json();
    if (!r.ok || typeof d.memo !== "string") throw new Error(d.error ?? "save failed");
    setStudents((list) =>
      list.map((s) =>
        s.id === id
          ? { ...s, memo: d.memo, memoEditedAt: d.memoEditedAt, memoSeenAt: d.memoSeenAt }
          : s
      )
    );
  }, []);

  const saveMemo = useCallback(
    async (id: string, text: string) => {
      setSync("saving");
      try {
        await postMemo(id, { text });
        setSync("saved");
        return true;
      } catch {
        setSync("error");
        return false;
      }
    },
    [postMemo]
  );

  // Folds away over 200ms; the box saves anything unsaved as it goes.
  const closeMemo = () => {
    const open = memoOpen;
    if (!open) return;
    setMemoOpen(null);
    setMemoClosing(open);
    setTimeout(() => setMemoClosing((c) => (c === open ? null : c)), 200);
  };

  // Opening the box clears the red dot — for everyone, since notes are shared.
  const toggleMemo = (id: string) => {
    if (memoOpen === id) return closeMemo();
    setMemoClosing(null);
    setMemoOpen(id);
    const seen = new Date().toISOString();
    setStudents((list) => list.map((s) => (s.id === id ? { ...s, memoSeenAt: seen } : s)));
    postMemo(id, { seen: true }).catch(() => undefined);
  };

  // Setting Phase 1 restarts its two-week clock from today.
  const changePhase = (id: string, p: Phase) =>
    patchStudent(id, { phase: p, phaseSince: today() });

  // DND starts on the day being viewed and ends by itself after `days` days.
  const startDnd = (id: string, days: number) => {
    if (!date) return;
    setDndOpen(null);
    setDndDays("");
    patchStudent(id, { dndFrom: date, dndUntil: shiftDays(date, days) });
  };

  // Ending early keeps the days already spent on DND, so past check-ins still
  // read right; ending on the first day removes it altogether.
  const endDnd = (s: Student) => {
    if (!date) return;
    patchStudent(
      s.id,
      date <= s.dndFrom ? { dndFrom: "", dndUntil: "" } : { dndUntil: date }
    );
  };

  /* -------------------------------- derived -------------------------------- */

  // Re-sorted as each minute turns, so whoever has just reached 6 AM moves to
  // the top of their band and whoever has reached 11 PM drops to the bottom.
  const now = useNow();
  const allRows = useMemo(
    () => buildRows(students, entries, date ?? "", now ?? undefined),
    [students, entries, date, now]
  );
  // The day is about Active students only. Awaiting results, Completed, Paused,
  // MIA, Left and removed students stay out of the list, the bar and the copy —
  // until their name is searched, so a status can still be looked up. Students
  // on DND stay in the list, in their own band, but out of the bar and the count.
  const listed = useMemo(() => activeRows(allRows), [allRows]);
  const rows = useMemo(() => owedRows(allRows), [allRows]);
  // Named under the list so nobody wonders where the newly joined went.
  const inP0Rows = useMemo(() => allRows.filter((r) => r.p0), [allRows]);
  // Match students on their off day, grouped by the day they are next due —
  // named once under the list so nobody wonders where they went.
  const resting = useMemo(() => {
    const byDay = new Map<string, string[]>();
    for (const r of allRows) {
      if (!r.rest || !date) continue;
      const next = nextCheckin(r, date);
      byDay.set(next, [...(byDay.get(next) ?? []), r.name || "(unnamed)"]);
    }
    return [...byDay].sort(([a], [b]) => a.localeCompare(b));
  }, [allRows, date]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (q ? allRows : listed).filter((r) => {
      if (month !== "all" && r.month !== month) return false;
      if (phase !== "all" && (!onCheckin(r) || String(currentPhase(r)) !== phase))
        return false;
      if (openOnly && entryFor(entries, r.id).c) return false;
      if (q && !`${r.name} ${entryFor(entries, r.id).n}`.toLowerCase().includes(q))
        return false;
      return true;
    });
  }, [allRows, listed, entries, month, phase, openOnly, query]);

  const taken = takenCount(rows, entries);
  const total = rows.length;
  const pct = total ? Math.round((taken / total) * 100) : 0;

  const copyDay = async () => {
    if (!date) return;
    const done = rows.filter((r) => entryFor(entries, r.id).c);
    const missed = rows.filter((r) => !entryFor(entries, r.id).c);
    const quiet = listed.filter((r) => r.dnd);
    const text = [
      `Daily check-in — ${longDate(date)}`,
      `Updates taken: ${taken}/${total} (${pct}%)`,
      "",
      "Taken:",
      ...(done.length
        ? done.map((r) => {
            const n = entryFor(entries, r.id).n.trim();
            return `  · ${r.name} (${PHASE_TAGS[currentPhase(r)]})${n ? ` — ${n}` : ""}`;
          })
        : ["  —"]),
      "",
      "Not yet reached:",
      ...(missed.length ? missed.map((r) => `  · ${r.name} (${PHASE_TAGS[currentPhase(r)]})`) : ["  — nobody"]),
      ...(quiet.length
        ? [
            "",
            "On DND (no update owed):",
            ...quiet.map((r) => `  · ${r.name} — back ${longDay(r.dndUntil)}`),
          ]
        : []),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  if (!date) return <p className="skeleton">Reading the clock…</p>;

  const isToday = date === todayKey();
  // Written reviews are always as of today, whichever day is on screen.
  const reviews = reviewsDue(students, todayKey());
  const reviewsMissed = reviews.filter((s) => reviewMissed(s, todayKey()));
  let lastRank = -1;
  let lastNight = false;

  return (
    <div className="checkin" ref={rootRef}>
      <div className="roster-head">
        <div>
          <h2>Daily check-in</h2>
          <p className="hint">
            Who we actually took an update from today, and what came out of it.
            Adit ticks, Dr. Marish sees the same day.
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

      <ReviewMissed missed={reviewsMissed} today={todayKey()} onChange={saveReview} />

      {storeError && (
        <div className="lock">
          <span>Storage not connected — check-ins will not save</span>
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
          aria-label="Check-in date"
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

      {/* one tick per student — the day at a glance */}
      <div className="pulse">
        <div className="pulse-strip">
          {rows.map((r) => (
            <i
              key={r.id}
              className="tick"
              data-on={entryFor(entries, r.id).c ? "1" : "0"}
              title={r.name}
            />
          ))}
        </div>
        <div className="pulse-read">
          <span>
            <b>{taken}</b> of {total} updates taken
          </span>
          <span>{pct}%</span>
        </div>
      </div>

      {/* From the day after an exam until the review is in; missed ones are up top. */}
      <ReviewDue
        due={reviews.filter((s) => !reviewsMissed.includes(s))}
        today={todayKey()}
        onChange={saveReview}
      />

      <div className="filters">
        <input
          className="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search any student by name…"
        />
        <select value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="all">All months</option>
          {MONTHS.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <select
          className="pay-filter"
          data-on={String(phase !== "all")}
          value={phase}
          onChange={(e) => setPhase(e.target.value)}
          aria-label="Filter by phase"
        >
          <option value="all">All phases</option>
          {PHASE_PRIORITY.map((p) => (
            <option key={p} value={String(p)}>
              {phaseName(p)}
            </option>
          ))}
        </select>
        <button
          className="btn ghost"
          data-on={String(openOnly)}
          onClick={() => setOpenOnly((v) => !v)}
        >
          {openOnly ? "Showing outstanding" : "Show outstanding only"}
        </button>
        <button className="btn" onClick={copyDay}>
          {copied ? "Copied ✓" : "Copy the day"}
        </button>
      </div>

      {loading ? (
        <p className="skeleton">Loading {longDate(date)}…</p>
      ) : total === 0 && !query.trim() ? (
        <p className="empty">
          No active students right now. Add students in the <b>Students</b> tab,
          or search a name to find someone who is Awaiting results,
          Completed, Paused, MIA or Left.
        </p>
      ) : visible.length === 0 ? (
        <p className="empty">
          {openOnly
            ? "Everyone has been reached. That's the whole roster done."
            : "No one matches that — on any status. Clear the search or switch months or phases."}
        </p>
      ) : (
        visible.map((r: Row) => {
          const e = entryFor(entries, r.id);
          const rank = rankOf(r);
          let band = null;
          // Phase bands, and the Do not disturb band, can fold shut.
          const foldable = (rank >= 1 && rank <= PHASE_PRIORITY.length) || rank === DND_BAND;
          const open = rank === DND_BAND ? dndBandOpen : !folded.includes(rank);
          if (rank !== lastRank && BANDS[rank]) {
            const n = visible.filter((x) => rankOf(x) === rank).length;
            band = (
              <div className={`band ${BANDS[rank].cls}`} key={`band-${rank}`}>
                {foldable && (
                  <button
                    type="button"
                    className="band-toggle"
                    data-open={String(open)}
                    aria-expanded={open}
                    aria-label={`${open ? "Collapse" : "Expand"} ${BANDS[rank].label}`}
                    onClick={() => toggleFold(rank)}
                  >
                    ▾
                  </button>
                )}
                {BANDS[rank].label} <b>{n}</b>
              </div>
            );
          }
          if (band) lastNight = false;
          lastRank = rank;
          // Folded: the header stays, the students under it are hidden.
          if (foldable && !open) return band;
          // Inside a band, the students it is 11 PM – 6 AM for come last, under
          // their own line.
          const night = Boolean(now && lateNight(r.tz, now));
          const nightLine =
            night && !lastNight ? (
              <div className="night-line">
                Late night there — 11 PM to 6 AM, message in their morning
              </div>
            ) : null;
          lastNight = night;

          return (
            <div key={r.id}>
              {band}
              {nightLine}
              <div
                className="checkin-row"
                data-on={String(e.c)}
                data-archived={String(Boolean(r.archived))}
              >
                <button
                  className="box"
                  data-on={String(e.c)}
                  aria-pressed={e.c}
                  aria-label={`Mark ${r.name} as taken`}
                  onClick={() => patch(r.id, { c: !e.c })}
                >
                  <svg viewBox="0 0 24 24">
                    <polyline points="4,12 10,18 20,6" />
                  </svg>
                </button>

                <div className="who">
                  <div className="nm">
                    <button
                      type="button"
                      className="nm-copy"
                      onClick={() => copyName(r.id, r.name)}
                      title="Click to copy the first name"
                    >
                      {r.name}
                    </button>
                    {copiedName === r.id && <span className="nm-copied">Copied</span>}
                    {(() => {
                      // Their newest live tracker, opened in a new tab. The
                      // ring fills as they tick tasks off.
                      const t = trackers[r.id];
                      if (!t) return null;
                      const pct = t.total ? Math.round((t.done / t.total) * 100) : 0;
                      return (
                        <a
                          className="trk-dot"
                          href={`/t/${t.token}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ ["--p" as string]: `${pct}%` }}
                          title={`${t.title} · ${t.done} of ${t.total} tasks done · opens their tracker`}
                          aria-label={`Open ${r.name}'s tracker, ${t.done} of ${t.total} tasks done`}
                        >
                          <i />
                        </a>
                      );
                    })()}
                    <HomeTime tz={r.tz} />
                  </div>
                  <div className="meta">
                    {onCheckin(r) && !r.archived && (() => {
                      const p = currentPhase(r);
                      const left = phase1DaysLeft(r);
                      const toP4 = phase4In(r);
                      const exam = examDaysLeft(r);
                      const autoP4 = r.phase === 3 && p === 4;
                      return (
                        <span
                          className="phase-toggle phase-edit"
                          role="radiogroup"
                          aria-label={`Phase for ${r.name}`}
                          title={`Double-click to change. ${phaseName(p)}${
                            left !== null
                              ? ` — moves to Phase 2 in ${left}d`
                              : autoP4
                                ? " — moved here by itself, a week before the exam"
                                : toP4 !== null
                                  ? ` — moves to Phase 4 in ${Math.max(toP4, 0)}d`
                                  : ""
                          }`}
                        >
                          {phaseChoices().map((x) => (
                            <button
                              key={x}
                              role="radio"
                              aria-checked={p === x}
                              data-phase={x}
                              data-on={String(p === x)}
                              // Double-click only (detail 2), so a single stray
                              // click never moves a student. Keyboard presses
                              // (detail 0) still work. Clicking P4 on an
                              // automatic P4 makes it stick.
                              onClick={(e) =>
                                (e.detail === 2 || e.detail === 0) &&
                                (p !== x || (autoP4 && x === 4)) &&
                                changePhase(r.id, x)
                              }
                            >
                              {PHASE_TAGS[x]}
                            </button>
                          ))}
                          <i className="phase-name">
                            {p === 4
                              ? r.examDate
                                ? `Exam ${longDay(r.examDate)}${
                                    exam !== null && exam >= 0
                                      ? ` · ${exam === 0 ? "today" : `${exam}d`}`
                                      : ""
                                  }`
                                : "Exam date not set"
                              : p === 3 && r.examDate
                                ? `${PHASE_LABELS[3]} · exam ${longDay(r.examDate)}`
                                : PHASE_LABELS[p]}
                            {left !== null && ` · ${left}d left`}
                          </i>
                        </span>
                      );
                    })()}
                    {r.month}
                    {r.archived ? (
                      <span className="archived"> · no longer on the tracker</span>
                    ) : !onCheckin(r) ? (
                      <span className="flag"> · {r.status}</span>
                    ) : null}
                  </div>
                  {!r.archived && (
                    <div className="dnd" data-on={String(Boolean(r.dnd))}>
                      {!onCheckin(r) ? null : r.dnd ? (
                        <>
                          <span className="dnd-tag">DND</span>
                          <span>Don&rsquo;t message · back {longDay(r.dndUntil)}</span>
                          <button onClick={() => endDnd(r)}>End DND</button>
                        </>
                      ) : dndOpen === r.id ? (
                        <>
                          <span>Do not disturb for</span>
                          {DND_CHOICES.map((n) => (
                            <button key={n} onClick={() => startDnd(r.id, n)}>
                              {n} day{n === 1 ? "" : "s"}
                            </button>
                          ))}
                          {(() => {
                            const n = Math.floor(Number(dndDays));
                            const ok = n >= 1 && n <= DND_MAX_DAYS;
                            return (
                              <span className="dnd-custom">
                                <span>or</span>
                                <input
                                  className="dnd-days"
                                  type="number"
                                  min={1}
                                  max={DND_MAX_DAYS}
                                  value={dndDays}
                                  onChange={(e) => setDndDays(e.target.value)}
                                  onKeyDown={(e) => e.key === "Enter" && ok && startDnd(r.id, n)}
                                  placeholder="__"
                                  aria-label={`Number of DND days for ${r.name}`}
                                />
                                <span>days</span>
                                {ok && <span className="dnd-back">back {longDay(shiftDays(date, n))}</span>}
                                <button disabled={!ok} onClick={() => startDnd(r.id, n)}>
                                  Set
                                </button>
                              </span>
                            );
                          })()}
                          <button className="dnd-cancel" onClick={() => setDndOpen(null)}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button onClick={() => setDndOpen(r.id)}>DND</button>
                      )}
                      {(() => {
                        const stale = Boolean(now && memoStale(r, now));
                        const has = Boolean(r.memo.trim());
                        return (
                          <button
                            className="memo-btn"
                            data-open={String(memoOpen === r.id)}
                            data-has={String(has)}
                            aria-expanded={memoOpen === r.id}
                            onClick={() => toggleMemo(r.id)}
                            title={
                              stale
                                ? `Notes not opened in ${MEMO_STALE_DAYS}+ days — check and clear them`
                                : has
                                  ? "Notes for this student"
                                  : "Add a note for this student"
                            }
                          >
                            Notes
                            {stale && <i className="memo-dot" aria-label="unread for 3+ days" />}
                          </button>
                        );
                      })()}
                    </div>
                  )}
                </div>

                <div className="note-col">
                  <input
                    className="note"
                    value={e.n}
                    onChange={(ev) => patch(r.id, { n: ev.target.value })}
                    placeholder="What came out of the update…"
                    aria-label={`Note for ${r.name}`}
                  />
                  {onCheckin(r) && !r.archived && (() => {
                    const mode = pillsFor(currentPhase(r));
                    return mode ? (
                      <ProgressPills
                        name={r.name}
                        mode={mode}
                        nbmes={nbmesFor(r.id, r.progress)}
                        progress={r.progress ?? { sys: {}, nbme: {} }}
                        onSave={(kind, key, pct) => saveProgress(r.id, kind, key, pct)}
                      />
                    ) : null;
                  })()}
                </div>

                {(memoOpen === r.id || memoClosing === r.id) && (
                  <MemoBox
                    key={r.id}
                    name={r.name}
                    memo={r.memo}
                    editedAt={r.memoEditedAt}
                    progress={r.progress ?? { sys: {}, nbme: {} }}
                    nbmes={nbmesFor(r.id, r.progress)}
                    closing={memoClosing === r.id}
                    onSave={(text) => saveMemo(r.id, text)}
                    onAddScore={(kind, key, pct) => saveProgress(r.id, kind, key, pct)}
                  />
                )}
              </div>
            </div>
          );
        })
      )}

      {!query.trim() && inP0Rows.length > 0 && (
        <p className="filter-note">
          P0, checked on the P0 tab: {inP0Rows.map((r) => r.name || "(unnamed)").join(", ")}
        </p>
      )}

      {!query.trim() &&
        resting.map(([next, names]) => (
          <p className="filter-note" key={next}>
            Match, every other day — off today, back on {longDate(next)}: {names.join(", ")}
          </p>
        ))}
    </div>
  );
}
