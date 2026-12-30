'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Camera, CameraOff, Flashlight, FlashlightOff, Wifi, WifiOff,
  Search, CheckCircle2, XCircle, Clock, AlertTriangle, History,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form'
import { Badge } from '@/components/ui/primitives'
import {
  createIndexedDbStore, newTxId, getDeviceId,
  type QueuedScan, type QueueStore,
} from '@/lib/offline-queue'
import { formatDuration } from '@/lib/attendance'

export interface RosterEntry {
  registration_id: string
  registration_number: string
  full_name: string
  token: string
  current_state: 'not_arrived' | 'timed_in' | 'timed_out'
}

interface ScanEvent {
  id: string
  name: string
  slug: string
  venue: string
  timezone: string
  cooldownSeconds: number
}

type ScanResult = {
  kind: 'success' | 'error' | 'warning'
  title: string
  lines: string[]
}

const ROSTER_KEY = 'qrtams_roster'
const STATE_KEY = 'qrtams_states'

export function ScannerApp({
  event,
  volunteerLabel,
  canCorrect,
  roster,
}: {
  event: ScanEvent
  volunteerLabel: string
  canCorrect: boolean
  roster: RosterEntry[]
}) {
  const [online, setOnline] = useState(true)
  const [scanning, setScanning] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [torchOn, setTorchOn] = useState(false)
  const [result, setResult] = useState<ScanResult | null>(null)
  const [pendingCount, setPendingCount] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [history, setHistory] = useState<QueuedScan[]>([])
  const [manualQuery, setManualQuery] = useState('')
  const [stats, setStats] = useState({ timedIn: 0, total: roster.length })

  const queueRef = useRef<QueueStore | null>(null)
  const deviceRef = useRef<string>('')
  const lastScanRef = useRef<{ token: string; at: number }>({ token: '', at: 0 })
  const inFrameRef = useRef({ token: '', at: 0 })
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const controlsRef = useRef<{ stop: () => void; switchTorch?: (on: boolean) => Promise<void> } | null>(null)
  const rosterRef = useRef(roster)

  // ---------------------------------------------------------------- storage --
  useEffect(() => {
    // register the offline app shell from the scanner page itself — volunteers
    // often deep-link straight to /registration/<slug>, bypassing /volunteer
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    }
    queueRef.current = createIndexedDbStore()
    // cache roster for offline validation (minimum data: token, name, reg no, state)
    try {
      localStorage.setItem(ROSTER_KEY, JSON.stringify(roster))
      const states: Record<string, string> = {}
      for (const r of roster) states[r.registration_id] = r.current_state
      localStorage.setItem(STATE_KEY, JSON.stringify(states))
      queueMicrotask(() =>
        setStats({ timedIn: Object.values(states).filter((s) => s === 'timed_in').length, total: roster.length })
      )
    } catch { /* storage full — offline validation degrades gracefully */ }
    queueRef.current.all().then((all) => {
      setHistory(all.slice(-30).reverse())
      setPendingCount(all.filter((x) => x.status === 'pending').length)
    })
    getDeviceId().then((id) => { deviceRef.current = id })
  }, [roster])

  // ------------------------------------------------------------ connectivity --
  const syncNow = useCallback(async () => {
    const queue = queueRef.current
    if (!queue) return
    setSyncing(true)
    try {
      const pending = await queue.pending()
      if (!pending.length) { setSyncing(false); return }
      const res = await fetch('/api/scan/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event_id: event.id,
          device_id: deviceRef.current,
          items: pending,
        }),
      })
      const json = (await res.json()) as {
        results?: { client_tx_id: string; status: string; scan_type?: string; participant_name?: string; message?: string }[]
        error?: string
      }
      if (json.error) { setSyncing(false); return }
      // apply authoritative outcomes
      const states = JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}') as Record<string, string>
      const byToken = new Map(rosterRef.current.map((r) => [r.token, r]))
      for (const r of json.results ?? []) {
        const item = pending.find((p) => p.client_tx_id === r.client_tx_id)
        if (!item) continue
        const statusMap: Record<string, QueuedScan['status']> = {
          ok: 'synced', duplicate: 'synced', conflict: 'conflict', rejected: 'rejected',
        }
        await queue.update(r.client_tx_id, {
          status: statusMap[r.status] ?? 'rejected',
          participant_name: r.participant_name ?? item.participant_name,
          message: r.message ?? item.message,
        })
        // update cached state for tokens confirmed synced
        if (r.status === 'ok' && item.token) {
          const entry = byToken.get(item.token)
          if (entry) states[entry.registration_id] = r.scan_type === 'time_in' ? 'timed_in' : 'timed_out'
        }
      }
      localStorage.setItem(STATE_KEY, JSON.stringify(states))
      setStats({ timedIn: Object.values(states).filter((s) => s === 'timed_in').length, total: rosterRef.current.length })
      const all = await queue.all()
      setHistory(all.slice(-30).reverse())
      setPendingCount(all.filter((x) => x.status === 'pending').length)
    } finally {
      setSyncing(false)
    }
  }, [event.id])

  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  // auto-sync when back online
  useEffect(() => {
    if (online) void syncNow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online])

  // -------------------------------------------------------------- scan logic --
  const processToken = useCallback(async (token: string) => {
    const queue = queueRef.current
    if (!queue) return
    const now = Date.now()
    // cooldown prevents camera double-detect of the same code (configurable per event)
    if (lastScanRef.current.token === token && now - lastScanRef.current.at < event.cooldownSeconds * 1000) return
    lastScanRef.current = { token, at: now }

    const entry = rosterRef.current.find((r) => r.token === token)
    const states = JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}') as Record<string, string>
    const provisionalType = entry && states[entry.registration_id] === 'timed_in' ? 'time_out' : 'time_in'

    const show = (r: ScanResult) => setResult(r)

    const okResult = (scanType: 'time_in' | 'time_out', name: string, accumulated: number): ScanResult => ({
      kind: 'success',
      title: scanType === 'time_in' ? 'TIME IN SUCCESSFUL' : 'TIME OUT SUCCESSFUL',
      lines: [
        `Participant: ${name}`,
        `Time: ${new Intl.DateTimeFormat('en-PH', { timeZone: event.timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date())}`,
        scanType === 'time_out' ? `Current accumulated attendance: ${formatDuration(accumulated)}` : `Volunteer: ${volunteerLabel}`,
      ],
    })

    // offline: queue locally, validate against cached roster (provisional)
    if (!navigator.onLine) {
      if (!entry) {
        show({ kind: 'error', title: 'INVALID QR CODE', lines: ['Not on this event roster (offline). Reconnect to validate.'] })
        return
      }
      const tx: QueuedScan = {
        client_tx_id: newTxId(),
        token,
        scan_type: provisionalType,
        scanned_at: new Date().toISOString(),
        status: 'pending',
        participant_name: entry.full_name,
        message: 'Pending synchronization — not yet globally verified',
      }
      await queue.add(tx)
      states[entry.registration_id] = provisionalType === 'time_in' ? 'timed_in' : 'timed_out'
      localStorage.setItem(STATE_KEY, JSON.stringify(states))
      setStats({ timedIn: Object.values(states).filter((s) => s === 'timed_in').length, total: rosterRef.current.length })
      setPendingCount((c) => c + 1)
      setHistory((h) => [tx, ...h].slice(0, 30))
      show({
        kind: 'warning',
        title: provisionalType === 'time_in' ? 'TIME IN RECORDED (OFFLINE)' : 'TIME OUT RECORDED (OFFLINE)',
        lines: [`Participant: ${entry.full_name}`, 'Pending synchronization — will sync when internet returns'],
      })
      return
    }

    // online: server is authoritative
    const res = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, event_id: event.id, device_id: deviceRef.current }),
    })
    const json = (await res.json()) as {
      status: string; scan_type?: string; participant_name?: string
      accumulated_minutes?: number; message?: string
    }

    switch (json.status) {
      case 'ok':
        if (entry) {
          states[entry.registration_id] = json.scan_type === 'time_in' ? 'timed_in' : 'timed_out'
          localStorage.setItem(STATE_KEY, JSON.stringify(states))
          setStats({ timedIn: Object.values(states).filter((s) => s === 'timed_in').length, total: rosterRef.current.length })
        }
        show(okResult(json.scan_type as 'time_in' | 'time_out', json.participant_name ?? '', json.accumulated_minutes ?? 0))
        {
          const tx: QueuedScan = {
            client_tx_id: newTxId(), token, scan_type: json.scan_type as 'time_in' | 'time_out',
            scanned_at: new Date().toISOString(), status: 'synced',
            participant_name: json.participant_name, message: '',
          }
          await queue.add(tx)
          setHistory((h) => [tx, ...h].slice(0, 30))
        }
        break
      case 'cooldown':
        show({ kind: 'warning', title: 'RECENTLY SCANNED', lines: [json.message ?? 'Please wait before scanning again'] })
        break
      case 'conflict':
        show({
          kind: 'warning',
          title: 'ATTENDANCE CONFLICT',
          lines: ['Offline records disagree with server state.', 'Flagged for administrator review — attendance not updated.'],
        })
        break
      case 'revoked':
        show({ kind: 'error', title: 'TICKET REVOKED', lines: [json.message ?? 'This ticket has been revoked'] })
        break
      case 'wrong_event':
        show({ kind: 'error', title: 'WRONG EVENT', lines: ['This ticket belongs to a different event'] })
        break
      case 'invalid_qr':
        show({ kind: 'error', title: 'INVALID QR CODE', lines: [json.message ?? 'Code not recognized'] })
        break
      case 'registration_not_found':
        show({ kind: 'error', title: 'REGISTRATION NOT FOUND', lines: [json.message ?? ''] })
        break
      default:
        show({ kind: 'error', title: 'SCAN FAILED', lines: [json.message ?? 'Unexpected error'] })
    }
  }, [event.cooldownSeconds, event.id, event.timezone, volunteerLabel])

  // ----------------------------------------------------------------- camera --
  const startCamera = useCallback(async () => {
    setCameraError(null)
    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser')
      const reader = new BrowserMultiFormatReader()
      const videoEl = videoRef.current
      if (!videoEl) return setCameraError('Video element not ready — try again.')
      const controls = await reader.decodeFromVideoDevice(undefined, videoEl, (result) => {
        if (!result) return
        const text = result.getText()
        // While a code stays in frame the decoder reports it many times a
        // second. Treat a report as a NEW scan only when it is a different
        // code, or when no code was decoded for a moment (the previous one
        // left the frame) — otherwise a ticket held in front of the camera
        // times itself out a few seconds after it was timed in.
        const now = Date.now()
        const sameCode = inFrameRef.current.token === text
        const gap = now - inFrameRef.current.at
        inFrameRef.current = { token: text, at: now }
        if (sameCode && gap < 800) return
        void processToken(text)
      })
      controlsRef.current = {
        stop: () => controls.stop(),
        switchTorch: async (on: boolean) => {
          try {
            await (controls as unknown as { switchTorch?: (on: boolean) => Promise<void> }).switchTorch?.(on)
          } catch { /* torch unsupported on this device */ }
        },
      }
      setScanning(true)
    } catch (e) {
      setCameraError(
        e instanceof Error && e.name === 'NotAllowedError'
          ? 'Camera permission denied. Grant access in your browser settings to scan.'
          : 'Could not start the camera. Use manual lookup below.'
      )
    }
  }, [processToken])

  const stopCamera = useCallback(() => {
    controlsRef.current?.stop()
    controlsRef.current = null
    setScanning(false)
    setTorchOn(false)
  }, [])

  useEffect(() => () => controlsRef.current?.stop(), [])

  async function toggleTorch() {
    await controlsRef.current?.switchTorch?.(!torchOn)
    setTorchOn((t) => !t)
  }

  function manualLookup() {
    const q = manualQuery.trim().toLowerCase()
    if (!q) return
    const entry = rosterRef.current.find(
      (r) => r.registration_number.toLowerCase() === q || r.full_name.toLowerCase().includes(q)
    )
    if (!entry) {
      setResult({ kind: 'error', title: 'NOT FOUND', lines: ['No participant matches that name or registration number'] })
      return
    }
    void processToken(entry.token)
    setManualQuery('')
  }

  const tzTime = () =>
    new Intl.DateTimeFormat('en-PH', { timeZone: event.timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date())

  const resultTone =
    result?.kind === 'success' ? 'border-[var(--success)]' : result?.kind === 'warning' ? 'border-[var(--warning)]' : 'border-[var(--danger)]'

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-4 p-4">
      {/* header */}
      <header className="glass p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">{event.name}</h1>
            <p className="text-sm text-[var(--muted-foreground)]">{event.venue}</p>
          </div>
          <Badge tone={online ? 'success' : 'warning'}>
            {online ? <Wifi className="mr-1 inline h-3 w-3" aria-hidden /> : <WifiOff className="mr-1 inline h-3 w-3" aria-hidden />}
            {online ? 'Online' : 'Offline'}
          </Badge>
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted-foreground)]">
          <span>Volunteer: {volunteerLabel}</span>
          <span aria-live="polite">Currently timed in: {stats.timedIn} / {stats.total}</span>
          {pendingCount > 0 ? (
            <button type="button" onClick={syncNow} className="text-[var(--primary)] underline-offset-4 hover:underline">
              {pendingCount} pending sync {syncing ? '(syncing…)' : '(tap to sync)'}
            </button>
          ) : (
            <span>All transactions synced</span>
          )}
        </p>
      </header>

      {/* scanner */}
      <section className="glass p-4" aria-label="QR scanner">
        <div className="relative overflow-hidden rounded-xl bg-black" style={{ aspectRatio: '4 / 3' }}>
          <video
            ref={videoRef}
            id="qr-video"
            playsInline
            muted
            className="h-full w-full object-cover"
            aria-label="Camera preview"
          />
          {!scanning ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-white">
              <CameraOff className="h-8 w-8" aria-hidden />
            </div>
          ) : null}
          {/* scanning frame guide */}
          {scanning ? (
            <div className="pointer-events-none absolute inset-x-10 inset-y-8 rounded-2xl border-2 border-white/70" aria-hidden />
          ) : null}
        </div>
        <p className="sr-only" aria-live="polite">{result ? `${result.title}. ${result.lines.join('. ')}` : ''}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {!scanning ? (
            <Button onClick={startCamera} className="flex-1">
              <Camera className="h-4 w-4" aria-hidden /> Start camera
            </Button>
          ) : (
            <>
              <Button variant="danger" onClick={stopCamera} className="flex-1">
                <CameraOff className="h-4 w-4" aria-hidden /> Stop camera
              </Button>
              <Button variant="secondary" onClick={toggleTorch} aria-label="Toggle flashlight">
                {torchOn ? <FlashlightOff className="h-4 w-4" aria-hidden /> : <Flashlight className="h-4 w-4" aria-hidden />}
              </Button>
            </>
          )}
        </div>
        {cameraError ? (
          <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{cameraError}</p>
        ) : null}

        {/* result */}
        {result ? (
          <div className={`mt-3 rounded-xl border-2 p-4 ${resultTone}`} role="status">
            <p className="flex items-center gap-2 font-semibold">
              {result.kind === 'success' ? <CheckCircle2 className="h-5 w-5 text-[var(--success)]" aria-hidden />
                : result.kind === 'warning' ? <AlertTriangle className="h-5 w-5 text-[var(--warning)]" aria-hidden />
                : <XCircle className="h-5 w-5 text-[var(--danger)]" aria-hidden />}
              {result.title}
            </p>
            {result.lines.filter(Boolean).map((line, i) => (
              <p key={i} className="mt-1 text-sm text-[var(--muted-foreground)]">{line}</p>
            ))}
          </div>
        ) : null}
      </section>

      {/* manual lookup */}
      <section className="glass p-4" aria-label="Manual ticket lookup">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Search className="h-4 w-4" aria-hidden /> Manual lookup
        </h2>
        <div className="flex gap-2">
          <Input
            value={manualQuery}
            onChange={(e) => setManualQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && manualLookup()}
            placeholder="Registration number or participant name"
            aria-label="Registration number or participant name"
          />
          <Button onClick={manualLookup}>Look up</Button>
        </div>
        <p className="mt-2 text-xs text-[var(--muted-foreground)]">
          Lookup marks attendance the same as a scan (cooldown applies).
        </p>
      </section>

      {/* history */}
      <section className="glass p-4" aria-label="Scan history">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <History className="h-4 w-4" aria-hidden /> Recent scans on this device
        </h2>
        {history.length === 0 ? (
          <p className="text-sm text-[var(--muted-foreground)]">No scans yet.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {history.map((h) => (
              <li key={h.client_tx_id} className="flex items-center justify-between gap-2 rounded-lg border border-[rgb(var(--border))] px-3 py-2">
                <span className="flex min-w-0 items-center gap-2">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden />
                  <span className="truncate">{h.participant_name ?? 'Unknown'}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-[var(--muted-foreground)]">{h.scan_type === 'time_in' ? 'IN' : 'OUT'}</span>
                  <Badge tone={h.status === 'synced' ? 'success' : h.status === 'pending' ? 'warning' : h.status === 'conflict' ? 'danger' : 'default'}>
                    {h.status === 'synced' ? 'synced' : h.status === 'pending' ? 'pending' : h.status}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
        {canCorrect ? (
          <p className="mt-3 text-xs text-[var(--muted-foreground)]">
            Attendance corrections are managed by administrators in the event dashboard.
          </p>
        ) : null}
      </section>

      <div className="flex items-center justify-between px-2 pb-4 text-xs text-[var(--muted-foreground)]">
        <span>Current time: {tzTime()} ({event.timezone})</span>
        <Link href="/volunteer" className="text-[var(--primary)] underline-offset-4 hover:underline">My events</Link>
      </div>
    </main>
  )
}
