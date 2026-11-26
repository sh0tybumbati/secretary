# Hisho roadmap

Suggestions agreed to be implemented. Tick items off as they ship.

## Shipped alongside
- [x] Public demo mode + landing page + deploy files *(see docs/DEPLOY.md; ideas: guided tour overlay in the demo, demo analytics, a hosted multi-tenant product)*

## Features
- [x] Appointment reminders — templates, catch-up after downtime, C/X quick replies, reset on reschedule *(first pass)*
- [x] Business hours, holidays, per-service durations, buffer time, out-of-hours auto-reply *(ideas: per-staff/resource calendars, minimum notice and max-advance booking limits, recurring annual holidays, time zones)*
- [ ] Google / Outlook two-way calendar sync
- [ ] Multi-language replies (+ Japanese admin UI)
- [x] Daily digest to the owner (today's bookings, escalations, unanswered questions) *(ideas: weekly summary, evening recap, digest of bentos, skip closed days, WhatsApp template messages so it works outside the 24h window)*
- [x] Knowledge-base gap finder (unanswered questions → one-click KB entries) *(ideas: detect gaps from low-confidence answers, not only escalations; suggest KB rewrites when facts conflict; weekly 'top gaps' in the digest)*
- [x] WhatsApp quick-reply buttons / lists for time slots *(ideas: buttons on booking confirmations, 'Add to calendar' link, service picker from the services list, WhatsApp flows for the whole booking form)*
- [ ] Payments / deposits at booking
- [ ] Backup & export (JSON, CSV, scheduled backups)
- [ ] Safety rails (rate limits, spam filter, owner-approval mode for risky actions)

- [x] Bentos page — AI-made metric widgets *(first pass; ideas: drag-to-reorder, alerts when a metric crosses a threshold, custom date ranges)*

## UX
- [ ] Group sidebar: Inbox / Schedule / Knowledge / Insights & Setup
- [x] Escalation inbox with sidebar badge ("Needs you") *(ideas: SLA timers / overdue highlighting, snooze, takeover mode that pauses the bot for that customer)*
- [ ] First-run setup checklist
- [ ] Command palette (Ctrl/Cmd+K)
- [ ] Show tool-call chips in the test chat
- [ ] Per-conversation human-takeover toggle + typing indicator
- [ ] Drag-to-reschedule in the calendar (notifies customer)
- [ ] Light/dark themes; mobile layout check
