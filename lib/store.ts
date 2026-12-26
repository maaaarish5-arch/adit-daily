// Shared day store.
//
// Production: Upstash Redis (the Vercel KV integration injects KV_REST_API_URL /
// KV_REST_API_TOKEN). Adit ticks on his machine, Dr. Marish opens the same URL
// and sees the same state.
//
// Local dev with no env vars: a JSON file under .data/ so the app is runnable
// before anything is provisioned. Swapping backends means touching only this file.

import { promises as fs } from "node:fs";
import path from "node:path";
import type { DayKey } from "./date";
import type { Ticks } from "./tasks";
import { cleanRoster, EMPTY_ROSTER, moveExamPassed, type Roster, type Student } from "./roster";
import {
  cleanLog,
  cleanMeeting,
  EMPTY_LOG,
  istDate,
  mergeFromCalendar,
  type CalendarPart,
  type Edit,
  type Meeting,
} from "./sales";
import { cleanTodos, type Todo } from "./todos";
import { EMPTY_TRIAL, parseTrialDoc, type TrialDoc, type TrialEntries } from "./trial";
import { EMPTY_P0, parseP0Doc, type P0Doc, type P0Entries } from "./p0";
import { cleanLead, type Lead } from "./leads";
import {
  cleanBuckets,
  cleanEvent,
  type LogEvent,
} from "./activity";
import { cleanTasks, EMPTY_DUMP, type DumpDoc, type DumpTask } from "./dump";
import { cleanJourneys, type Journey, type JourneysDoc } from "./journeys";
import {
  cleanEntries,
  EMPTY_CHECKIN,
  type CheckinDoc,
  type Entries,
} from "./checkin";
import {
  cleanState,
  cleanTracker,
  summarise,
  type Tracker,
  type TrackerState,
  type TrackerSummary,
} from "./trackers";

export type DayDoc = {
  ticks: Ticks;
  notes: string;
  updatedAt: string | null;
};

export const EMPTY_DAY: DayDoc = { ticks: {}, notes: "", updatedAt: null };

const PREFIX = "adit:day:";

const REST_URL = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN =
  process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

/** A Vercel preview (any branch other than main). It must never write to the
 *  live store, but an empty roster is useless for checking a change — so it
 *  reads a copy of the live data and keeps every edit in memory. See below. */
export const previewSandbox = process.env.VERCEL_ENV === "preview";

export const usingRedis = Boolean(REST_URL && REST_TOKEN) || previewSandbox;

/* ---------------------------- preview sandbox ----------------------------- */
// Stands in for Redis on preview deployments. A key is filled the first time
// it is read, from the live site's own public GET routes; after that, reads and
// writes stay in this instance's memory. Nothing is ever sent back to the live
// site, and a cold start simply begins again from a fresh copy.

const LIVE_SITE = "https://usmlevault-daily.vercel.app";

const sandbox: Map<string, unknown> = ((globalThis as { __aditSandbox?: Map<string, unknown> })
  .__aditSandbox ??= new Map());

/** The live GET route that returns this key's document, if there is one. */
function liveRouteFor(key: string): string | null {
  if (key === "adit:roster") return "/api/roster";
  if (key === "adit:todos") return "/api/todos";
  let m = /^adit:checkin:(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (m) return `/api/checkin?date=${m[1]}`;
  m = /^adit:p0checkin:(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (m) return `/api/p0-checkin?date=${m[1]}`;
  m = /^adit:day:(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (m) return `/api/day?date=${m[1]}`;
  m = /^adit:corner:([a-z]+):(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (m) return `/api/corner?person=${m[1]}&date=${m[2]}`;
  return null;
}

async function sandboxGet(key: string): Promise<unknown> {
  if (!sandbox.has(key)) {
    const route = liveRouteFor(key);
    let value: unknown = null;
    if (route) {
      try {
        const res = await fetch(LIVE_SITE + route, { cache: "no-store" });
        if (res.ok) value = await res.text();
      } catch {
        value = null;
      }
    }
    sandbox.set(key, value);
  }
  return sandbox.get(key) ?? null;
}

async function sandboxCommand(command: (string | number)[]): Promise<unknown> {
  const [op, key, ...rest] = command.map(String);
  switch (op) {
    case "GET":
      return sandboxGet(key);
    case "MGET":
      return Promise.all([key, ...rest].map(sandboxGet));
    case "SET":
      // NX: only if absent (the roster lock). PX is ignored — a preview
      // instance is short-lived and releases its lock with DEL.
      if (rest.includes("NX") && sandbox.get(key) != null) return null;
      sandbox.set(key, rest[0]);
      return "OK";
    case "DEL":
      sandbox.delete(key);
      return 1;
    case "RPUSH": {
      const list = (sandbox.get(key) as string[] | undefined) ?? [];
      sandbox.set(key, [...list, ...rest]);
      return list.length + rest.length;
    }
    case "LTRIM": {
      const list = (sandbox.get(key) as string[] | undefined) ?? [];
      sandbox.set(key, list.slice(Number(rest[0])));
      return "OK";
    }
    case "LRANGE":
      return (sandbox.get(key) as string[] | undefined) ?? [];
    case "SADD": {
      const set = new Set((sandbox.get(key) as string[] | undefined) ?? []);
      rest.forEach((v) => set.add(v));
      sandbox.set(key, [...set]);
      return rest.length;
    }
    case "SREM": {
      const set = new Set((sandbox.get(key) as string[] | undefined) ?? []);
      rest.forEach((v) => set.delete(v));
      sandbox.set(key, [...set]);
      return rest.length;
    }
    case "SMEMBERS":
      return (sandbox.get(key) as string[] | undefined) ?? [];
    default:
      throw new Error(`Preview sandbox does not support ${op}`);
  }
}

/* ------------------------------ Upstash Redis ----------------------------- */

async function redisCommand(command: (string | number)[]): Promise<unknown> {
  if (previewSandbox) return sandboxCommand(command);
  const res = await fetch(REST_URL!, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REST_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Redis ${command[0]} failed: ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as { result?: unknown; error?: string };
  if (json.error) throw new Error(`Redis error: ${json.error}`);
  return json.result ?? null;
}

/* -------------------------------- File store ------------------------------ */

const FILE = path.join(process.cwd(), ".data", "days.json");

/**
 * On Vercel the filesystem is ephemeral and per-instance, so a file fallback
 * would silently lose ticks. Fail loudly instead — the UI shows "Not saved".
 */
function assertLocal() {
  if (process.env.VERCEL) {
    throw new Error(
      "No shared store configured. Add the Redis integration and redeploy " +
        "(KV_REST_API_URL / KV_REST_API_TOKEN)."
    );
  }
}

async function readFileStore(): Promise<Record<string, DayDoc>> {
  assertLocal();
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8"));
  } catch {
    return {};
  }
}

async function writeFileStore(all: Record<string, DayDoc>): Promise<void> {
  assertLocal();
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(all, null, 2), "utf8");
}

/* --------------------------------- roster --------------------------------- */
// One key, one document: the whole student list. Small enough to read and write
// whole, and last-write-wins is the right model — two people editing the same
// row at the same second is not a real scenario here.

const ROSTER_KEY = "adit:roster";
const ROSTER_FILE = path.join(process.cwd(), ".data", "roster.json");

export async function getRoster(): Promise<Roster> {
  if (usingRedis) {
    const raw = await redisCommand(["GET", ROSTER_KEY]);
    return parseRoster(raw);
  }
  assertLocal();
  try {
    return parseRoster(await fs.readFile(ROSTER_FILE, "utf8"));
  } catch {
    return EMPTY_ROSTER;
  }
}

export async function putRoster(students: Student[]): Promise<Roster> {
  const saved: Roster = { students, updatedAt: new Date().toISOString() };
  if (usingRedis) {
    await redisCommand(["SET", ROSTER_KEY, JSON.stringify(saved)]);
    return saved;
  }
  assertLocal();
  await fs.mkdir(path.dirname(ROSTER_FILE), { recursive: true });
  await fs.writeFile(ROSTER_FILE, JSON.stringify(saved, null, 2), "utf8");
  return saved;
}

/* ------------------------- safe read-change-write ------------------------- */
// Every server-side roster change goes through updateRoster(). Two guards:
//   1. Saves take turns — an in-process queue, plus a short Redis lock so two
//      server instances can't interleave a read and a write either.
//   2. If the stored roster can't be read, nothing is written. Treating an
//      unreadable roster as empty and saving would wipe every student.

const LOCK_KEY = "adit:roster:lock";
const LOCK_MS = 5_000;
let queue: Promise<unknown> = Promise.resolve();

async function withRedisLock<T>(fn: () => Promise<T>, lockKey = LOCK_KEY): Promise<T> {
  if (!usingRedis) return fn();
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + LOCK_MS;
  while ((await redisCommand(["SET", lockKey, token, "NX", "PX", LOCK_MS])) !== "OK") {
    if (Date.now() > deadline) throw new Error("Roster is busy — try again");
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 60));
  }
  try {
    return await fn();
  } finally {
    // Release only our own lock; if it expired and someone else holds it, leave it.
    if ((await redisCommand(["GET", lockKey])) === token) await redisCommand(["DEL", lockKey]);
  }
}

/** The stored roster, or an error — never a silent empty list. */
async function readRosterStrict(): Promise<Student[]> {
  let raw: unknown;
  if (usingRedis) {
    raw = await redisCommand(["GET", ROSTER_KEY]);
  } else {
    assertLocal();
    try {
      raw = await fs.readFile(ROSTER_FILE, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }
  if (!raw) return [];
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw; // throws on corrupt data
  if (!parsed || !Array.isArray(parsed.students)) throw new Error("Stored roster is unreadable");
  return cleanRoster(parsed.students);
}

/** Read the stored roster, change it, write it back — server-side and one at a
 *  time. `change` may return null to write nothing (e.g. student not found). */
export async function updateRoster(
  change: (students: Student[]) => Student[] | null
): Promise<Roster> {
  const run = () =>
    withRedisLock(async () => {
      const current = await readRosterStrict();
      const next = change(current);
      if (next === null) return { students: current, updatedAt: null } as Roster;
      return putRoster(next);
    });
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

function parseRoster(raw: unknown): Roster {
  if (!raw) return EMPTY_ROSTER;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return {
      // A passed exam moves an Active student to Awaiting results as the roster
      // is read; the next save keeps it.
      students: moveExamPassed(cleanRoster(parsed?.students), istDate(new Date().toISOString())),
      updatedAt: parsed?.updatedAt ?? null,
    };
  } catch {
    return EMPTY_ROSTER;
  }
}

/* -------------------------------- check-ins ------------------------------- */
// One document per day, same shape of problem as the ticks: small, read and
// written whole, last-write-wins.

const CHECKIN_PREFIX = "adit:checkin:";
const CHECKIN_FILE = path.join(process.cwd(), ".data", "checkins.json");

export async function getCheckin(date: DayKey): Promise<CheckinDoc> {
  if (usingRedis) {
    return parseCheckin(await redisCommand(["GET", CHECKIN_PREFIX + date]));
  }
  assertLocal();
  try {
    const all = JSON.parse(await fs.readFile(CHECKIN_FILE, "utf8"));
    return parseCheckin(all[date]);
  } catch {
    return EMPTY_CHECKIN;
  }
}

export async function putCheckin(
  date: DayKey,
  entries: Entries
): Promise<CheckinDoc> {
  const saved: CheckinDoc = { entries, updatedAt: new Date().toISOString() };
  if (usingRedis) {
    await redisCommand([
      "SET",
      CHECKIN_PREFIX + date,
      JSON.stringify(saved),
    ]);
    return saved;
  }
  assertLocal();
  let all: Record<string, unknown> = {};
  try {
    all = JSON.parse(await fs.readFile(CHECKIN_FILE, "utf8"));
  } catch {
    all = {};
  }
  all[date] = saved;
  await fs.mkdir(path.dirname(CHECKIN_FILE), { recursive: true });
  await fs.writeFile(CHECKIN_FILE, JSON.stringify(all, null, 2), "utf8");
  return saved;
}

/* ---------------------------- trial check-ins ----------------------------- */
// Adit's Corner → Trial clients check-in: three rounds a day per student plus
// a note (lib/trial.ts), kept apart from Check-in (`adit:trialcheckin:<date>`)
// so ticking one never ticks the other. Days saved with the old single tick
// read back as the 11 AM round.

const TRIAL_PREFIX = "adit:trialcheckin:";
const TRIAL_FILE = path.join(process.cwd(), ".data", "trial-checkins.json");

export async function getTrialCheckin(date: DayKey): Promise<TrialDoc> {
  if (usingRedis) {
    return parseTrialDoc(await redisCommand(["GET", TRIAL_PREFIX + date]));
  }
  assertLocal();
  try {
    const all = JSON.parse(await fs.readFile(TRIAL_FILE, "utf8"));
    return parseTrialDoc(all[date]);
  } catch {
    return EMPTY_TRIAL;
  }
}

/** Several days in one round trip — the corner's month calendar scores them. */
export async function getTrialCheckins(dates: DayKey[]): Promise<Record<DayKey, TrialDoc>> {
  const out: Record<DayKey, TrialDoc> = {};
  if (!dates.length) return out;
  if (usingRedis) {
    const raw = (await redisCommand(["MGET", ...dates.map((d) => TRIAL_PREFIX + d)])) as unknown[];
    dates.forEach((d, i) => (out[d] = parseTrialDoc(raw?.[i])));
    return out;
  }
  assertLocal();
  let all: Record<string, unknown> = {};
  try {
    all = JSON.parse(await fs.readFile(TRIAL_FILE, "utf8"));
  } catch {
    all = {};
  }
  for (const d of dates) out[d] = parseTrialDoc(all[d]);
  return out;
}

export async function putTrialCheckin(
  date: DayKey,
  entries: TrialEntries
): Promise<TrialDoc> {
  const saved: TrialDoc = { entries, updatedAt: new Date().toISOString() };
  if (usingRedis) {
    await redisCommand(["SET", TRIAL_PREFIX + date, JSON.stringify(saved)]);
    return saved;
  }
  assertLocal();
  let all: Record<string, unknown> = {};
  try {
    all = JSON.parse(await fs.readFile(TRIAL_FILE, "utf8"));
  } catch {
    all = {};
  }
  all[date] = saved;
  await fs.mkdir(path.dirname(TRIAL_FILE), { recursive: true });
  await fs.writeFile(TRIAL_FILE, JSON.stringify(all, null, 2), "utf8");
  return saved;
}

/* ------------------------------ P0 check-ins ------------------------------ */
// The P0 tab: two boxes a day per newly joined student (Adit, Shreeman) and a
// note (lib/p0.ts), under their own key (`adit:p0checkin:<date>`).

const P0_PREFIX = "adit:p0checkin:";
const P0_FILE = path.join(process.cwd(), ".data", "p0-checkins.json");

export async function getP0Checkin(date: DayKey): Promise<P0Doc> {
  if (usingRedis) {
    return parseP0Doc(await redisCommand(["GET", P0_PREFIX + date]));
  }
  assertLocal();
  try {
    const all = JSON.parse(await fs.readFile(P0_FILE, "utf8"));
    return parseP0Doc(all[date]);
  } catch {
    return EMPTY_P0;
  }
}

export async function putP0Checkin(date: DayKey, entries: P0Entries): Promise<P0Doc> {
  const saved: P0Doc = { entries, updatedAt: new Date().toISOString() };
  if (usingRedis) {
    await redisCommand(["SET", P0_PREFIX + date, JSON.stringify(saved)]);
    return saved;
  }
  assertLocal();
  let all: Record<string, unknown> = {};
  try {
    all = JSON.parse(await fs.readFile(P0_FILE, "utf8"));
  } catch {
    all = {};
  }
  all[date] = saved;
  await fs.mkdir(path.dirname(P0_FILE), { recursive: true });
  await fs.writeFile(P0_FILE, JSON.stringify(all, null, 2), "utf8");
  return saved;
}

/** Every day's check-in in one round trip — the month strip needs all of them. */
export async function getCheckins(
  dates: DayKey[]
): Promise<Record<DayKey, CheckinDoc>> {
  const out: Record<DayKey, CheckinDoc> = {};
  if (!dates.length) return out;

  if (usingRedis) {
    const raw = (await redisCommand([
      "MGET",
      ...dates.map((d) => CHECKIN_PREFIX + d),
    ])) as unknown[] | null;
    dates.forEach((date, i) => {
      const doc = parseCheckin(raw?.[i] ?? null);
      if (doc.updatedAt) out[date] = doc;
    });
    return out;
  }

  assertLocal();
  let all: Record<string, unknown> = {};
  try {
    all = JSON.parse(await fs.readFile(CHECKIN_FILE, "utf8"));
  } catch {
    return out;
  }
  for (const date of dates) {
    if (all[date]) out[date] = parseCheckin(all[date]);
  }
  return out;
}

function parseCheckin(raw: unknown): CheckinDoc {
  if (!raw) return EMPTY_CHECKIN;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return {
      entries: cleanEntries(parsed?.entries),
      updatedAt: parsed?.updatedAt ?? null,
    };
  } catch {
    return EMPTY_CHECKIN;
  }
}

/* ------------------------------- brain dump ------------------------------- */
// One key, one document: the whole task list, not tied to a day. Read and
// written whole, last-write-wins, same as the roster.

const DUMP_KEY = "adit:dump";
const DUMP_FILE = path.join(process.cwd(), ".data", "dump.json");

export async function getDump(): Promise<DumpDoc> {
  if (usingRedis) {
    return parseDump(await redisCommand(["GET", DUMP_KEY]));
  }
  assertLocal();
  try {
    return parseDump(await fs.readFile(DUMP_FILE, "utf8"));
  } catch {
    return EMPTY_DUMP;
  }
}

export async function putDump(tasks: DumpTask[]): Promise<DumpDoc> {
  const saved: DumpDoc = { tasks, updatedAt: new Date().toISOString() };
  if (usingRedis) {
    await redisCommand(["SET", DUMP_KEY, JSON.stringify(saved)]);
    return saved;
  }
  assertLocal();
  await fs.mkdir(path.dirname(DUMP_FILE), { recursive: true });
  await fs.writeFile(DUMP_FILE, JSON.stringify(saved, null, 2), "utf8");
  return saved;
}

function parseDump(raw: unknown): DumpDoc {
  if (!raw) return EMPTY_DUMP;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return {
      tasks: cleanTasks(parsed?.tasks),
      updatedAt: parsed?.updatedAt ?? null,
    };
  } catch {
    return EMPTY_DUMP;
  }
}

/* ------------------------------- activity log ----------------------------- */
// Append-only. There is deliberately no update or delete path — a clock stamp
// removed by mistake is recorded as a removal, never erased.
//
// Events live in a Redis list, presence in a Redis set of five-minute buckets.
// Both are keyed by the IST calendar date, because these are Adit's shifts.

const LOG_PREFIX = "adit:log:";
const PRESENCE_PREFIX = "adit:presence:";
const MAX_EVENTS = 500;

export async function appendLog(date: string, event: LogEvent): Promise<void> {
  if (!usingRedis) {
    assertLocal();
    return;
  }
  await redisCommand(["RPUSH", LOG_PREFIX + date, JSON.stringify(event)]);
  // Keep the day bounded; a runaway client cannot grow the key without limit.
  await redisCommand(["LTRIM", LOG_PREFIX + date, -MAX_EVENTS, -1]);
}

export async function markPresence(date: string, bucket: number): Promise<void> {
  if (!usingRedis) {
    assertLocal();
    return;
  }
  await redisCommand(["SADD", PRESENCE_PREFIX + date, bucket]);
}

export async function getActivity(
  date: string
): Promise<{ events: LogEvent[]; buckets: number[] }> {
  if (!usingRedis) {
    assertLocal();
    return { events: [], buckets: [] };
  }
  const rawEvents = (await redisCommand([
    "LRANGE",
    LOG_PREFIX + date,
    0,
    -1,
  ])) as unknown[] | null;
  const rawBuckets = (await redisCommand([
    "SMEMBERS",
    PRESENCE_PREFIX + date,
  ])) as unknown[] | null;

  const events = (rawEvents ?? [])
    .map((raw) => {
      try {
        return cleanEvent(typeof raw === "string" ? JSON.parse(raw) : raw);
      } catch {
        return null;
      }
    })
    .filter(Boolean) as LogEvent[];

  return { events, buckets: cleanBuckets(rawBuckets ?? []) };
}

/* --------------------------------- to-dos --------------------------------- */
// One key, one list. Project work with owners and deadlines — deliberately kept
// out of the daily score, so an open build task never costs Adit his grade.

const TODOS_KEY = "adit:todos";
const TODOS_FILE = path.join(process.cwd(), ".data", "todos.json");

export type TodosDoc = {
  todos: Todo[];
  updatedAt: string | null;
  /** Set once the old Checklist tab's tasks have been folded in. */
  dumpMerged?: boolean;
};

export async function getTodos(): Promise<TodosDoc> {
  if (usingRedis) return parseTodos(await redisCommand(["GET", TODOS_KEY]));
  assertLocal();
  try {
    return parseTodos(await fs.readFile(TODOS_FILE, "utf8"));
  } catch {
    return { todos: [], updatedAt: null };
  }
}

export async function putTodos(todos: Todo[], dumpMerged = false): Promise<TodosDoc> {
  const saved: TodosDoc = { todos, updatedAt: new Date().toISOString(), dumpMerged };
  if (usingRedis) {
    await redisCommand(["SET", TODOS_KEY, JSON.stringify(saved)]);
    return saved;
  }
  assertLocal();
  await fs.mkdir(path.dirname(TODOS_FILE), { recursive: true });
  await fs.writeFile(TODOS_FILE, JSON.stringify(saved, null, 2), "utf8");
  return saved;
}

function parseTodos(raw: unknown): TodosDoc {
  if (!raw) return { todos: [], updatedAt: null };
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return {
      todos: cleanTodos(parsed?.todos),
      updatedAt: parsed?.updatedAt ?? null,
      dumpMerged: parsed?.dumpMerged === true,
    };
  } catch {
    return { todos: [], updatedAt: null };
  }
}

/* ---------------------------------- leads --------------------------------- */
// Vault sales on chat and Mentorship leads from DMs (lib/leads.ts). One Redis
// list, appended to — never rewritten — so two people logging at once can't
// overwrite each other.

const LEADS_KEY = "adit:leads";
const LEADS_FILE = path.join(process.cwd(), ".data", "leads.json");

export async function getLeads(): Promise<Lead[]> {
  let raw: unknown[] = [];
  if (usingRedis) {
    raw = ((await redisCommand(["LRANGE", LEADS_KEY, 0, -1])) as unknown[]) ?? [];
    raw = raw.map((r) => {
      try {
        return typeof r === "string" ? JSON.parse(r) : r;
      } catch {
        return null;
      }
    });
  } else {
    assertLocal();
    try {
      raw = JSON.parse(await fs.readFile(LEADS_FILE, "utf8"));
    } catch {
      raw = [];
    }
  }
  return (Array.isArray(raw) ? raw : []).map(cleanLead).filter((l): l is Lead => Boolean(l));
}

export async function addLead(lead: Lead): Promise<Lead> {
  if (usingRedis) {
    await redisCommand(["RPUSH", LEADS_KEY, JSON.stringify(lead)]);
    return lead;
  }
  assertLocal();
  const all = await getLeads();
  await fs.mkdir(path.dirname(LEADS_FILE), { recursive: true });
  await fs.writeFile(LEADS_FILE, JSON.stringify([...all, lead], null, 2), "utf8");
  return lead;
}

/* --------------------------------- corners -------------------------------- */
// One document per person per day — same shape as Today's day doc, so the
// corner reuses the ticks/notes save path. Keyed adit:corner:<person>:<date>.

const CORNER_PREFIX = "adit:corner:";
const CORNER_FILE = path.join(process.cwd(), ".data", "corners.json");

const cornerKey = (person: string, date: DayKey) => `${CORNER_PREFIX}${person}:${date}`;

async function readCornerFile(): Promise<Record<string, DayDoc>> {
  assertLocal();
  try {
    return JSON.parse(await fs.readFile(CORNER_FILE, "utf8"));
  } catch {
    return {};
  }
}

export async function getCornerDay(person: string, date: DayKey): Promise<DayDoc> {
  if (usingRedis) return parseDoc(await redisCommand(["GET", cornerKey(person, date)]));
  const all = await readCornerFile();
  return all[`${person}:${date}`] ?? EMPTY_DAY;
}

export async function putCornerDay(
  person: string,
  date: DayKey,
  doc: Omit<DayDoc, "updatedAt">
): Promise<DayDoc> {
  const saved: DayDoc = { ...doc, updatedAt: new Date().toISOString() };
  if (usingRedis) {
    await redisCommand(["SET", cornerKey(person, date), JSON.stringify(saved)]);
    return saved;
  }
  const all = await readCornerFile();
  all[`${person}:${date}`] = saved;
  await fs.mkdir(path.dirname(CORNER_FILE), { recursive: true });
  await fs.writeFile(CORNER_FILE, JSON.stringify(all, null, 2), "utf8");
  return saved;
}

export async function getCornerDays(
  person: string,
  dates: DayKey[]
): Promise<Record<DayKey, DayDoc>> {
  const out: Record<DayKey, DayDoc> = {};
  if (!dates.length) return out;
  if (usingRedis) {
    const raw = (await redisCommand(["MGET", ...dates.map((d) => cornerKey(person, d))])) as
      | unknown[]
      | null;
    dates.forEach((date, i) => {
      const doc = parseDoc(raw?.[i] ?? null);
      if (doc.updatedAt) out[date] = doc;
    });
    return out;
  }
  const all = await readCornerFile();
  for (const date of dates) {
    const doc = all[`${person}:${date}`];
    if (doc) out[date] = doc;
  }
  return out;
}

/* ------------------------------- Public API ------------------------------- */

export async function getDay(date: DayKey): Promise<DayDoc> {
  if (usingRedis) {
    const raw = await redisCommand(["GET", PREFIX + date]);
    return parseDoc(raw);
  }
  const all = await readFileStore();
  return all[date] ?? EMPTY_DAY;
}

export async function putDay(
  date: DayKey,
  doc: Omit<DayDoc, "updatedAt">
): Promise<DayDoc> {
  const saved: DayDoc = {
    ticks: doc.ticks,
    notes: doc.notes,
    updatedAt: new Date().toISOString(),
  };
  if (usingRedis) {
    await redisCommand(["SET", PREFIX + date, JSON.stringify(saved)]);
    return saved;
  }
  const all = await readFileStore();
  all[date] = saved;
  await writeFileStore(all);
  return saved;
}

export async function getDays(dates: DayKey[]): Promise<Record<DayKey, DayDoc>> {
  const out: Record<DayKey, DayDoc> = {};
  if (!dates.length) return out;

  if (usingRedis) {
    const raw = (await redisCommand(["MGET", ...dates.map((d) => PREFIX + d)])) as
      | unknown[]
      | null;
    dates.forEach((date, i) => {
      const doc = parseDoc(raw?.[i] ?? null);
      if (doc.updatedAt) out[date] = doc;
    });
    return out;
  }

  const all = await readFileStore();
  for (const date of dates) {
    if (all[date]) out[date] = all[date];
  }
  return out;
}

function parseDoc(raw: unknown): DayDoc {
  if (!raw) return EMPTY_DAY;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return {
      ticks: parsed?.ticks ?? {},
      notes: parsed?.notes ?? "",
      updatedAt: parsed?.updatedAt ?? null,
    };
  } catch {
    return EMPTY_DAY;
  }
}

/* ---------------------------------- sales ---------------------------------- */
// One key per meeting (`adit:sales:m:<id>`), a set of ids per IST day
// (`adit:sales:d:<date>`) and a set of every id (`adit:sales:all`). Small keys,
// so months of calls never grow one document past Redis's request limit.
// Every write goes through the sales lock, the same way the roster's do.

const SALES_M = "adit:sales:m:";
const SALES_D = "adit:sales:d:";
const SALES_ALL = "adit:sales:all";
const SALES_SYNC = "adit:sales:sync";
const SALES_LOCK = "adit:sales:lock";
const SALES_FILE = path.join(process.cwd(), ".data", "sales.json");

type SalesFile = { meetings: Record<string, Meeting>; sync: SalesSync | null };
export type SalesSync = { at: string; seen: number; error: string };

let salesQueue: Promise<unknown> = Promise.resolve();

function salesSerial<T>(fn: () => Promise<T>): Promise<T> {
  const run = () => withRedisLock(fn, SALES_LOCK);
  const result = salesQueue.then(run, run);
  salesQueue = result.catch(() => undefined);
  return result;
}

async function readSalesFile(): Promise<SalesFile> {
  assertLocal();
  try {
    return JSON.parse(await fs.readFile(SALES_FILE, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { meetings: {}, sync: null };
    throw err;
  }
}

async function writeSalesFile(f: SalesFile): Promise<void> {
  assertLocal();
  await fs.mkdir(path.dirname(SALES_FILE), { recursive: true });
  await fs.writeFile(SALES_FILE, JSON.stringify(f, null, 2), "utf8");
}

async function getMeetings(ids: string[]): Promise<Meeting[]> {
  if (!ids.length) return [];
  if (!usingRedis) {
    const f = await readSalesFile();
    return ids.map((id) => f.meetings[id]).filter(Boolean).map((m) => cleanMeeting(m)!).filter(Boolean);
  }
  const out: Meeting[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const raws = (await redisCommand(["MGET", ...chunk.map((id) => SALES_M + id)])) as (string | null)[];
    for (const raw of raws ?? []) {
      if (!raw) continue;
      const m = cleanMeeting(typeof raw === "string" ? JSON.parse(raw) : raw);
      if (m) out.push(m);
    }
  }
  return out;
}

async function putMeeting(m: Meeting, previousDate?: string): Promise<void> {
  if (!usingRedis) {
    const f = await readSalesFile();
    f.meetings[m.id] = m;
    await writeSalesFile(f);
    return;
  }
  await redisCommand(["SET", SALES_M + m.id, JSON.stringify(m)]);
  await redisCommand(["SADD", SALES_D + m.date, m.id]);
  await redisCommand(["SADD", SALES_ALL, m.id]);
  if (previousDate && previousDate !== m.date) await redisCommand(["SREM", SALES_D + previousDate, m.id]);
}

const byStart = (a: Meeting, b: Meeting) => a.start.localeCompare(b.start);

/** Every meeting filed under one IST day, earliest first. */
export async function salesDay(date: string): Promise<Meeting[]> {
  if (!usingRedis) {
    const f = await readSalesFile();
    return Object.values(f.meetings).map((m) => cleanMeeting(m)!).filter((m) => m && m.date === date).sort(byStart);
  }
  const ids = ((await redisCommand(["SMEMBERS", SALES_D + date])) as string[]) ?? [];
  return (await getMeetings(ids)).filter((m) => m.date === date).sort(byStart);
}

/** Every meeting ever logged — for search and the numbers. */
export async function salesAll(): Promise<Meeting[]> {
  if (!usingRedis) {
    const f = await readSalesFile();
    return Object.values(f.meetings).map((m) => cleanMeeting(m)!).filter(Boolean).sort(byStart);
  }
  const ids = ((await redisCommand(["SMEMBERS", SALES_ALL])) as string[]) ?? [];
  return (await getMeetings(ids)).sort(byStart);
}

/** Apply a page edit to one meeting. Only the editable fields can change. */
export async function editMeeting(id: string, edit: Edit): Promise<Meeting | null> {
  return salesSerial(async () => {
    const [m] = await getMeetings([id]);
    if (!m) return null;
    const next = { ...m, ...edit, updatedAt: new Date().toISOString() };
    await putMeeting(next);
    return next;
  });
}

/** One call as Claude's nightly sync reports it (Google Calendar + Meet transcript). */
export type ClaudeEntry = {
  eventId?: string;
  start: string;
  name?: string;
  email?: string;
  salesCall?: boolean;
  status?: string;
  summary?: string;
  next?: string;
  transcriptUrl?: string;
  attendees?: string;
  /** YYYY-MM-DD (IST) of the follow-up agreed on the call. */
  followUpDate?: string;
  whatsapp?: string;
};

/** Fold Claude's log in. Matches an existing call (same id, or same start and
 *  guest), else files a new one. Only the log half is written; taps are never touched. */
export async function applyClaudeLog(entries: ClaudeEntry[]): Promise<{ matched: number; added: number }> {
  return salesSerial(async () => {
    const all = await salesAll();
    const at = new Date().toISOString();
    let matched = 0;
    let added = 0;
    for (const e of entries) {
      const t = Date.parse(e.start);
      if (!Number.isFinite(t)) continue;
      const email = (e.email ?? "").trim().toLowerCase();
      const name = (e.name ?? "").trim().toLowerCase();
      const near = (m: Meeting) => Math.abs(Date.parse(m.start) - t) <= 30 * 60_000;
      const sameGuest = (m: Meeting) =>
        (email && [m.email, m.calEmail].some((x) => x.toLowerCase() === email)) ||
        (name && [m.name, m.calName].some((x) => x && (x.toLowerCase().includes(name) || name.includes(x.toLowerCase()))));
      const found =
        (e.eventId && all.find((m) => m.id === e.eventId || m.id === `gcal:${e.eventId}`)) || all.find((m) => near(m) && sameGuest(m)) || null;
      const log = cleanLog({ ...e, followUp: e.followUpDate, at });
      const whatsapp = (e.whatsapp ?? "").trim().slice(0, 40);
      if (found) {
        const next = {
          ...found,
          calWhatsapp: found.calWhatsapp || whatsapp,
          log: { ...log, transcriptUrl: log.transcriptUrl || found.log.transcriptUrl },
        };
        await putMeeting(next);
        found.log = next.log;
        found.calWhatsapp = next.calWhatsapp;
        matched++;
        continue;
      }
      const start = new Date(t).toISOString();
      const m: Meeting = {
        id: (e.eventId || `claude-${start}-${email || name}`).slice(0, 200),
        date: istDate(start),
        start,
        calName: (e.name ?? "").slice(0, 120),
        calEmail: email.slice(0, 160),
        calWhatsapp: whatsapp,
        answers: [],
        calCancelled: false,
        calNoShow: false,
        gone: false,
        manual: false,
        name: "",
        email: "",
        whatsapp: "",
        outcome: "",
        tags: [],
        note: "",
        notSales: e.salesCall === false,
        fuDate: "",
        fuDone: "",
        updatedAt: at,
        log: log ?? { ...EMPTY_LOG },
      };
      await putMeeting(m);
      all.push(m);
      added++;
    }
    return { matched, added };
  });
}

/** Add a meeting by hand (someone who booked outside the calendar). */
export async function addManualMeeting(m: Meeting): Promise<Meeting> {
  return salesSerial(async () => {
    await putMeeting(m);
    return m;
  });
}

/** Fold calendar reads in. Creates new meetings, refreshes the calendar half of
 *  known ones, never touches what was tapped. */
export async function syncMeetings(parts: CalendarPart[]): Promise<{ added: number; updated: number }> {
  return salesSerial(async () => {
    // The same booking can arrive under a new id (an import via the API, then the
    // iCal feed). Same start and same guest email = the same call: keep the old id.
    const all = await salesAll();
    const byKey = new Map(all.map((m) => [`${m.start}|${m.calEmail.toLowerCase()}`, m.id]));
    const known = new Set(all.map((m) => m.id));
    parts = parts.map((p) => {
      if (known.has(p.id) || !p.calEmail) return p;
      const same = byKey.get(`${p.start}|${p.calEmail.toLowerCase()}`);
      return same ? { ...p, id: same } : p;
    });
    const existing = new Map((await getMeetings(parts.map((p) => p.id))).map((m) => [m.id, m]));
    let added = 0;
    let updated = 0;
    if (!usingRedis) {
      const f = await readSalesFile();
      for (const p of parts) {
        const before = existing.get(p.id) ?? null;
        f.meetings[p.id] = mergeFromCalendar(before, p);
        if (before) updated++;
        else added++;
      }
      await writeSalesFile(f);
      return { added, updated };
    }
    for (const p of parts) {
      const before = existing.get(p.id) ?? null;
      await putMeeting(mergeFromCalendar(before, p), before?.date);
      if (before) updated++;
      else added++;
    }
    return { added, updated };
  });
}

export async function getSalesSync(): Promise<SalesSync | null> {
  if (!usingRedis) return (await readSalesFile()).sync;
  const raw = await redisCommand(["GET", SALES_SYNC]);
  if (!raw) return null;
  try {
    return typeof raw === "string" ? JSON.parse(raw) : (raw as SalesSync);
  } catch {
    return null;
  }
}

export async function putSalesSync(sync: SalesSync): Promise<void> {
  if (!usingRedis) {
    await salesSerial(async () => {
      const f = await readSalesFile();
      f.sync = sync;
      await writeSalesFile(f);
    });
    return;
  }
  await redisCommand(["SET", SALES_SYNC, JSON.stringify(sync)]);
}

/* -------------------------------- trackers -------------------------------- */
// Student trackers (lib/trackers.ts). The plan and its ticks are separate keys,
// so a student's tick never rewrites the plan. Every write takes the trackers
// lock, the same way the roster and sales do.

const TRK_PLAN = "adit:trk:";
const TRK_STATE = "adit:trk:s:";
const TRK_ALL = "adit:trk:all";
// The tracker list, built once and kept 5 min (26 Dec: rebuilding it read every
// plan + ticks, ~5 MB, on every call, and burned 51 GB of Redis bandwidth in a
// month). A new / re-published / archived tracker clears it at once; ticks show
// in the list within 5 min (each tracker's own page is always live).
const TRK_SUMMARY = "adit:trk:summary";
const SUMMARY_TTL = 300;
let summaryMem: { at: number; list: TrackerSummary[] } | null = null;
const TRK_LOCK = "adit:trk:lock";
const TRK_FILE = path.join(process.cwd(), ".data", "trackers.json");

type TrackersFile = { plans: Record<string, Tracker>; states: Record<string, TrackerState> };

let trkQueue: Promise<unknown> = Promise.resolve();

function trkSerial<T>(fn: () => Promise<T>): Promise<T> {
  const run = () => withRedisLock(fn, TRK_LOCK);
  const result = trkQueue.then(run, run);
  trkQueue = result.catch(() => undefined);
  return result;
}

async function readTrackersFile(): Promise<TrackersFile> {
  assertLocal();
  try {
    return JSON.parse(await fs.readFile(TRK_FILE, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { plans: {}, states: {} };
    throw err;
  }
}

async function writeTrackersFile(f: TrackersFile): Promise<void> {
  assertLocal();
  await fs.mkdir(path.dirname(TRK_FILE), { recursive: true });
  await fs.writeFile(TRK_FILE, JSON.stringify(f, null, 2), "utf8");
}

const parseJson = (raw: unknown) => (typeof raw === "string" ? JSON.parse(raw) : raw);

/** One tracker's plan and ticks, or null if the link is unknown. */
export async function getTracker(
  token: string
): Promise<{ tracker: Tracker; state: TrackerState } | null> {
  if (token.startsWith('w_')) {
    if(!/^w_[a-f0-9]{32}$/.test(token)) return null
    const tracker=cleanTracker(parseJson(await webinarFile(token)))
    if (!tracker || tracker.archived) return null
    return {tracker,state:cleanState(parseJson(await webinarFile('ticks-'+token)))}
  }
  if (!usingRedis) {
    const f = await readTrackersFile();
    const tracker = cleanTracker(f.plans[token]);
    return tracker ? { tracker, state: cleanState(f.states[token]) } : null;
  }
  const [plan, state] = (await redisCommand(["MGET", TRK_PLAN + token, TRK_STATE + token])) as (
    | string
    | null
  )[];
  const tracker = cleanTracker(parseJson(plan));
  return tracker ? { tracker, state: cleanState(parseJson(state)) } : null;
}

/** Every tracker, newest first, with its progress. */
export async function trackerSummaries(): Promise<TrackerSummary[]> {
  if (usingRedis) {
    if (summaryMem && Date.now() - summaryMem.at < 60_000) return summaryMem.list;
    const cached = parseJson((await redisCommand(["GET", TRK_SUMMARY])) as string | null);
    if (Array.isArray(cached)) {
      summaryMem = { at: Date.now(), list: cached as TrackerSummary[] };
      return summaryMem.list;
    }
  }
  const list = await buildTrackerSummaries();
  if (usingRedis) {
    await redisCommand(["SET", TRK_SUMMARY, JSON.stringify(list), "EX", SUMMARY_TTL]);
    summaryMem = { at: Date.now(), list };
  }
  return list;
}

async function buildTrackerSummaries(): Promise<TrackerSummary[]> {
  const out: TrackerSummary[] = [];
  if (!usingRedis) {
    const f = await readTrackersFile();
    for (const [token, plan] of Object.entries(f.plans)) {
      const t = cleanTracker(plan);
      if (t) out.push(summarise(t, cleanState(f.states[token])));
    }
  } else {
    const tokens = ((await redisCommand(["SMEMBERS", TRK_ALL])) as string[]) ?? [];
    for (let i = 0; i < tokens.length; i += 100) {
      const chunk = tokens.slice(i, i + 100);
      const keys = chunk.flatMap((t) => [TRK_PLAN + t, TRK_STATE + t]);
      const raws = ((await redisCommand(["MGET", ...keys])) as (string | null)[]) ?? [];
      chunk.forEach((_, j) => {
        const t = cleanTracker(parseJson(raws[j * 2]));
        if (t) out.push(summarise(t, cleanState(parseJson(raws[j * 2 + 1]))));
      });
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Save a whole plan — a new tracker, or the skill re-publishing one. Ticks are
 *  untouched; ticks on tasks that no longer exist are simply not counted. */
export async function putTrackerPlan(t: Tracker): Promise<void> {
  return trkSerial(async () => {
    if (!usingRedis) {
      const f = await readTrackersFile();
      f.plans[t.token] = t;
      await writeTrackersFile(f);
      return;
    }
    await redisCommand(["SET", TRK_PLAN + t.token, JSON.stringify(t)]);
    await redisCommand(["SADD", TRK_ALL, t.token]);
    await redisCommand(["DEL", TRK_SUMMARY]);
    summaryMem = null;
  });
}

/** Change one tracker's ticks. `change` gets the plan and current ticks and
 *  returns the new ticks, or null to write nothing. */
export async function updateTrackerState(
  token: string,
  change: (tracker: Tracker, state: TrackerState) => TrackerState | null
): Promise<TrackerState | null> {
  return trkSerial(async () => {
    const found = await getTracker(token);
    if (!found) return null;
    const next = change(found.tracker, found.state);
    if (!next) return found.state;
    if(token.startsWith("w_")) { await saveWebinarFile("ticks-"+token,next); return next }
    if (!usingRedis) {
      const f = await readTrackersFile();
      f.states[token] = next;
      await writeTrackersFile(f);
    } else {
      await redisCommand(["SET", TRK_STATE + token, JSON.stringify(next)]);
    }
    return next;
  });
}

/** Hide a tracker from Check-in and the Trackers list, or bring it back. The
 *  link keeps working either way. */
export async function setTrackerArchived(token: string, archived: boolean): Promise<boolean> {
  const found = await getTracker(token);
  if (!found) return false;
  await putTrackerPlan({ ...found.tracker, archived });
  return true;
}

/* -------------------------------- journeys -------------------------------- */
// Student Journeys (lib/journeys.ts): one document, replaced whole by each push
// from Marish's Mac (tools/push_web.py). Read-only everywhere else.

const JOURNEYS_KEY = "adit:journeys";
const JOURNEYS_FILE = path.join(process.cwd(), ".data", "journeys.json");

function parseJourneys(raw: unknown): JourneysDoc {
  if (!raw) return { students: [], syncedAt: null };
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return {
      students: cleanJourneys(parsed?.students),
      syncedAt: typeof parsed?.syncedAt === "string" ? parsed.syncedAt : null,
    };
  } catch {
    return { students: [], syncedAt: null };
  }
}

export async function getJourneys(): Promise<JourneysDoc> {
  if (usingRedis) return parseJourneys(await redisCommand(["GET", JOURNEYS_KEY]));
  assertLocal();
  try {
    return parseJourneys(await fs.readFile(JOURNEYS_FILE, "utf8"));
  } catch {
    return { students: [], syncedAt: null };
  }
}

export async function putJourneys(students: Journey[]): Promise<JourneysDoc> {
  const saved: JourneysDoc = { students, syncedAt: new Date().toISOString() };
  if (usingRedis) {
    await redisCommand(["SET", JOURNEYS_KEY, JSON.stringify(saved)]);
    return saved;
  }
  assertLocal();
  await fs.mkdir(path.dirname(JOURNEYS_FILE), { recursive: true });
  await fs.writeFile(JOURNEYS_FILE, JSON.stringify(saved), "utf8");
  return saved;
}

// Webinar drafts never enter the mentorship roster or tracker index.
export async function webinarFile(key: string): Promise<string | null> {
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(key)) throw Error('Invalid webinar key')
  if (usingRedis) return await redisCommand(['GET','webinar:'+key]) as string | null
  assertLocal()
  try { return await fs.readFile(path.join(process.cwd(),'.data','web-'+key+'.json'),'utf8') }
  catch(e) { if ((e as NodeJS.ErrnoException).code==='ENOENT') return null; throw e }
}
export async function saveWebinarFile(key: string,value: unknown) {
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(key)) throw Error('Invalid webinar key')
  const raw=JSON.stringify(value)
  if (usingRedis) {await redisCommand(['SET','webinar:'+key,raw]);return}
  assertLocal()
  const file=path.join(process.cwd(),'.data','web-'+key+'.json')
  await fs.mkdir(path.dirname(file),{recursive:true})
  await fs.writeFile(file+'.tmp',raw,{mode:0o600})
  await fs.rename(file+'.tmp',file)
}
export async function webinarEdit<T>(fn:()=>Promise<T>) {return trkSerial(fn)}
