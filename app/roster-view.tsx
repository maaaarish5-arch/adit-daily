"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import DateField from "./date-field";
import {
  CURRENCIES,
  MONTHS,
  PAYMENTS,
  PHASE_LABELS,
  PHASE_PRIORITY,
  PHASE_TAGS,
  STATUSES,
  blankInstallment,
  blankStudent,
  currentPhase,
  dueOn,
  onCheckin,
  examDaysLeft,
  longDay,
  monthCash,
  cashLabel,
  money,
  outstandingLabel,
  phase1DaysLeft,
  phase4In,
  phaseChoices,
  phaseName,
  summarise,
  today,
  totals,
  type Currency,
  type Installment,
  type Phase,
  type Status,
  type Student,
} from "@/lib/roster";
import { shiftDays } from "@/lib/date";
import { SORTS, isSortKey, sortStudents, type SortKey } from "@/lib/roster-order";
import { PLACES, placeLabel } from "@/lib/timezones";
import HomeTime from "./home-time";
import { EMPTY_PULSE, type PulseDoc } from "@/lib/pulse";
import type { TrackerSummary } from "@/lib/trackers";
import {
  ago,
  glanceOf,
  latestTrackers,
  meetingLabel,
  shortDay,
  trackerEndLabel,
  type Glance,
} from "@/lib/glance";

type SyncState = "idle" | "saving" | "saved" | "error";

/** "Awaiting results" → "awaiting": the class on a status heading. */
function bandClass(status: Status): string {
  return status.split(" ")[0].toLowerCase();
}

const PASSCODE_KEY = "adit-daily:passcode";
const SORT_KEY = "adit-daily:roster-sort";

export default function RosterView() {
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  /** Trackers and the hourly pulse (next call, last message): read-only here. */
  const [trackers, setTrackers] = useState<TrackerSummary[] | null>(null);
  const [pulse, setPulse] = useState<PulseDoc>(EMPTY_PULSE);
  const [sync, setSync] = useState<SyncState>("idle");
  const [storeError, setStoreError] = useState<string | null>(null);

  const [monthFilter, setMonthFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [phaseFilter, setPhaseFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("status");
  const [openPay, setOpenPay] = useState<string | null>(null);
  /** The day the "due" tracker is looking at. Null until mounted - it comes
   *  from the device clock, so it cannot be rendered on the server. */
  const [dueDay, setDueDay] = useState<string | null>(null);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** True from the moment a field is edited until that edit is safely saved. */
  const pending = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  /* --------------------------------- loading -------------------------------- */

  const load = useCallback((initial = false) => {
    // Read-only extras: never block the roster, never hold a save.
    fetch("/api/trackers", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => Array.isArray(d.trackers) && setTrackers(d.trackers))
      .catch(() => {});
    fetch("/api/pulse", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => d && d.students && setPulse(d))
      .catch(() => {});
    fetch("/api/roster", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setStoreError(d.error ?? null);
        // Never overwrite what someone is mid-way through typing.
        if (!pending.current) setStudents(d.students ?? []);
        if (initial) setLoading(false);
      })
      .catch(() => {
        if (initial) setLoading(false);
      });
  }, []);

  useEffect(() => {
    load(true);
    setDueDay(today());
  }, [load]);

  // Poll so Dr. Marish sees Adit's edits without reloading — but hold off while
  // there are unsaved changes, or while a field in here has the cursor in it.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      if (pending.current) return;
      const active = document.activeElement;
      if (active && rootRef.current?.contains(active)) return;
      load();
    };
    const id = setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [load]);

  /* --------------------------------- saving --------------------------------- */

  const save = useCallback((next: Student[]) => {
    setSync("saving");
    fetch("/api/roster", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-passcode": localStorage.getItem(PASSCODE_KEY) ?? "",
      },
      body: JSON.stringify({ students: next }),
    })
      .then((r) => {
        if (!r.ok) throw new Error("save failed");
        pending.current = false;
        setSync("saved");
      })
      .catch(() => setSync("error"));
  }, []);

  const commit = useCallback(
    (next: Student[]) => {
      pending.current = true;
      setStudents(next);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => save(next), 600);
    },
    [save]
  );

  const update = useCallback(
    (id: string, patch: Partial<Student>) => {
      setStudents((prev) => {
        const next = prev.map((s) => (s.id === id ? { ...s, ...patch } : s));
        pending.current = true;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => save(next), 600);
        return next;
      });
    },
    [save]
  );

  /* ---------------------------- instalment edits ---------------------------- */

  const patchInstallment = useCallback(
    (studentId: string, instId: string, patch: Partial<Installment>) => {
      setStudents((prev) => {
        const next = prev.map((s) =>
          s.id !== studentId
            ? s
            : {
                ...s,
                installments: s.installments.map((i) =>
                  i.id === instId ? { ...i, ...patch } : i
                ),
              }
        );
        pending.current = true;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => save(next), 600);
        return next;
      });
    },
    [save]
  );

  const addInstallment = useCallback(
    (studentId: string) => {
      setStudents((prev) => {
        const next = prev.map((s) =>
          s.id !== studentId
            ? s
            : { ...s, installments: [...s.installments, blankInstallment()] }
        );
        pending.current = true;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => save(next), 600);
        return next;
      });
    },
    [save]
  );

  const removeInstallment = useCallback(
    (studentId: string, instId: string) => {
      setStudents((prev) => {
        const next = prev.map((s) =>
          s.id !== studentId
            ? s
            : { ...s, installments: s.installments.filter((i) => i.id !== instId) }
        );
        pending.current = true;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => save(next), 600);
        return next;
      });
    },
    [save]
  );

  const addStudent = () => {
    const fresh = blankStudent();
    if (monthFilter !== "all") fresh.month = monthFilter;
    commit([...students, fresh]);
    // Put the cursor straight in the new name field.
    setTimeout(() => {
      rootRef.current
        ?.querySelector<HTMLInputElement>(`[data-name-for="${fresh.id}"]`)
        ?.focus();
    }, 30);
  };

  const removeStudent = (id: string) => {
    const s = students.find((x) => x.id === id);
    const label = s?.name?.trim() || "this unnamed row";
    if (!confirm(`Remove ${label} from the tracker? This cannot be undone.`)) return;
    commit(students.filter((x) => x.id !== id));
  };

  /* --------------------------------- derived -------------------------------- */

  // The sort is remembered on this device only.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SORT_KEY);
      if (isSortKey(saved)) setSortKey(saved);
    } catch {}
  }, []);
  const chooseSort = (key: SortKey) => {
    setSortKey(key);
    try {
      localStorage.setItem(SORT_KEY, key);
    } catch {}
  };

  // The order is worked out when the list loads or the sort changes, then
  // held: editing a row (a new status, a payment) must not make it jump away
  // mid-edit, and neither must the 15-second refresh. Rows added since go on
  // top, where the new one is being typed into.
  // Headings follow the status each row had at that moment too, so a student
  // just marked Left stays under their old heading until the next sort.
  const glances = useMemo(() => {
    const latest = latestTrackers(trackers ?? []);
    const now = new Date();
    return new Map<string, Glance>(
      students.map((s) => [s.id, glanceOf(s, latest.get(s.id) ?? null, pulse.students[s.id], now)])
    );
  }, [students, trackers, pulse]);
  // The "soonest" order waits for the trackers, then is held like every other.
  const sortReady = sortKey !== "soonest" || trackers !== null;
  const orderKey = `${sortKey}:${sortReady}`;

  type Order = { key: string; ids: string[]; groups: Record<string, Status> };
  const orderRef = useRef<Order>({ key: orderKey, ids: [], groups: {} });
  const order = useMemo(() => {
    const prev = orderRef.current;
    let ids: string[];
    let groups = prev.groups;
    if (prev.key !== orderKey || prev.ids.length === 0) {
      const urgency = new Map([...glances].map(([id, g]) => [id, g.urgency]));
      ids = sortStudents(students, sortKey, new Date(), urgency);
      groups = Object.fromEntries(students.map((s) => [s.id, s.status]));
    } else {
      const present = new Set(students.map((s) => s.id));
      const kept = prev.ids.filter((id) => present.has(id));
      const known = new Set(kept);
      ids = [...students.filter((s) => !known.has(s.id)).map((s) => s.id), ...kept];
    }
    orderRef.current = { key: orderKey, ids, groups };
    return orderRef.current;
    // glances is read only when the order is rebuilt, on purpose: a new pulse
    // must not make rows jump mid-edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [students, orderKey]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byId = new Map(students.map((s) => [s.id, s]));
    return order.ids.map((id) => byId.get(id)!).filter((s) => {
      if (monthFilter !== "all" && s.month !== monthFilter) return false;
      if (statusFilter !== "all" && s.status !== statusFilter) return false;
      if (phaseFilter !== "all" && String(currentPhase(s)) !== phaseFilter) return false;
      const pay = summarise(s).status;
      if (paymentFilter === "owing") {
        // Everyone who still owes anything, whatever the label says.
        if (pay === "Paid") return false;
      } else if (paymentFilter !== "all" && pay !== paymentFilter) {
        return false;
      }
      if (q && !`${s.name} ${s.notes}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [students, order, monthFilter, statusFilter, phaseFilter, paymentFilter, query]);

  const all = totals(students);
  const due = useMemo(
    () => (dueDay ? dueOn(students, dueDay) : []),
    [students, dueDay]
  );
  const view = totals(shown);
  const filtered = shown.length !== students.length;

  /* --------------------------------- render --------------------------------- */

  return (
    <div className="roster" ref={rootRef}>
      <div className="roster-head">
        <div>
          <h2>Students</h2>
          <p className="hint">
            Adit edits, Dr. Marish sees the same rows. Saves as you type, refreshes
            on its own.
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
          <span>Storage not connected — changes will not save</span>
        </div>
      )}

      {monthFilter !== "all" && (() => {
        const mc = monthCash(students, monthFilter);
        return (
          <div className="stats month-cash">
            <div className="stat">
              <b>{mc.onboarded}</b>
              <span>onboarded in {monthFilter}</span>
            </div>
            <div className="stat">
              <b className="stat-money">{cashLabel(mc.collected)}</b>
              <span>cash collected</span>
            </div>
            <div className="stat" data-flag={String(mc.due.USD + mc.due.INR > 0)}>
              <b className="stat-money">{cashLabel(mc.due)}</b>
              <span>cash due</span>
            </div>
          </div>
        );
      })()}

      <div className="stats">
        <div className="stat">
          <b>{all.students}</b>
          <span>on the tracker</span>
        </div>
        <div className="stat">
          <b>{all.active}</b>
          <span>active</span>
        </div>
        <div className="stat">
          <b>{all.paid}</b>
          <span>paid up</span>
        </div>
        <div className="stat" data-flag={String(all.owedBy > 0)}>
          <b>{all.owedBy}</b>
          <span>still owing</span>
        </div>
        <div
          className="stat"
          data-flag={String(all.outstanding.USD + all.outstanding.INR > 0)}
        >
          <b className="stat-money">{outstandingLabel(all)}</b>
          <span>outstanding</span>
        </div>
      </div>

      {/* ------------- trials and calls: what needs Dr. Marish next ------------- */}
      {!loading && (() => {
        const now = new Date();
        const trials = students
          .filter((s) => s.status === "Trial")
          .map((s) => ({ s, g: glances.get(s.id)! }))
          .sort((a, b) => a.g.urgency - b.g.urgency);
        const week = now.getTime() + 7 * 86_400_000;
        const calls = students
          .filter((s) => s.status !== "Left")
          .map((s) => ({ s, g: glances.get(s.id)! }))
          .filter(({ g }) => g.meetingAt && g.meetingAt.getTime() <= week)
          .sort((a, b) => a.g.meetingAt!.getTime() - b.g.meetingAt!.getTime());
        const pulseAge = pulse.updatedAt ? ago(new Date(pulse.updatedAt), now) : null;
        return (
          <section className="nextup">
            <div className="nextup-col">
              <h3>
                Trials <b>{trials.length}</b>
                <span className="nextup-sub">
                  {trials.filter((t) => t.g.trialOver !== null).length} past their end
                </span>
              </h3>
              {trials.length === 0 ? (
                <p className="due-empty">Nobody on a trial.</p>
              ) : (
                <div className="trial-cards">
                  {trials.map(({ s, g }) => {
                    const flag =
                      g.trialOver !== null ? "over" : !g.tracker ? "none" : g.trackerLeft !== null && g.trackerLeft <= 1 ? "soon" : "ok";
                    return (
                      <div className="trial-card" data-flag={flag} key={s.id}>
                        <div className="tc-top">
                          <span className="tc-name">{s.name || "(unnamed)"}</span>
                          {g.trialDay !== null && <span className="tc-day">day {g.trialDay}</span>}
                        </div>
                        <div className="tc-end">
                          {g.trialOver !== null
                            ? `Overdue ${g.trialOver}d · ended ${shortDay(g.tracker!.end)}`
                            : g.tracker && g.trackerLeft !== null
                              ? `Trial ${trackerEndLabel(g.trackerLeft)} · ${shortDay(g.tracker.end)}`
                              : "No tracker yet"}
                        </div>
                        <div className="tc-meta">
                          <span data-on={String(Boolean(g.meetingAt))}>
                            {g.meetingAt ? `Call ${meetingLabel(g.meetingAt, now)}` : "No call booked"}
                          </span>
                          {g.followUp && <span>Follow-up {g.followUp}</span>}
                          {g.tracker && (
                            <span>
                              {g.tracker.done}/{g.tracker.total} ticked
                            </span>
                          )}
                          {g.lastIn && <span>Last msg {ago(g.lastIn, now)}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="nextup-col calls">
              <h3>
                Calls · next 7 days <b>{calls.length}</b>
              </h3>
              {calls.length === 0 ? (
                <p className="due-empty">
                  {pulse.updatedAt ? "No calls booked with students this week." : "Waiting for the first calendar read."}
                </p>
              ) : (
                <div className="call-list">
                  {calls.map(({ s, g }) => (
                    <div className="call-row" key={s.id} data-status={s.status}>
                      <span className="call-when">{meetingLabel(g.meetingAt!, now)}</span>
                      <span className="call-who">
                        {s.name || "(unnamed)"}
                        {s.status !== "Active" && <i> · {s.status}</i>}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <p className="nextup-foot">
                Calls and last messages come from Dr. Marish&apos;s calendar and WhatsApp,
                read every hour{pulseAge ? ` · last read ${pulseAge}` : ""}.
              </p>
            </div>
          </section>
        );
      })()}

      {/* ------------------ who is due to pay on the chosen day ------------------ */}
      {dueDay && (() => {
        const isToday = dueDay === today();
        const unpaid = due.filter((d) => !d.installment.paid);
        const owed = CURRENCIES.map((c) => ({
          c,
          n: unpaid
            .filter((d) => d.student.currency === c)
            .reduce((sum, d) => sum + d.installment.amount, 0),
        })).filter((x) => x.n > 0);
        return (
          <section className="due">
            <div className="due-head">
              <h3>{isToday ? "Due today" : `Due on ${longDay(dueDay)}`}</h3>
              <span className="hair" />
              <div className="due-nav">
                <button
                  className="btn ghost"
                  onClick={() => setDueDay(shiftDays(dueDay, -1))}
                  aria-label="Previous day"
                >
                  ←
                </button>
                <button
                  className="btn ghost"
                  onClick={() => setDueDay(today())}
                  disabled={isToday}
                >
                  Today
                </button>
                <button
                  className="btn ghost"
                  onClick={() => setDueDay(shiftDays(dueDay, 1))}
                  aria-label="Next day"
                >
                  →
                </button>
              </div>
            </div>

            {due.length === 0 ? (
              <p className="due-empty">
                {isToday
                  ? "No clients due today"
                  : `No clients due on ${longDay(dueDay)}`}
              </p>
            ) : (
              <>
                <p className="due-sum">
                  <b>{unpaid.length}</b> {unpaid.length === 1 ? "client" : "clients"} to
                  pay
                  {owed.length > 0 && <> · {owed.map((x) => money(x.n, x.c)).join(" · ")}</>}
                  {due.length > unpaid.length && (
                    <> · {due.length - unpaid.length} already paid</>
                  )}
                </p>
                <div className="due-list">
                  {due.map((d) => (
                    <div
                      className="due-row"
                      key={`${d.student.id}-${d.installment.id}`}
                      data-paid={String(d.installment.paid)}
                    >
                      <span className="due-name">
                        {d.student.name || "(unnamed)"}
                        {d.student.status !== "Active" && <i> · {d.student.status}</i>}
                      </span>
                      <span className="due-which">
                        Instalment {d.number} of {d.of}
                      </span>
                      <span className="due-amt">
                        {money(d.installment.amount, d.student.currency)}
                      </span>
                      <button
                        type="button"
                        className="due-tick"
                        data-on={String(d.installment.paid)}
                        aria-pressed={d.installment.paid}
                        title={d.installment.paid ? "Tap to mark unpaid" : "Tap to mark paid"}
                        onClick={() =>
                          patchInstallment(d.student.id, d.installment.id, {
                            paid: !d.installment.paid,
                            // Same rule as Mark paid below: ticked = landed today.
                            paidOn: !d.installment.paid ? d.installment.paidOn || today() : "",
                          })
                        }
                      >
                        {d.installment.paid ? "Paid ✓" : "Mark paid"}
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        );
      })()}

      <div className="filters">
        <input
          className="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name or notes…"
        />
        <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)}>
          <option value="all">All months</option>
          {MONTHS.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          className="pay-filter"
          data-on={String(phaseFilter !== "all")}
          value={phaseFilter}
          onChange={(e) => setPhaseFilter(e.target.value)}
          aria-label="Filter by phase"
        >
          <option value="all">All phases</option>
          {PHASE_PRIORITY.map((p) => (
            <option key={p} value={String(p)}>
              {phaseName(p)}
            </option>
          ))}
        </select>
        <select
          className="pay-filter"
          data-on={String(paymentFilter !== "all")}
          value={paymentFilter}
          onChange={(e) => setPaymentFilter(e.target.value)}
          aria-label="Filter by payment status"
        >
          <option value="all">All payments</option>
          <option value="owing">Owing — anyone not paid</option>
          {PAYMENTS.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select
          className="pay-filter"
          data-on={String(sortKey !== "status")}
          value={sortKey}
          onChange={(e) => isSortKey(e.target.value) && chooseSort(e.target.value)}
          aria-label="Sort the list"
        >
          {(Object.keys(SORTS) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              Sort: {SORTS[k]}
            </option>
          ))}
        </select>
        <button className="btn" onClick={addStudent}>
          + Add student
        </button>
      </div>

      {loading ? (
        <p className="skeleton">Loading the tracker…</p>
      ) : students.length === 0 ? (
        <p className="empty">
          Nobody on the tracker yet. Hit <b>Add student</b> — every student you
          onboard goes in here the same day.
        </p>
      ) : shown.length === 0 ? (
        <p className="empty">No students match that filter.</p>
      ) : (
        <>
          <div className="table-scroll">
          <div className="grid-head">
            <span>Name</span>
            <span>Month</span>
            <span>Status</span>
            <span>Payment</span>
            <span>Remaining</span>
            <span>Phase</span>
            <span>Next up</span>
            <span>Notes</span>
            <span />
          </div>

          {shown.map((s, i) => {
            const sum = summarise(s);
            const payOpen = openPay === s.id;
            // In the status sort, each status gets a heading with its count.
            // Left always sits last, so it gets one in every sort.
            const groupOf = (x: Student) => {
              const g = order.groups[x.id] ?? x.status;
              return sortKey === "status" || g === "Left" ? g : "";
            };
            const group = groupOf(s);
            const heading = group && (i === 0 || groupOf(shown[i - 1]) !== group);
            return (
            <Fragment key={s.id}>
            {heading && (
              <div className={`band roster-band ${bandClass(group as Status)}`}>
                {group} <b>{shown.filter((x) => groupOf(x) === group).length}</b>
              </div>
            )}
            <div className="student" data-status={s.status}>
            <div className="grid-row" data-payment={sum.status} data-open={String(payOpen)}>
              <div className="name-cell">
                <input
                  className="cell name"
                  data-name-for={s.id}
                  value={s.name}
                  onChange={(e) => update(s.id, { name: e.target.value })}
                  placeholder="Student name"
                />
                <div className="home-line">
                  <select
                    className="tz-pick"
                    data-set={String(Boolean(s.tz))}
                    value={s.tz}
                    onChange={(e) => update(s.id, { tz: e.target.value })}
                    aria-label={`Home country for ${s.name || "student"}`}
                    title="Where they live — shows their local time"
                  >
                    <option value="">+ Home country</option>
                    {PLACES.map((p) => (
                      <option key={p.tz} value={p.tz}>
                        {placeLabel(p)} ({p.dial})
                      </option>
                    ))}
                  </select>
                  <HomeTime tz={s.tz} />
                </div>
              </div>

              <select
                className="cell"
                value={s.month}
                onChange={(e) => update(s.id, { month: e.target.value })}
                aria-label="Month joined"
              >
                {MONTHS.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>

              <select
                className="cell tag"
                data-status={s.status}
                value={s.status}
                onChange={(e) =>
                  update(s.id, { status: e.target.value as Status })
                }
                aria-label="Status"
              >
                {STATUSES.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>

              <button
                className="cell tag pay-chip"
                data-payment={sum.status}
                onClick={() => setOpenPay(openPay === s.id ? null : s.id)}
                aria-expanded={openPay === s.id}
                title="Open the payment plan"
              >
                {sum.status}
              </button>

              <button
                className="cell amount-read"
                data-zero={String(sum.remaining === 0)}
                onClick={() => setOpenPay(openPay === s.id ? null : s.id)}
                title="Open the payment plan"
              >
                {money(sum.remaining, s.currency)}
              </button>

              {(() => {
                const phase = currentPhase(s);
                const left = phase1DaysLeft(s);
                const toP4 = phase4In(s);
                const exam = examDaysLeft(s);
                // Stored as Phase 3, showing as Phase 4 because the exam is a week off.
                const autoP4 = s.phase === 3 && phase === 4;
                return (
                  <div className="cell phase-cell">
                  <div
                    className="phase-toggle"
                    role="radiogroup"
                    aria-label={`Phase for ${s.name || "student"}`}
                    title={
                      left !== null
                        ? `Phase 1 · ${PHASE_LABELS[1]} — moves to Phase 2 in ${left} day${left === 1 ? "" : "s"}`
                        : autoP4
                          ? `${phaseName(4)} — moved here by itself, a week before the exam. Clear the exam date to keep them in Phase 3.`
                          : phaseName(phase)
                    }
                  >
                    {phaseChoices().map((p: Phase) => (
                      <button
                        key={p}
                        role="radio"
                        aria-checked={phase === p}
                        data-phase={p}
                        data-on={String(phase === p)}
                        onClick={() =>
                          // Clicking P4 on an automatic P4 makes it stick.
                          (phase !== p || (autoP4 && p === 4)) &&
                          // Setting Phase 1 restarts its two-week clock from today.
                          update(s.id, { phase: p, phaseSince: today() })
                        }
                      >
                        {PHASE_TAGS[p]}
                      </button>
                    ))}
                    {left !== null && <i className="phase-left">{left}d</i>}
                  </div>
                  {/* Phase 4 means the exam is booked, so it asks for the date.
                      Phase 3 may have one too; a week before it, they move to 4. */}
                  {(phase === 4 || phase === 3) && (
                    <div
                      className="exam-box"
                      data-set={String(Boolean(s.examDate) || phase === 3)}
                    >
                      <span>Exam date{phase === 3 && !s.examDate ? " · optional" : ""}</span>
                      <DateField
                        value={s.examDate}
                        onCommit={(v) => update(s.id, { examDate: v })}
                        ariaLabel={`Exam date for ${s.name || "student"}`}
                      />
                      {toP4 !== null && (
                        <i className="exam-note">
                          Moves to P4 {toP4 <= 0 ? "today" : `in ${toP4}d`}
                        </i>
                      )}
                      {autoP4 && exam !== null && (
                        <i className="exam-note">
                          Moved to P4 by itself ·{" "}
                          {exam > 0 ? `exam in ${exam}d` : exam === 0 ? "exam today" : "exam passed"}
                        </i>
                      )}
                    </div>
                  )}
                  </div>
                );
              })()}

              {(() => {
                const g = glances.get(s.id);
                if (!g) return <div className="cell next-cell" />;
                const now = new Date();
                return (
                  <div className="cell next-cell">
                    {g.pausedUntil && <span data-tone="muted">Paused till {shortDay(g.pausedUntil)}</span>}
                    {g.meetingAt && <span data-tone="call">Call {meetingLabel(g.meetingAt, now)}</span>}
                    {g.tracker && g.trackerLeft !== null ? (
                      <span
                        data-tone={
                          g.trialOver !== null || (onCheckin(s) && g.trackerLeft < 0)
                            ? "bad"
                            : g.trackerLeft <= 2
                              ? "warn"
                              : undefined
                        }
                      >
                        {s.status === "Trial" ? "Trial" : "Tracker"} {trackerEndLabel(g.trackerLeft)}
                      </span>
                    ) : (
                      onCheckin(s) && <span data-tone={s.status === "Trial" ? "bad" : "muted"}>No tracker</span>
                    )}
                    {g.lastIn && <span data-tone="muted">Msg {ago(g.lastIn, now)}</span>}
                  </div>
                );
              })()}

              <input
                className="cell notes"
                value={s.notes}
                onChange={(e) => update(s.id, { notes: e.target.value })}
                placeholder="Instalment dates, exam target, anything worth remembering…"
              />

              <button
                className="remove"
                onClick={() => removeStudent(s.id)}
                aria-label={`Remove ${s.name || "student"}`}
                title="Remove from tracker"
              >
                ×
              </button>
            </div>

            {payOpen && (
              <div className="paypanel">
                <div className="paypanel-head">
                  <label className="pp-field">
                    <span>Currency</span>
                    <select
                      value={s.currency}
                      onChange={(e) =>
                        update(s.id, { currency: e.target.value as Currency })
                      }
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>

                  <label className="pp-field">
                    <span>Full fee</span>
                    <input
                      type="number"
                      min={0}
                      value={s.total || ""}
                      onChange={(e) =>
                        update(s.id, { total: Math.max(0, Number(e.target.value) || 0) })
                      }
                      placeholder="0"
                    />
                  </label>

                  <div className="pp-read">
                    <span>Paid</span>
                    <b>{money(sum.paid, s.currency)}</b>
                  </div>
                  <div className="pp-read">
                    <span>Remaining</span>
                    <b data-owed={String(sum.remaining > 0)}>
                      {money(sum.remaining, s.currency)}
                    </b>
                  </div>
                  <div className="pp-read">
                    <span>Status</span>
                    <b className="pp-status" data-payment={sum.status}>
                      {sum.status}
                    </b>
                  </div>
                </div>

                {(() => {
                  const scheduled = s.installments.reduce((a, i) => a + i.amount, 0);
                  const gap = s.total - scheduled;
                  if (!s.total || !s.installments.length || gap === 0) return null;
                  return (
                    <p className="pp-mismatch">
                      Instalments come to {money(scheduled, s.currency)}, but the full
                      fee is {money(s.total, s.currency)} —{" "}
                      {gap > 0
                        ? `${money(gap, s.currency)} of the fee is not scheduled yet.`
                        : `${money(-gap, s.currency)} more is scheduled than the fee.`}
                    </p>
                  );
                })()}

                {sum.nextDue && (
                  <p className="pp-next" data-late={String(sum.overdue.length > 0)}>
                    {sum.overdue.length > 0 ? "Overdue: " : "Next due: "}
                    <b>{money(sum.nextDue.amount, s.currency)}</b> on{" "}
                    <b>{longDay(sum.nextDue.due)}</b>
                    {sum.overdue.length > 1 &&
                      ` · ${sum.overdue.length} instalments past their date`}
                  </p>
                )}

                <div className="inst-head">
                  <span>#</span>
                  <span>Amount</span>
                  <span>Due date</span>
                  <span>Paid</span>
                  <span>Paid on</span>
                  <span />
                </div>

                {s.installments.length === 0 && (
                  <p className="pp-empty">
                    No instalments yet. Add one for each payment in their contract —
                    amount and the date it falls due.
                  </p>
                )}

                {s.installments.map((inst, idx) => {
                  const late = !inst.paid && inst.due && inst.due < today();
                  return (
                    <div className="inst-row" key={inst.id} data-late={String(Boolean(late))}>
                      <span className="inst-n">{idx + 1}</span>

                      <label className="inst-amount">
                        <span>{s.currency === "INR" ? "\u20B9" : "$"}</span>
                        <input
                          type="number"
                          min={0}
                          value={inst.amount || ""}
                          onChange={(e) =>
                            patchInstallment(s.id, inst.id, {
                              amount: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          placeholder="0"
                          aria-label={`Instalment ${idx + 1} amount`}
                        />
                      </label>

                      <DateField
                        value={inst.due}
                        onCommit={(due) => patchInstallment(s.id, inst.id, { due })}
                        ariaLabel={`Instalment ${idx + 1} due date`}
                      />

                      <button
                        className="inst-paid"
                        data-on={String(inst.paid)}
                        aria-pressed={inst.paid}
                        onClick={() =>
                          patchInstallment(s.id, inst.id, {
                            paid: !inst.paid,
                            // Tick it and it is assumed to have landed today;
                            // the date stays editable for back-dated payments.
                            paidOn: !inst.paid ? inst.paidOn || today() : "",
                          })
                        }
                      >
                        {inst.paid ? "Paid" : "Mark paid"}
                      </button>

                      <DateField
                        value={inst.paidOn}
                        onCommit={(paidOn) =>
                          // Putting a date in is itself the statement that it
                          // landed — no need to press Mark paid as well.
                          patchInstallment(s.id, inst.id, {
                            paidOn,
                            paid: paidOn ? true : inst.paid,
                          })
                        }
                        ariaLabel={`Instalment ${idx + 1} paid on`}
                      />

                      <button
                        className="remove"
                        onClick={() => removeInstallment(s.id, inst.id)}
                        aria-label={`Remove instalment ${idx + 1}`}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}

                <div className="pp-actions">
                  <button className="btn" onClick={() => addInstallment(s.id)}>
                    + Add instalment
                  </button>
                  <button className="btn ghost" onClick={() => setOpenPay(null)}>
                    Close
                  </button>
                  {sum.legacy && (
                    <span className="pp-legacy">
                      Nothing structured yet — the status and balance above still
                      come from the old free-typed fields.
                    </span>
                  )}
                </div>
              </div>
            )}
            </div>
            </Fragment>
            );
          })}
          </div>

          {filtered && (
            <p className="filter-note">
              Showing {shown.length} of {students.length} ·{" "}
              <b>{outstandingLabel(view)}</b> outstanding across this view ·{" "}
              {view.owedBy} still owing
              <button
                className="clear-filters"
                onClick={() => {
                  setMonthFilter("all");
                  setStatusFilter("all");
                  setPhaseFilter("all");
                  setPaymentFilter("all");
                  setQuery("");
                }}
              >
                Clear filters
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
