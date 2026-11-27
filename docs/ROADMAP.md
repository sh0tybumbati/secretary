# Hisho roadmap

Suggestions agreed to be implemented. Tick items off as they ship.

## Shipped alongside
- [x] Public demo mode + landing page + deploy files *(see docs/DEPLOY.md; ideas: guided tour overlay in the demo, demo analytics, a hosted multi-tenant product)*

## Features
- [x] Appointment reminders — templates, catch-up after downtime, C/X quick replies, reset on reschedule *(first pass)*
- [x] Business hours, holidays, per-service durations, buffer time, out-of-hours auto-reply *(ideas: per-staff/resource calendars, minimum notice and max-advance booking limits, recurring annual holidays, time zones)*
- [x] Calendar sync via iCal: a private subscription feed out to Google/Apple/Outlook, and your other calendar's busy time in *(no OAuth needed. Still open: true two-way sync — creating Hisho bookings from events, writing back changes — which needs Google/Microsoft API access; monthly/yearly repeating events only block their first date)*
- [x] Japanese admin UI — English⇄日本語 switch (Settings → Appearance, or the command palette); `public/i18n-ja.js` holds the phrases, machine-written: please have a native speaker review. Server-sent chips, long help texts and per-customer reply language are still English / not done.
- [x] Daily digest to the owner (today's bookings, escalations, unanswered questions) *(ideas: weekly summary, evening recap, digest of bentos, skip closed days, WhatsApp template messages so it works outside the 24h window)*
- [x] Knowledge-base gap finder (unanswered questions → one-click KB entries) *(ideas: detect gaps from low-confidence answers, not only escalations; suggest KB rewrites when facts conflict; weekly 'top gaps' in the digest)*
- [x] WhatsApp quick-reply buttons / lists for time slots *(ideas: buttons on booking confirmations, 'Add to calendar' link, service picker from the services list, WhatsApp flows for the whole booking form)*
- [ ] Payments / deposits at booking
- [x] Backup & export (JSON, CSV, scheduled backups) *(ideas: encrypted backups, off-site copy to cloud storage, per-customer data export/delete for privacy requests)*
- [x] Safety rails: rate limits, flood/spam filter, daily AI cap, block list, and an opt-in owner-approval mode for the AI's cancellations and reschedules *(approval for new bookings already exists as 'Auto-confirm bookings' off; ideas: approval only for bookings inside the cancellation window, auto-approve rules)*

- [x] Bentos page — AI-made metric widgets *(first pass; ideas: drag-to-reorder, alerts when a metric crosses a threshold, custom date ranges)*

## UX
- [x] Group sidebar: Inbox / Assistant / Business / Insights, Settings pinned at the bottom
- [x] Escalation inbox with sidebar badge ("Needs you") *(ideas: SLA timers / overdue highlighting, snooze, takeover mode that pauses the bot for that customer)*
- [x] First-run setup checklist *(ideas: a "go live" step that sends a test WhatsApp message to your phone, one-click sample data for a trial run)*
- [x] Command palette (Ctrl/Cmd+K) *(ideas: more actions like "mark escalation handled", natural-language commands routed through Boss Chat, search chat history)*
- [x] Show tool-call chips in the test chat *(also in Boss Chat; ideas: click a chip to open the booking / bento / gap it refers to)*
- [x] Per-conversation human-takeover toggle *(auto-resumes if you go quiet; the WhatsApp "typing…" indicator is still open — it needs verifying against Meta's current API before building)*
- [x] Drag-to-reschedule in the calendar (notifies customer) *(mouse only for now — on touch screens use the appointment's edit window; ideas: resize a block to change a booking's length, undo toast, drag between staff columns)*
- [x] Light theme *(Auto / Light / Dark; the landing page is still dark-only)*
- [x] Phone polish: 40px tap targets, Accounts as cards, calendar opens on the day view with a dot month, swipe between days, grids start at opening time *(ideas: pull-to-refresh, a bottom tab bar instead of the icon rail, installable PWA)*

- [x] Static demo for GitHub Pages (`site/demo/`, built in CI — see docs/DEPLOY.md §1b)
