// The Journeys page holds students' names, quotes and scores, so like Sales it
// is never open. No JOURNEYS_PASSCODE configured on Vercel = locked, not open.

export function journeysAuthorized(req: Request): boolean {
  const expected = process.env.JOURNEYS_PASSCODE;
  if (!expected) return !process.env.VERCEL; // local dev only
  return req.headers.get("x-journeys-passcode") === expected;
}
