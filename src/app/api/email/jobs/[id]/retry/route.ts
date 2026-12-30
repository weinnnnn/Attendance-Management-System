import { NextResponse } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser, isAdminRole } from '@/lib/rbac'

/**
 * Re-queue only the FAILED recipients of an email job, then the caller runs the
 * worker. Runs with the admin's session so RLS guarantees the caller manages
 * the job's event — no service key needed.
 */
export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const { id } = await ctx.params
  const supabase = await createServerSupabase()

  const { data: job } = await supabase.from('email_jobs').select('id, status').eq('id', id).maybeSingle()
  if (!job) return NextResponse.json({ error: 'Email job not found' }, { status: 404 })
  if (job.status === 'processing') {
    return NextResponse.json({ error: 'This job is still sending — wait for it to finish.' }, { status: 409 })
  }

  const { data: requeuedRows, error } = await supabase
    .from('email_logs')
    .update({ status: 'queued', attempts: 0, error_message: null })
    .eq('job_id', id)
    .eq('status', 'failed')
    .select('id')
  const count = requeuedRows?.length ?? 0
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!count) return NextResponse.json({ error: 'This job has no failed recipients to retry.' }, { status: 400 })

  const { error: jobErr } = await supabase
    .from('email_jobs')
    .update({ status: 'pending', failed: 0, finished_at: null })
    .eq('id', id)
  if (jobErr) return NextResponse.json({ error: jobErr.message }, { status: 500 })

  return NextResponse.json({ ok: true, requeued: count })
}
