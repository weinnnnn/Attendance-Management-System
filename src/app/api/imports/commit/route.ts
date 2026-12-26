import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser, isAdminRole } from '@/lib/rbac'

interface ImportRow {
  rowNumber: number
  fullName: string
  email: string | null
  phone: string | null
  organization: string | null
  department: string | null
  coursePosition: string | null
  customData: Record<string, string>
  errors: string[]
  action: 'import' | 'skip' | 'update'
  existingRegistrationId?: string
}

/**
 * Commit a validated import (mapping + duplicate decisions made in the wizard).
 * Runs under the administrator's own session — RLS enforces event authorization.
 * Batched inserts keep 2,000-row imports well within limits.
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  const body = (await request.json()) as {
    event_id: string
    filename: string
    mapping: Record<string, string>
    duplicate_action: 'skip' | 'update' | 'new'
    rows: ImportRow[]
  }
  if (!body.event_id || !Array.isArray(body.rows)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }

  const supabase = await createServerSupabase()

  // event admin authorization (RLS enforces this read)
  const { data: event } = await supabase
    .from('events')
    .select('id, code')
    .eq('id', body.event_id)
    .is('deleted_at', null)
    .single()
  if (!event) return NextResponse.json({ error: 'Event not found or not authorized' }, { status: 403 })

  const { data: importRow, error: impErr } = await supabase
    .from('registration_imports')
    .insert({
      event_id: body.event_id,
      filename: body.filename.slice(0, 200),
      imported_by: user.id,
      total_rows: body.rows.length,
      duplicate_action: body.duplicate_action,
      mapping: body.mapping,
    })
    .select('id')
    .single()
  if (impErr) return NextResponse.json({ error: impErr.message }, { status: 500 })

  // global participant directory: link by email, create otherwise
  const emails = [...new Set(body.rows.map((r) => r.email).filter((e): e is string => !!e))]
  const existingByEmail = new Map<string, string>()
  if (emails.length) {
    const { data: existing } = await supabase
      .from('participants')
      .select('id, email')
      .in('email', emails)
      .is('deleted_at', null)
    for (const p of existing ?? []) {
      if (p.email) existingByEmail.set(p.email.toLowerCase(), p.id)
    }
  }

  const results = { imported: 0, updated: 0, skipped: 0, failed: 0 }
  const rowRecords: {
    import_id: string
    row_number: number
    raw: Record<string, string>
    status: 'imported' | 'skipped' | 'failed'
    participant_id: string | null
    registration_id: string | null
    errors: string[] | null
  }[] = []

  // rows to import, in batches
  const toImport: { row: ImportRow; participantId: string }[] = []

  for (const row of body.rows) {
    if (row.action === 'skip' || row.errors.length) {
      results.skipped += 1
      rowRecords.push({
        import_id: importRow.id, row_number: row.rowNumber, raw: row as unknown as Record<string, string>,
        status: 'skipped', participant_id: null, registration_id: null, errors: row.errors.length ? row.errors : ['Duplicate — skipped by setting'],
      })
      continue
    }

    let participantId = row.email ? existingByEmail.get(row.email) : undefined
    if (!participantId) {
      const { data: created, error } = await supabase
        .from('participants')
        .insert({
          full_name: row.fullName,
          email: row.email,
          phone: row.phone,
          organization: row.organization,
          department: row.department,
          course_position: row.coursePosition,
          custom_attributes: row.customData,
          created_by: user.id,
        })
        .select('id')
        .single()
      if (error) {
        results.failed += 1
        rowRecords.push({
          import_id: importRow.id, row_number: row.rowNumber, raw: row as unknown as Record<string, string>,
          status: 'failed', participant_id: null, registration_id: null, errors: [error.message],
        })
        continue
      }
      participantId = created.id
      if (row.email) existingByEmail.set(row.email, created.id)
    }

    if (row.action === 'update' && row.existingRegistrationId) {
      const { error } = await supabase
        .from('event_registrations')
        .update({ custom_data: row.customData })
        .eq('id', row.existingRegistrationId)
      if (error) {
        results.failed += 1
        rowRecords.push({
          import_id: importRow.id, row_number: row.rowNumber, raw: row as unknown as Record<string, string>,
          status: 'failed', participant_id: participantId ?? null, registration_id: row.existingRegistrationId ?? null, errors: [error.message],
        })
      } else {
        results.updated += 1
        rowRecords.push({
          import_id: importRow.id, row_number: row.rowNumber, raw: row as unknown as Record<string, string>,
          status: 'imported', participant_id: participantId ?? null, registration_id: row.existingRegistrationId ?? null, errors: null,
        })
      }
      continue
    }

    toImport.push({ row, participantId: participantId as string })
  }

  // create registrations via RLS-protected RPC (atomic number generation)
  for (const { row, participantId } of toImport) {
    const { data: regId, error } = await supabase.rpc('create_registration', {
      p_event: body.event_id,
      p_participant: participantId,
      p_custom: row.customData,
    })
    if (error) {
      results.failed += 1
      rowRecords.push({
        import_id: importRow.id, row_number: row.rowNumber, raw: row as unknown as Record<string, string>,
        status: 'failed', participant_id: participantId, registration_id: null, errors: [error.message],
      })
    } else {
      results.imported += 1
      rowRecords.push({
        import_id: importRow.id, row_number: row.rowNumber, raw: row as unknown as Record<string, string>,
        status: 'imported', participant_id: participantId, registration_id: regId ?? null, errors: null,
      })
    }
  }

  await supabase.from('registration_import_rows').insert(rowRecords)
  await supabase
    .from('registration_imports')
    .update({
      imported_rows: results.imported + results.updated,
      skipped_rows: results.skipped,
      failed_rows: results.failed,
    })
    .eq('id', importRow.id)

  return NextResponse.json({ ok: true, import_id: importRow.id, ...results })
}
