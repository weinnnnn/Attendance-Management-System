# Accessibility — measures taken and evaluation status

Frameworks referenced per prompt §19: **WCAG 2.2 AA**, Nielsen Norman 10
heuristics, ISO 9241-210, UTAUT. These are principles applied, not
certifications claimed.

## Implemented measures

**WCAG 2.2 AA targeted**
- Color contrast: light/dark token pairs chosen for ≥ 4.5:1 body text (blue #0a84ff reserved for large text/controls with white foreground, dark mode variant brightened).
- Visible focus: global `:focus-visible` outline (2px, offset 2px) on all interactive elements.
- Keyboard: all dialogs implement focus trap, ESC close, focus restoration; navigation is standard links/buttons.
- Semantic HTML: landmarks (`nav`, `main`, `header`), table `scope="col"` headers, `<label>` on every input, `aria-current` for nav, `role="alert"`/`role="status"` for errors and async results, `aria-live` region for scan results.
- Touch targets: ≥ 44px on small screens (`min-h-[44px] sm:min-h-0`).
- Reduced motion: `prefers-reduced-motion` resets all transitions/animations.
- Dialogs: `aria-modal`, labelled by title; skip-to-content link in admin shell.
- The scanner shows large text result banners AND an `aria-live` announcement, so screen-reader users get time-in/time-out feedback.

**Nielsen heuristics applied**
1. Visibility of status — online/offline badge, pending-sync counter, per-scan outcome banners.
2. Match with real world — "Time in / Time out", not internal jargon.
3. User control — cancel corrections, stop camera, manual sync button.
4. Consistency — one design system (glass tokens) across modules.
5. Error prevention — import preview before commit, confirmation gates, cooldown against double scans.
6. Recognition — dropdowns of placeholders instead of free-typing codes.
7. Flexibility — manual lookup when camera fails.
8. Minimalist design — primary actions singular per view.
9. Error recovery — explicit messages with reasons (e.g. duplicate import rows keep their error text).
10. Help — hints under fields and footer guidance on scanner.

**ISO 9241-210 / UTAUT considerations** — documented in ARCHITECTURE §9 (roles),
scanner optimized for the primary task (fast scan → clear feedback), effort
expectancy minimized by the volunteer flow being two taps from login.

## Evaluation status — honest limits

**Not yet performed** (requires browsers/screens I don't have here):
- WAVE and Lighthouse audits against the running site.
- Screen-reader passes (NVDA/VoiceOver) on the scanner and import wizard.
- Keyboard-only walkthrough of the full admin flow.

The scanner result colors (success green / warning amber / danger red) pair with
text + icons so they do not rely on color alone, but contrast should be
re-verified with a WAVE pass after deployment and any failures fixed and
recorded in this file. This is the first follow-up task for QA (prompt §19
explicitly forbids claiming compliance without testing — so none is claimed).
