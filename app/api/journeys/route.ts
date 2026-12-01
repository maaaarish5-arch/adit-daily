import { NextResponse } from "next/server";
import { getJourneys, putJourneys } from "@/lib/store";
import { cleanJourneys } from "@/lib/journeys";
import { journeysAuthorized } from "@/lib/journeys-auth";

export const dynamic = "force-dynamic";

const locked = () => NextResponse.json({ error: "locked" }, { status: 401 });

/** Every student record plus when it was last pushed. */
export async function GET(req: Request) {
  if (!journeysAuthorized(req)) return locked();
  try {
    return NextResponse.json(await getJourneys());
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

/** { action: "sync", students: [...] } replaces the whole set. Sent only by
 *  tools/push_web.py on Marish's Mac. An empty list is refused so a broken
 *  push can never blank the page. */
export async function POST(req: Request) {
  if (!journeysAuthorized(req)) return locked();
  let body: { action?: unknown; students?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  if (body.action !== "sync") return NextResponse.json({ error: "unknown action" }, { status: 400 });
  const students = cleanJourneys(body.students);
  if (!students.length) return NextResponse.json({ error: "no valid records; nothing saved" }, { status: 409 });
  try {
    const saved = await putJourneys(students);
    return NextResponse.json({ ok: true, count: saved.students.length, syncedAt: saved.syncedAt });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
