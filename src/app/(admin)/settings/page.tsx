import { createServerSupabase } from '@/lib/supabase/server'
import { requireSuperAdmin } from '@/lib/rbac'
import { PageHeader } from '@/components/ui/primitives'
import { SettingsForm } from '@/components/settings-form'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  await requireSuperAdmin()
  const supabase = await createServerSupabase()
  const { data: settings } = await supabase.from('system_settings').select('*').single()

  return (
    <>
      <PageHeader
        title="System settings"
        description="Organization defaults. Defaults per spec: timezone Asia/Manila, currency PHP, date format DD MMM YYYY, English primary with Filipino support."
      />
      <SettingsForm
        initial={{
          org_name: settings?.org_name ?? '',
          org_email: settings?.org_email ?? '',
          default_sender_name: settings?.default_sender_name ?? '',
          email_provider: settings?.email_provider ?? 'resend',
          timezone: settings?.timezone ?? 'Asia/Manila',
          currency: settings?.currency ?? 'PHP',
          date_format: settings?.date_format ?? 'DD MMM YYYY',
          language: settings?.language ?? 'en',
          retention_days: settings?.retention_days ?? 730,
          document_module_label: settings?.document_module_label ?? 'Document',
        }}
      />
    </>
  )
}
