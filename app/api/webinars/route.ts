import { createHash, randomUUID } from 'node:crypto'
import { cleanPlan, type Tracker } from '@/lib/trackers'
import { getTracker, saveWebinarFile, webinarEdit } from '@/lib/store'
import { approved } from './batch'

export const dynamic = 'force-dynamic'

// Requests include a random private link. Only a pre-approved body can
// initialize its own plan. Replays never replace a plan or clear progress.
export async function POST(req: Request) {
  const raw = await req.text()
  if (!approved.has(createHash('sha256').update(raw).digest('hex'))) {
    return Response.json({error:'Unauthorized'}, {status:401})
  }
  const {token, name, plan} = JSON.parse(raw)
  return webinarEdit(async () => {
    if (!(await getTracker(token))) {
      const tracker: Tracker = {
        ...cleanPlan(plan), token, studentName:name, studentId:randomUUID(),
        createdAt:new Date().toISOString(), editedAt:'', archived:false
      }
      await saveWebinarFile(token, tracker)
    }
    return Response.json({ok:true})
  })
}
