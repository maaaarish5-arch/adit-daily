"use client";

// Journeys: every student's story in one place — who just joined, who sits an
// assessment soon, whose result is still out, which wins were never posted, and
// the students who passed. Read-only: the records are written on Marish's Mac
// (Student Journeys/) and pushed here by tools/push_web.py.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  daysBetween,
  flagKey,
  jKey,
  istToday,
  sectionsOf,
  winFlags,
  type Journey,
} from "@/lib/journeys";

const KEY = "adit-daily:journeys-passcode";

const nice = (d: string) => {
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(d)) return d || "—";
  const full = d.length === 10;
  const dt = new Date(`${full ? d : `${d}-01`}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: full ? "numeric" : undefined,
    month: "short",
    year: "numeric",
  }).format(dt);
};

const rel = (today: string, d: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return "";
  const n = daysBetween(today, d);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n}d` : `${-n}d ago`;
};

const angle = (a: string) => a.replace(/_/g, " ");

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};

function Detail({ j }: { j: Journey }) {
  const scores = [...j.scores].sort((a, b) => a.date.localeCompare(b.date));
  const timeline = [...j.timeline].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="jr-detail">
      <div className="jr-meta">
        <span>{j.public || "—"} in public</span>
        <span>{j.exam || "—"}</span>
        <span>Joined {nice(j.joined)}</span>
        {j.exam_date && <span>Exam {nice(j.exam_date)}</span>}
        {j.result && (
          <span>
            Result {j.result.outcome || "—"} {j.result.date && `· ${nice(j.result.date)}`}
          </span>
        )}
        {j.updated && <span>Record updated {nice(j.updated)}</span>}
      </div>

      {j.profile && <p className="jr-profile">{j.profile}</p>}
      {j.baseline && (
        <p className="jr-line">
          <b>Baseline</b> {j.baseline}
        </p>
      )}
      {j.result?.score && (
        <p className="jr-line">
          <b>Result</b> {j.result.score}
          {j.result.source && <em> — {j.result.source}</em>}
        </p>
      )}

      {j.angles.length > 0 && (
        <div className="jr-chips">
          {j.angles.map((a) => (
            <span className="jr-chip" key={a}>
              {angle(a)}
            </span>
          ))}
        </div>
      )}

      {scores.length > 0 && (
        <div className="jr-block">
          <h4>Scores</h4>
          <ul className="jr-scores">
            {scores.map((s, i) => (
              <li key={i} title={s.source}>
                <span className="jr-date">{nice(s.date)}</span>
                <span className="jr-label">{s.label || s.kind}</span>
                <span className="jr-bar" aria-hidden>
                  <i
                    style={{ width: `${Math.max(0, Math.min(100, s.pct ?? 0))}%` }}
                    data-good={String((s.pct ?? 0) >= 70)}
                  />
                </span>
                <b>{s.pct === null ? "—" : `${s.pct}%`}</b>
              </li>
            ))}
          </ul>
        </div>
      )}

      {j.quotes.length > 0 && (
        <div className="jr-block">
          <h4>Quotes</h4>
          {j.quotes.map((q, i) => (
            <blockquote className="jr-quote" key={i}>
              <p>{q.text}</p>
              <cite>
                {nice(q.date)}
                {q.source && ` · ${q.source}`}
              </cite>
            </blockquote>
          ))}
        </div>
      )}

      {timeline.length > 0 && (
        <div className="jr-block">
          <h4>Timeline</h4>
          <ul className="jr-timeline">
            {timeline.map((t, i) => (
              <li key={i} data-type={t.type}>
                <span className="jr-date">{nice(t.date)}</span>
                <span className="jr-type">{t.type}</span>
                <span>
                  {t.text}
                  {t.source && <em> — {t.source}</em>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {j.wins.length > 0 && (
        <div className="jr-block">
          <h4>Wins</h4>
          <ul className="jr-list">
            {j.wins.map((w, i) => (
              <li key={i}>
                <span className="jr-date">{nice(w.date)}</span> <b>{angle(w.type)}</b> {w.summary}
                {w.evidence && <em> — {w.evidence}</em>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {j.upcoming.length > 0 && (
        <div className="jr-block">
          <h4>Coming up</h4>
          <ul className="jr-list">
            {j.upcoming.map((u, i) => (
              <li key={i}>
                <span className="jr-date">{nice(u.date)}</span> {u.what}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="jr-block">
        <h4>Posted</h4>
        {j.posted.length ? (
          <ul className="jr-list">
            {j.posted.map((p, i) => (
              <li key={i}>
                <span className="jr-date">{nice(p.date)}</span> <b>{p.platform}</b> {angle(p.type)}
                {p.ref && (
                  <>
                    {" "}
                    <a href={p.ref} target="_blank" rel="noreferrer">
                      open
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="jr-none">Nothing posted about this student yet.</p>
        )}
      </div>

      {j.flags.length > 0 && (
        <div className="jr-block">
          <h4>Flags</h4>
          <ul className="jr-list jr-flags">
            {j.flags.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </div>
      )}

      {(j.proof.length > 0 || j.assets.length > 0) && (
        <div className="jr-block">
          <h4>Proof &amp; assets (files stay on the Mac)</h4>
          <ul className="jr-list">
            {j.proof.map((p, i) => (
              <li key={`p${i}`}>
                <b>proof</b> {p.what} {p.date && <span className="jr-date">{nice(p.date)}</span>}
              </li>
            ))}
            {j.assets.map((a, i) => (
              <li key={`a${i}`}>
                <b>{angle(a.kind)}</b> {a.note}
                {a.ref && (
                  <>
                    {" "}
                    <a href={a.ref} target="_blank" rel="noreferrer">
                      open
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function JRow({
  j,
  isOpen,
  onToggle,
  children,
}: {
  j: Journey;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="jr-row" data-open={String(isOpen)}>
      <button className="jr-row-head" onClick={onToggle} aria-expanded={isOpen}>
        <span className="jr-name">
          {j.name}
          <small>{j.public}</small>
          {j.folder === "past" && <small className="jr-folder">past record</small>}
        </span>
        <span className="jr-status" data-status={j.status}>
          {j.status || "—"}
        </span>
        <span className="jr-sum">{children}</span>
        <span className="jr-caret" aria-hidden>
          {isOpen ? "−" : "+"}
        </span>
      </button>
      {isOpen && <Detail j={j} />}
    </div>
  );
}

function Section({
  id,
  title,
  hint,
  count,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section className="section jr-section" id={`jr-${id}`}>
      <div className="section-head">
        <h2>{title}</h2>
        <span className="hair" />
        <span className="tally">{count}</span>
      </div>
      <p className="jr-hint">{hint}</p>
      {count === 0 ? <p className="jr-none">Nobody right now.</p> : <div className="jr-rows">{children}</div>}
    </section>
  );
}

export default function JourneysView() {
  const [pass, setPass] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [typed, setTyped] = useState("");
  const [students, setStudents] = useState<Journey[]>([]);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [today, setToday] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setToday(istToday());
    try {
      setPass(localStorage.getItem(KEY) ?? "");
    } catch {
      setPass("");
    }
  }, []);

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await fetch("/api/journeys", {
        headers: { "x-journeys-passcode": pass ?? "" },
        cache: "no-store",
      });
      if (r.status === 401) {
        setLocked(true);
        return;
      }
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setLocked(false);
      setStudents(d.students ?? []);
      setSyncedAt(d.syncedAt ?? null);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setLoading(false);
    }
  }, [pass]);

  useEffect(() => {
    if (pass !== null) load();
  }, [pass, load]);

  const unlock = () => {
    try {
      localStorage.setItem(KEY, typed.trim());
    } catch {
      /* private window: works for this visit only */
    }
    setLoading(true);
    setPass(typed.trim());
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students;
    return students.filter((j) =>
      [j.name, j.public, j.exam, j.status, j.profile, ...j.angles].join(" ").toLowerCase().includes(q)
    );
  }, [students, query]);

  const s = useMemo(() => (today ? sectionsOf(filtered, today) : null), [filtered, today]);

  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  const Row = ({ k, j, children }: { k: string; j: Journey; children: React.ReactNode }) => (
    <JRow isOpen={Boolean(open[k])} onToggle={() => toggle(k)} j={j}>
      {children}
    </JRow>
  );

  if (locked) {
    return (
      <div className="sales journeys">
        <div className="roster-head">
          <h2>Journeys</h2>
        </div>
        <form
          className="sales-lock"
          onSubmit={(e) => {
            e.preventDefault();
            unlock();
          }}
        >
          <p>This page holds students&rsquo; names, quotes and scores. Enter the Journeys passcode.</p>
          <input
            type="password"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Journeys passcode"
            autoFocus
          />
          <button className="btn" disabled={!typed.trim()}>
            Open
          </button>
          {pass && <span className="prog-err">That passcode didn&rsquo;t work.</span>}
        </form>
      </div>
    );
  }

  return (
    <div className="journeys">
      <div className="roster-head">
        <div>
          <h2>Journeys</h2>
          <p className="hint">
            One record per student, built from their chats and trackers. Internal only — in public a
            student is only ever their initials. Tap a row for the full story.
          </p>
        </div>
        <span className="roster-sync">
          {loading ? "Loading" : syncedAt ? `Pushed ${ago(syncedAt)} · ${students.length} records` : "Not pushed yet"}
        </span>
      </div>

      {error && <p className="prog-err">Couldn&rsquo;t load: {error}</p>}

      {s && (
        <>
          <div className="stats">
            {(
              [
                ["onboarded", s.onboarded.length, "joined · 60 days"],
                ["upcoming", s.upcoming.length, "assessments · 21 days"],
                ["pending", s.pending.length, "results pending"],
                ["wins", s.wins.length, "unposted wins"],
                ["past", s.past.length, "passed"],
              ] as const
            ).map(([id, n, label]) => (
              <a className="stat jr-stat" href={`#jr-${id}`} key={id} data-flag={String(id === "wins" && n > 0)}>
                <b>{n}</b>
                <span>{label}</span>
              </a>
            ))}
          </div>

          <div className="jr-search">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, exam, angle…"
              aria-label="Search journeys"
            />
          </div>

          <Section
            id="onboarded"
            title="Onboarded"
            hint="Joined in the last 60 days, newest first, with their story angles."
            count={s.onboarded.length}
          >
            {s.onboarded.map((j) => (
              <Row k={`on:${jKey(j)}`} j={j} key={jKey(j)}>
                <span className="jr-date">
                  {nice(j.joined)} · {rel(today!, j.joined)}
                </span>
                <span className="jr-exam">{j.exam}</span>
                {j.angles.map((a) => (
                  <span className="jr-chip" key={a}>
                    {angle(a)}
                  </span>
                ))}
              </Row>
            ))}
          </Section>

          <Section
            id="upcoming"
            title="Upcoming assessments & exams"
            hint="Everything booked in the next 21 days: NBMEs, UWSAs and exam days."
            count={s.upcoming.length}
          >
            {s.upcoming.map((u, i) => (
              <Row k={`up:${jKey(u.j)}:${u.date}:${i}`} j={u.j} key={`${jKey(u.j)}:${u.date}:${i}`}>
                <span className="jr-date" data-soon={String(daysBetween(today!, u.date) <= 3)}>
                  {nice(u.date)} · {rel(today!, u.date)}
                </span>
                <span className={u.exam ? "jr-what jr-what-exam" : "jr-what"}>{u.what}</span>
              </Row>
            ))}
          </Section>

          <Section
            id="pending"
            title="Results pending"
            hint="Exam day has passed (or they are awaiting results) and no result is on record. Chase it."
            count={s.pending.length}
          >
            {s.pending.map((j) => (
              <Row k={`pe:${jKey(j)}`} j={j} key={jKey(j)}>
                <span className="jr-exam">{j.exam}</span>
                <span className="jr-date">
                  {j.exam_date ? `Exam ${nice(j.exam_date)} · ${rel(today!, j.exam_date)}` : "Exam date not on record"}
                </span>
              </Row>
            ))}
          </Section>

          <Section
            id="wins"
            title="Unposted wins"
            hint="Not quoted yet: wins and triggers no post has used. Draft, get Marish's approval, then post with initials only."
            count={s.wins.length}
          >
            {s.wins.map((j) => (
              <Row k={`wi:${jKey(j)}`} j={j} key={jKey(j)}>
                {winFlags(j).map((f, i) => (
                  <span className="jr-win" key={i} title={f}>
                    <b>{angle(flagKey(f))}</b>
                    {f.replace(/^[A-Za-z0-9_]+\s*:?\s*/, "").slice(0, 110)}
                  </span>
                ))}
              </Row>
            ))}
          </Section>

          <Section
            id="past"
            title="Past students who passed"
            hint="Every pass on record, newest result first."
            count={s.past.length}
          >
            {s.past.map((j) => (
              <Row k={`pa:${jKey(j)}`} j={j} key={jKey(j)}>
                <span className="jr-exam">{j.exam}</span>
                <span className="jr-date">{j.result?.date ? nice(j.result.date) : "date not on record"}</span>
                {j.result?.score && <span className="jr-score">{j.result.score.slice(0, 90)}</span>}
              </Row>
            ))}
          </Section>
        </>
      )}
    </div>
  );
}
