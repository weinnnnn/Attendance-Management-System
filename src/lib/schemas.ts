import { z } from 'zod'

export const slugSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{2,63}$/, 'Slug: lowercase letters, numbers, hyphens (3–64 chars)')

export const eventSchema = z
  .object({
    name: z.string().min(3, 'Event name is required'),
    slug: slugSchema,
    code: z.string().min(2).max(16),
    description: z.string().optional(),
    start_at: z.string().min(1, 'Start date/time is required'),
    end_at: z.string().min(1, 'End date/time is required'),
    venue: z.string().min(1, 'Venue is required'),
    organizer: z.string().optional(),
    status: z.enum(['draft', 'upcoming', 'ongoing', 'completed', 'archived']),
    min_attendance_pct: z.coerce.number().min(0).max(100),
    min_attendance_minutes: z.coerce.number().min(0).int(),
    required_sessions: z.coerce.number().min(0).int(),
    grace_minutes: z.coerce.number().min(0).int(),
    scan_cooldown_seconds: z.coerce.number().min(0).max(600).int(),
  })
  .refine((e) => new Date(e.end_at) > new Date(e.start_at), {
    message: 'End time must be after start time',
    path: ['end_at'],
  })
export type EventForm = z.infer<typeof eventSchema>

export const volunteerInviteSchema = z.object({
  email: z.string().email(),
  full_name: z.string().min(2, 'Name required'),
  label: z.string().min(1, 'Label required (e.g. Volunteer 01)'),
})
export type VolunteerInvite = z.infer<typeof volunteerInviteSchema>

export const adminInviteSchema = z.object({
  email: z.string().email(),
  full_name: z.string().min(2),
  role: z.enum(['super_admin', 'system_admin', 'event_admin', 'volunteer_manager']),
})

export const emailComposeSchema = z.object({
  from_name: z.string().min(1),
  from_address: z.string().email(),
  subject: z.string().min(1, 'Subject required'),
  body_html: z.string().min(1, 'Email body required'),
  cc: z.string().optional(),
  bcc: z.string().optional(),
  attachment_kind: z.enum(['ticket_pdf', 'ticket_link', 'none']),
})
export type EmailCompose = z.infer<typeof emailComposeSchema>

export const templateFieldSchema = z.object({
  id: z.string(),
  type: z.enum(['text', 'qr', 'photo']),
  placeholder: z.string(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  font_size: z.number().default(16),
  color: z.string().default('#111111'),
  align: z.enum(['left', 'center', 'right']).default('left'),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  font_family: z.enum(['helvetica', 'times', 'courier']).default('helvetica'),
})
export type TemplateField = z.infer<typeof templateFieldSchema>
