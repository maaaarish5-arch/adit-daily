import { NextResponse } from "next/server";
import { getPulse, putPulse } from "@/lib/store";
import { cleanPulse } from "@/lib/pulse";

export const dynamic = "force-dynamic";

/** Read by the Students tab, the same as the roster. */
export async function GET() {
  try {
    return NextResponse.json(await getPulse());
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

/** Claude's hourly monitor posts the whole picture: { students: { [id]: PulseEntry } }.
 *  Bearer CLAUDE_SYNC_SECRET, the same secret as the nightly sales sync. */
export async function POST(req: Request) {
  const secret = process.env.CLAUDE_SYNC_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof (body as { students?: unknown }).students !== "object") {
    return NextResponse.json({ ok: false, error: "students{} required" }, { status: 400 });
  }
  const doc = cleanPulse(body);
  // An empty post would blank every row: refuse it, the way the roster does.
  if (Object.keys(doc.students).length === 0) {
    return NextResponse.json({ ok: false, error: "refused: empty" }, { status: 409 });
  }
  const saved = await putPulse(doc.students);
  return NextResponse.json({ ok: true, count: Object.keys(saved.students).length, updatedAt: saved.updatedAt });
}
