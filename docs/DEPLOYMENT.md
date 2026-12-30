# Deployment & Configuration Guide (for non-DevOps users)

This guide takes QRTAMS from zero to a live application using **GitHub**,
**Supabase** and **Vercel**. Every step is explicit; nothing here assumes prior
server administration experience. Total time: about 45–60 minutes.

Secrets appear as placeholders (`<...>`). **Never commit real credentials to
GitHub** — they live only in Vercel/Supabase dashboards or your local
`.env.local` (which is git-ignored).

---

## 1. GitHub — source control

1. Sign in at github.com → **New repository** → name it e.g. `qr-ticketing-system`
   → keep it **Private** (it contains business logic; secrets stay out either way).
2. Connect your local copy:
   ```bash
   cd qr-ticketing-system
   git init
   git add -A
   git commit -m "QRTAMS initial release"
   git branch -M main
   git remote add origin https://github.com/<your-username>/qr-ticketing-system.git
   git push -u origin main
   ```
3. **Branch management:** develop on feature branches
   (`git switch -c feature/import-filter`), open Pull Requests into `main`, and
   merge after review. `main` is what deploys.
4. Verify `.gitignore` includes `.env*.local` (it does). Never force-add env files.

## 2. Supabase — database, auth, storage

1. supabase.com → **New project**. Choose a region near your participants
   (e.g. Singapore for the Philippines). Save the database password somewhere safe.
2. **Run migrations:** open **SQL Editor** → *New query* → paste the full contents of
   `supabase/migrations/0001_init.sql` → **Run**. Repeat for
   `0002_seed.sql` (development seed — optional, contains a sample event you can
   delete later).
   - CLI alternative: `supabase link --project-ref <ref>` then
     `supabase db push` with the files under `supabase/migrations/`.
3. **Verify RLS:** SQL Editor → `select tablename, rowsecurity from pg_tables
   where schemaname = 'public';` — every table must show `rowsecurity = true`.
4. **Authentication:** Authentication → Providers → Email is enabled by default.
   Under **URL Configuration**, set:
   - Site URL: `http://localhost:3000` (dev) — change to your domain at launch.
   - Redirect URLs: add `http://localhost:3000/auth/callback` and
     `https://yourdomain.com/auth/callback`.
5. **First administrator:** Authentication → Users → *Add user* (email + a strong
   temporary password). Copy the user's UUID, then in SQL Editor:
   ```sql
   insert into public.profiles (id, full_name) values ('<user-uuid>', 'Your Name');
   insert into public.user_roles (user_id, role)      values ('<user-uuid>', 'super_admin');
   ```
6. **Storage buckets** (`templates`, `imports`) are created by migration 0001 with
   their policies. Verify in Storage → both buckets exist.
7. **Environments:** create a second Supabase project for production when you go
   live (dev + prod pattern). Keep both sets of keys in different Vercel projects.

## 3. Vercel — hosting

1. vercel.com → **Add New → Project** → *Import* the GitHub repository.
2. Framework preset: **Next.js** (auto-detected). Build command/defaults: leave as is.
3. **Environment Variables** (Project → Settings → Environment Variables) — copy
   from `.env.example` and fill:
   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Settings → API → Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Settings → API → anon public key |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API → service_role (server-only) |
   | `NEXT_PUBLIC_APP_URL` | `https://<your-vercel-domain>` (or custom domain) |
   | `RESEND_API_KEY` **or** Brevo/SMTP vars | see §4 |
   | `EMAIL_WEBHOOK_SECRET` | long random string |
   | `CRON_SECRET` | long random string |
4. **Deploy.** The `vercel.json` in the repo registers the email-worker cron
   (`/api/email/process` every minute). Note: on Vercel's Hobby plan cron runs
   are limited to once per day — upgrade to Pro for per-minute bulk sending, or
   trigger the worker manually from the Email page.
5. **Custom domain:** Project → Settings → Domains → add `events.yourdomain.com`
   and follow the DNS instructions (a `CNAME` to `cname.vercel-dns.com`).
   Update `NEXT_PUBLIC_APP_URL` and Supabase Site URL accordingly.
6. **Verify the deployment** before announcing anything:
   - open the app, sign in with the admin user, create a test event,
   - confirm the scanning URL `/registration/<slug>` loads for a volunteer,
   - send a test email and check the email log status transitions.

## 4. Email provider

QRTAMS is provider-independent (`src/lib/email/provider.ts`). Set the
credentials of the provider(s) you want to use as Vercel environment variables,
then pick the active one in the app: **System settings → Email provider → Save →
Send test email**. Switching providers never requires a code change or redeploy
(the test email goes to the organization address and reports configuration
errors verbatim).

| Provider | Environment variables | Notes |
|---|---|---|
| Resend | `RESEND_API_KEY` | Without a verified domain, Resend's test mode delivers only to your own account address, from `onboarding@resend.dev`. |
| Brevo | `BREVO_API_KEY` | |
| SMTP | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Gmail works only with an App Password (Google Account → Security → 2-Step Verification → App passwords); the account password is rejected with `535-5.7.8`. Sending from Gmail is limited to ~500 recipients/day and the From address must be the Gmail address itself. |

Adding or changing a variable in Vercel requires a redeploy before the running
app sees it (Deployments → latest → ⋯ → Redeploy).

### a) Testing with a personal email first
1. Sign up at resend.com (free tier) → **API Keys** → create a key.
2. Set `RESEND_API_KEY` in Vercel. Use `onboarding@resend.dev` as `from_address`
   for your first test; Resend allows sending to your own account email.
3. Send a test from the event's **Email** page (one recipient) and check it arrives.

### b) Resend with your own domain (recommended)
1. Resend → **Domains** → add `yourdomain.com`.
2. Add the DNS records Resend shows (SPF/TXT, DKIM CNAMEs) at your DNS provider.
3. Wait for verification (usually minutes). Now send from `events@yourdomain.com`.

### c) Brevo
1. brevo.com → SMTP & API → API key. Set `BREVO_API_KEY` and change the provider
   to `brevo` in **Settings** (system settings) — the worker uses the job's
   provider, which follows the system setting.
2. Verify your sender under **Senders**; domain verification similar to Resend.

### d) SMTP (e.g. Gmail)
1. Gmail requires **2-Step Verification** then an **App Password**
   (Google Account → Security → App passwords). Do **not** use your normal
   account password; QRTAMS never asks for it.
2. Set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=<address>`,
   `SMTP_PASS=<16-char app password>`; provider = `smtp`.
3. For an organizational mailbox, request SMTP credentials/app-password from your
   IT office and use those values instead.

### e) Deliverability
- Webhooks: point Resend/Brevo delivery events to
  `https://yourdomain.com/api/email/webhook/<provider>` with header
  `x-webhook-secret: <EMAIL_WEBHOOK_SECRET>`. Provider "accepted" is **not**
  delivery — the log only turns *delivered* via webhook.
- Watch the email log: `sent → delivered` (or `failed`/`bounced` with reasons).

## 5. Production checklist

- [ ] Both Supabase migrations executed; RLS verified on all tables
- [ ] First super admin created; seed event deleted (production)
- [ ] All env vars set in Vercel; `NEXT_PUBLIC_APP_URL` matches the domain
- [ ] Supabase Site URL + redirect URLs point at the production domain
- [ ] Email provider verified with a test send to a real mailbox
- [ ] Email webhook configured and delivery status appears in the log
- [ ] Custom domain loads over HTTPS
- [ ] Volunteer devices: install the scanner as a PWA ("Add to Home Screen"),
      confirm camera permission, scan a test ticket online **and** offline
- [ ] Supabase backups: enable daily backups (Paid plan) or schedule
      `pg_dump` exports — attendance history is irreplaceable
