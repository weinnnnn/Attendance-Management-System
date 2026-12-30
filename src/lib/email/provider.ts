/**
 * Email provider abstraction. The active provider is chosen by configuration
 * (env var EMAIL_PROVIDER or the email job's provider column) — switching
 * providers never touches application code. Credentials come exclusively from
 * server-side environment variables.
 */
import type { Transporter } from 'nodemailer'

export interface OutgoingEmail {
  from_name: string
  from: string
  reply_to?: string
  to: string
  cc?: string[]
  bcc?: string[]
  subject: string
  html: string
  text?: string
  attachments?: { filename: string; content: Buffer; content_type: string }[]
}

export interface ProviderResult {
  ok: boolean
  providerMessageId?: string
  error?: string
  /** 'accepted' means the provider took the message — NOT confirmed delivery. */
  state: 'accepted' | 'failed'
}

export interface EmailProvider {
  readonly name: 'resend' | 'brevo' | 'smtp'
  send(msg: OutgoingEmail): Promise<ProviderResult>
}

// ------------------------------------------------------------------ Resend --
export class ResendProvider implements EmailProvider {
  readonly name = 'resend' as const
  constructor(private apiKey: string) {}

  async send(msg: OutgoingEmail): Promise<ProviderResult> {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${msg.from_name} <${msg.from}>`,
          to: [msg.to],
          ...(msg.cc?.length ? { cc: msg.cc } : {}),
          ...(msg.bcc?.length ? { bcc: msg.bcc } : {}),
          ...(msg.reply_to ? { reply_to: msg.reply_to } : {}),
          subject: msg.subject,
          html: msg.html,
          ...(msg.text ? { text: msg.text } : {}),
          ...(msg.attachments?.length
            ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })) }
            : {}),
        }),
      })
      const body = (await res.json()) as { id?: string; message?: string }
      if (!res.ok) return { ok: false, state: 'failed', error: body.message ?? `HTTP ${res.status}` }
      return { ok: true, state: 'accepted', providerMessageId: body.id }
    } catch (e) {
      return { ok: false, state: 'failed', error: e instanceof Error ? e.message : String(e) }
    }
  }
}

// ------------------------------------------------------------------- Brevo --
export class BrevoProvider implements EmailProvider {
  readonly name = 'brevo' as const
  constructor(private apiKey: string) {}

  async send(msg: OutgoingEmail): Promise<ProviderResult> {
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': this.apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: { name: msg.from_name, email: msg.from },
          to: [{ email: msg.to }],
          ...(msg.cc?.length ? { cc: msg.cc.map((email) => ({ email })) } : {}),
          ...(msg.bcc?.length ? { bcc: msg.bcc.map((email) => ({ email })) } : {}),
          subject: msg.subject,
          htmlContent: msg.html,
          ...(msg.text ? { textContent: msg.text } : {}),
          ...(msg.attachments?.length
            ? { attachment: msg.attachments.map((a) => ({ name: a.filename, content: a.content.toString('base64') })) }
            : {}),
        }),
      })
      const body = (await res.json()) as { messageId?: string; message?: string }
      if (!res.ok) return { ok: false, state: 'failed', error: body.message ?? `HTTP ${res.status}` }
      return { ok: true, state: 'accepted', providerMessageId: body.messageId }
    } catch (e) {
      return { ok: false, state: 'failed', error: e instanceof Error ? e.message : String(e) }
    }
  }
}

// -------------------------------------------------------------------- SMTP --
export class SmtpProvider implements EmailProvider {
  readonly name = 'smtp' as const
  private transporter: Transporter | null = null

  constructor(
    private host: string,
    private port: number,
    private user: string,
    private pass: string
  ) {}

  private async getTransporter(): Promise<Transporter> {
    if (!this.transporter) {
      const nodemailer = await import('nodemailer')
      this.transporter = nodemailer.createTransport({
        host: this.host,
        port: this.port,
        secure: this.port === 465,
        // without a timeout a black-holed SMTP connection hangs the whole
        // serverless worker until the platform kills it (logs stuck 'sending')
        connectionTimeout: 15_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
        auth: { user: this.user, pass: this.pass },
      })
    }
    return this.transporter
  }

  async send(msg: OutgoingEmail): Promise<ProviderResult> {
    try {
      const t = await this.getTransporter()
      const info = await t.sendMail({
        from: `"${msg.from_name}" <${msg.from}>`,
        to: msg.to,
        ...(msg.cc?.length ? { cc: msg.cc } : {}),
        ...(msg.bcc?.length ? { bcc: msg.bcc } : {}),
        ...(msg.reply_to ? { replyTo: msg.reply_to } : {}),
        subject: msg.subject,
        html: msg.html,
        ...(msg.text ? { text: msg.text } : {}),
        ...(msg.attachments?.length
          ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.content_type })) }
          : {}),
      })
      return { ok: true, state: 'accepted', providerMessageId: info.messageId }
    } catch (e) {
      return { ok: false, state: 'failed', error: e instanceof Error ? e.message : String(e) }
    }
  }
}

// -------------------------------------------------------------- resolution --
export function resolveProvider(provider: string): EmailProvider {
  switch (provider) {
    case 'brevo':
      if (!process.env.BREVO_API_KEY) throw new Error('BREVO_API_KEY not configured')
      return new BrevoProvider(process.env.BREVO_API_KEY)
    case 'smtp': {
      // fail fast with a precise message — the send API surfaces this to the
      // admin instead of queuing a job that can never go out
      const missing = (['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'] as const).find((k) => !process.env[k])
      if (missing) throw new Error(`${missing} not configured`)
      return new SmtpProvider(
        process.env.SMTP_HOST!,
        Number(process.env.SMTP_PORT ?? 587),
        process.env.SMTP_USER!,
        process.env.SMTP_PASS!
      )
    }
    case 'resend':
    default:
      if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY not configured')
      return new ResendProvider(process.env.RESEND_API_KEY)
  }
}
