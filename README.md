# Hisho 秘書 — WhatsApp AI Secretary Setup Guide

(*Hisho* — 秘書 — is Japanese for "secretary".) An AI secretary for WhatsApp. The bot answers customers, checks real availability,
and **books, reschedules, and cancels appointments via LLM tool-calling** —
working across local (LM Studio) and cloud providers (OpenAI, Anthropic, Gemini,
NVIDIA), with a prompted JSON-action fallback for models without native tools.
Owners manage the knowledge base and instructions through a separate chat channel.

> **All settings and data live in one file — `secretary.json`** — created in the app's
> folder on first run. Back it up or move it to migrate everything. (Upgrading from an
> older version? Your existing `.env` and `*.json`/`*.md` files are imported automatically
> on first run; the originals are kept as `*.bak`.)

## Run fully offline (local LLM, no cloud, no WhatsApp)

You can run Hisho entirely on your own machine — no API keys, nothing leaves your
computer — using a local model and the built-in **Test Customer**:

1. Install **LM Studio**, load a chat model, and start its local server (port 1234).
2. Start Hisho (`node index.js` or the desktop app) and open the admin page.
3. In **Settings**, set provider to **local** and leave the WhatsApp fields blank.
   The status indicator reads **"running · local"**.
4. Use the **Test Customer** page to chat with and test your bot offline.

To go live on WhatsApp later, fill in the WhatsApp fields (the indicator becomes
**"live"**) and follow the steps below.

## Daily digest

Turn on **Settings → Daily digest** and Hisho WhatsApps your Owner Phone each morning:

- today's bookings (with expected revenue, ⏳ pending and ✅ customer-confirmed marks)
- what needs you: waiting escalations, bookings to confirm, unanswered Knowledge Base questions
- yesterday's recap (messages, new bookings, cancellations, no-shows, average rating)
- tomorrow at a glance, including closures and holidays

It's sent once a day at your chosen time; if the app was off then, it goes out on startup (up to 6 hours late,
never a day late). **Preview now** shows exactly what it would say, and **Send me one now** delivers a test
without affecting the schedule. You can also tell Boss Chat: "send me a digest at 7:30".

> WhatsApp only lets a business message you freely if you've messaged the business number in the last 24 hours
> (a Meta rule that also affects escalation alerts). If the digest doesn't arrive, message the number once, or use Preview.

## Hours, holidays & durations

**Settings → Hours & holidays** replaces the old free-text hours (which still seed it on first run):

- **Weekly hours** per day, with an optional second shift (lunch break). Days with no hours are closed.
- **Holidays & closures:** a date or range, closed all day or with special hours. Saving warns about existing bookings that fall inside.
- **Service durations + buffer:** a 90-minute colour blocks 90 minutes, and a buffer keeps a gap after every appointment.
- **Out-of-hours messages:** *AI knows you're closed* (default), a one-time *auto-reply* per closure (`{next_open}` is filled in), or nothing special.

The bot only offers — and now only *books* — times that fit all of this; invented or off-hours times are rejected.
You can also just tell Boss Chat: "we're closed Dec 24–26", "Saturdays are 10 to 2 now", "colour takes 90 minutes".

## Online demo & landing page

- **`site/`** is the marketing page for hisho.ai — static HTML, no build step (preview it with any static server).
- **`DEMO_MODE=true`** runs a public demo: each visitor gets an isolated sandbox of a fictional salon with a scripted assistant,
  read-only settings, WhatsApp disabled, and nothing saved. Try it locally: `DEMO_MODE=true node index.js`.
- **`web-demo/`** builds a **server-less version of that demo for GitHub Pages**: `node web-demo/build.mjs` bundles the real server
  code (in `DEMO_MODE`) for the browser into `site/demo/`, with small stand-ins for Express and Node built-ins, and the admin UI talks
  to it in-page instead of over HTTP. The Pages workflow runs this build on every deploy; the live demo is at `/demo/` on the Pages site.
  Everything lives in the visitor's tab, so reloading the page starts over.
  Visitors can also switch on **real AI in the browser** (the "Real AI" button): Llama 3.1 8B or Llama 3.2 3B is downloaded once and runs
  on their own GPU through WebGPU, so nothing leaves the device and there is no API bill. The model choice and the prompt tuning behind it
  are in `web-demo/bench/RESULTS.md`.
- **`ADMIN_PASSWORD`** protects the dashboard if you host a real instance online.
- A `Dockerfile`, `fly.toml` and a step-by-step guide are in **[docs/DEPLOY.md](docs/DEPLOY.md)**.

## Appointment reminders

Hisho messages customers automatically (Settings → Automation / Reminder messages):

- **24h and 1h reminders**, each with an editable template (`{name} {service} {date} {time} {location} {business}`).
- **Catch-up:** if the app was offline at the exact moment, the reminder is still sent when it comes back (unless the appointment is too close).
- **No pointless pings:** bookings made inside a reminder window skip it; pending, cancelled and no-show bookings are never reminded.
- **Quick replies:** a customer replying just **C** confirms and **X** cancels; the owner is alerted on cancellations. Toggle with *Reply C / X to reminders*.
- **Rescheduling** (by the customer or in the dashboard) resets reminders for the new time.

## Tap-to-reply buttons

With **Settings → Tap-to-reply buttons** on (default), WhatsApp shows tappable options instead of making customers type:

- **Time slots:** the bot offers a list of open times (up to 10, spread across the day) for one date — the customer taps one and the bot
  confirms and books. Durations, hours and holidays are respected.
- **Choices:** short either/or questions ("Haircut / Beard trim / Both") appear as buttons, or a list for more options.
- **Reminders:** the 24h reminder carries **✅ Confirm · 🔄 Reschedule · ❌ Cancel**. Confirm/Cancel update the booking and alert you on cancellations;
  Reschedule hands the customer to the bot to pick a new time.
- **Ratings:** the post-visit follow-up is a 1–5 ⭐ list.

Customers can always type instead. If WhatsApp refuses a button message, a numbered text version is sent so nothing is lost.
The **Test Customer** page renders the same buttons so you can try the flow offline.

## Knowledge gaps

When the bot can't answer a factual question it escalates, and the question lands in **Knowledge Base → Knowledge gaps**:

- It records the **customer's actual words** (not just the bot's note) and **merges repeats** — "is there parking?" and
  "do you have parking nearby" become one item, "asked 3× · 2 customers", ranked most-asked first.
- **Complaints** (upset customers, refunds) are escalated to your *Needs you* inbox but kept out of this list — they aren't missing knowledge.
- **Learns from your replies:** if you already answered the customer (from *Needs you* or the Activity feed), the gap shows
  "💡 You already answered this" — one click drafts a clean KB entry from your reply (AI-tidied when a model is available) for you to edit and save.
- Ask Boss Chat "what couldn't you answer this week?" or "add the parking answer" — it can list and resolve gaps for you.

## On a phone or tablet

The dashboard works on a phone (open it from the same network, or through your tunnel): the sidebar becomes an icon rail, every button and field is at least 40 px for fingers, and the Needs-you inbox, Test Customer and Settings are single-column.
The **Calendar** opens on the day view, **swipe** left/right to change day, tap **Month** for a dot calendar (green = booked by the AI, blue = added by you, red = no-show, grey = cancelled, orange = pending) and tap a day to open it.
**Accounts** is a list of tappable customer cards. On any screen the time grid opens at your opening hour instead of midnight. (Dragging bookings needs a mouse; on a touch screen tap a booking to edit it.)

## Calendar sync (Google, Apple, Outlook)

**Settings → Calendar sync** connects Hisho to the calendar you already use — with plain iCal links, so there's no sign-in or developer account involved:

- **Bookings → your calendar.** Copy the private subscription link into Google Calendar (*Other calendars → From URL*), Apple Calendar (*New Calendar Subscription*) or Outlook (*Subscribe from web*).
  Every booking shows up with its real length and moves or disappears when you change it in Hisho (calendar apps refresh every so often — Google can take hours). Cancelled bookings are left out. The link contains a secret, so treat it like a password; **Make a new link** revokes the old one.
- **Your calendar → busy time.** Paste your calendar's private iCal address (Google: *Settings → your calendar → Integrate calendar → Secret address in iCal format*) and Hisho syncs it every 30 minutes. Times you're busy elsewhere are never offered or booked,
  the calendar shows them as hatched blocks, and dragging a booking onto one warns you. "Free" and cancelled events are ignored; daily and weekly repeats are expanded.
- **Honest limits:** monthly/yearly repeating events only block their first date (the panel tells you when that applies); events in other time zones are read at their own clock time; and Google/Outlook can only fetch your feed if Hisho is reachable online (the Cloudflare tunnel from the setup guide works) — Apple Calendar or Thunderbird on the same network can use it directly.
- Safety: the importer refuses addresses on your own computer or private network, follows at most 3 redirects, and reads at most 5 MB. The imported calendar address is treated as a secret in backups.

## Safety rails

Anyone with your WhatsApp number can message it, and every message can cost an AI reply. **Settings → Safety** (on by default) keeps that in check:

- **Flood control** — a customer who sends more than N messages in a few minutes (default 15 in 5), or the same message over and over, gets one polite "I'm pausing for a few minutes" note, then is ignored quietly until the window passes. It lands in **Needs you** so a human can look; nobody else is affected.
- **Daily AI limit** — a cap on AI replies per day (default 1,000; 0 = no cap). Past it, customers get a "we're very busy" note, their messages wait in Needs you, and the AI isn't called — so a spike or a loop can't turn into a surprise bill.
- **Long messages** are shortened before the AI reads them (your chat log keeps the full text).
- **Block list** — 🚫 Block on any inbox item (or add a number in Settings). Blocked numbers are ignored completely: no reply, no AI call, no record. Unblock any time.
- Reminder buttons, ratings and conversations you've taken over are never throttled, and today's counts are shown right in the panel.
- **Approval mode (opt-in)** — turn on *Ask me before the AI changes a booking* and, when a customer asks the AI to cancel or move an appointment, it tells them it has **asked the team** (and that nothing has changed yet).
  The request appears at the top of **Needs you** as an approval card — old time struck through, the new one beside it — with **Approve** and **Decline** and an optional note to the customer; they're messaged either way.
  Approving re-checks the slot at that moment (you're warned if it has since been taken or clashes with your other calendar, and can still "Approve anyway"), a reschedule restarts the booking's reminders, and a request for a booking that has since changed is closed gracefully.
  Replying to the customer in chat never decides a request, and a decision is final. Pending requests also show in the morning digest. Off by default; the demo runs with it on.

## Backup, restore & export

Everything Hisho knows lives in one file, so **Settings → Data & backup** makes it easy to protect:

- **Automatic backups** — a copy is saved once a day to a `backups` folder next to your data file (the last 14 are kept; change it in the same panel). Backups made on your own computer include your API keys, since they sit right beside the data file that already holds them.
- **Download backup** — one JSON file you can keep or move to another computer. API keys and tokens are **left out unless you tick the box**.
- **Restore** — pick a backup file (or one from the list). You'll see what's in it next to what you have now, and a **safety copy of your current data is saved first**, so a wrong restore can be undone. Backups that fail validation (wrong file, corrupted, from a newer version) are refused before anything is touched. Keys already on this computer are kept if the backup has none.
- **Spreadsheet exports** — Customers, Appointments, Payments and Feedback as CSV (Excel-friendly UTF-8). Cells that start with `=`, `+`, `-` or `@` are neutralised so a customer named `=HYPERLINK(…)` can't run in your spreadsheet.

Also in the command palette: *Download a backup*, *Backups & restore*, *Export customers (CSV)*.

## Light & dark themes

**Settings → Appearance** (or the ◐ button under the logo, or Ctrl/⌘ K → "Switch theme") picks **Auto**, **Light** or **Dark**. Auto follows your device's setting and
changes with it. The choice is remembered in this browser and applied before the page paints, so there's no flash. Both themes were checked
against WCAG contrast guidelines for body text.

## Drag to reschedule

In the **Calendar**, drag an appointment to a new day (month view) or a new day *and time* (week/day views — a dashed ghost shows where it will land,
snapped to 15 minutes). A confirmation window then shows the change, **warns** about anything odd (closed day or holiday, outside opening hours, overlapping another booking,
in the past — you can still "Move anyway"), and offers a ready-to-send note to the customer that you can edit or untick.

- The booking's reminders start over for the new time and any customer confirmation is cleared.
- Hatched areas show when you're closed; appointment blocks are as tall as the service takes.
- Cancelled and no-show bookings can't be dragged. Drag-and-drop needs a mouse; on a touch screen use the appointment's edit window.

## Taking over a conversation

Want to handle a customer yourself? Press **⏸ Take over** on their card in **Needs you** (or on their page in **Accounts**).
Hisho stays silent for that customer: their messages are kept and put at the top of your inbox, and you get one WhatsApp alert per
waiting item (not one per message). Reply from the inbox, then **▶ Hand back to Hisho** when you're done.

- **Nobody is left in silence:** if you stop replying, Hisho resumes by itself after the *Takeover auto-resume* window (Settings, default 12 hours). Every reply you send resets that timer.
- Reminder buttons and star ratings keep working during a takeover — only the AI's chatting is paused.
- The **Test Customer** honours takeovers too, and shows your replies as they arrive, so you can try the whole loop without WhatsApp.

## Command palette

Press **Ctrl/⌘ K** (or just **/**, or tap the 🔍 button in the sidebar) to search and jump anywhere:

- **Pages and actions** — "cal" → Calendar, "holiday" → add a closure, "digest" → preview today's digest, "csv" → export the calendar.
- **Your data** — customers, bookings ("aiko haircut", "cancelled", "dec 5"), open escalations, knowledge gaps and bentos.
  Picking a booking opens it in the calendar; picking a customer opens their account.
- Arrow keys to move, Enter to open, Esc to close. Recently used items come first next time.

## Setup checklist

The **Activity** page opens with a *Getting started* checklist that ticks itself off as you work — business details, hours & holidays,
connecting an AI model, a few knowledge-base facts, and trying the Test Customer (WhatsApp and your phone number are optional until you
go live). Each step's button jumps straight to the right field. Minimise or hide it any time; a one-line reminder stays until you do.

## Needs you (escalation inbox)

When the bot hands a conversation to a human, it lands in **Needs you** and stays there — with the
reason, the recent chat, and a reply box — until it's handled. The sidebar badge counts what's
still waiting, and repeat messages from the same customer fold into one item.

- **Reply** from the inbox (sent via WhatsApp); it's marked handled automatically unless you untick the box.
- Replying from anywhere else (the Activity feed's Reply button) also closes the item.
- **Mark handled / Reopen** manually; handled items are kept for 30 days.

## Bentos

The **Bentos** page is a board of small metric widgets (today's bookings, next-7-days load,
revenue, no-show rate, top services, busiest hours…). A new install starts with four.

- **Ask the AI:** type e.g. "track cancellations by weekday" and it creates the widget — the same
  thing works from Boss Chat ("add a bento for…").
- **✨ Suggestions:** data-driven ideas that aren't on your board yet.
- **+ Custom:** build one yourself (source, measure, filters, grouping, display).
- **Manual counters** (e.g. walk-ins) get +1 buttons.

Widgets are saved as declarative specs, not code, so the AI can only combine known data sources
(appointments, payments, feedback, messages) and measures (count, sum, average, rate).

## Prerequisites
- Node.js 18+
- LM Studio installed and running
- Meta Developer account (free)
- Cloudflare account (free)

---

## Step 1 — LM Studio

1. Open LM Studio, load your model (Qwen3 30B-A3B or any chat model)
2. Click **Local Server** tab on the left
3. Click **Start Server**
4. Confirm it says `Server running on port 1234`

---

## Step 2 — Cloudflare Tunnel (makes localhost public)

```bash
# Install cloudflared (Windows: download from cloudflare.com/products/tunnel)
winget install Cloudflare.cloudflared

# Run a tunnel pointing to your webhook server
cloudflared tunnel --url http://localhost:3000
```

Copy the generated URL — it looks like `https://xxxx-xxxx.trycloudflare.com`
You'll need this for the Meta webhook setup.

---

## Step 3 — Meta WhatsApp Business API

1. Go to https://developers.facebook.com and create an app
2. Add **WhatsApp** product to your app
3. Under WhatsApp > API Setup:
   - Copy your **Phone Number ID** → put in `.env` as `WHATSAPP_PHONE_ID`
   - Generate a **temporary access token** → put in `.env` as `WHATSAPP_TOKEN`
4. Under WhatsApp > Configuration:
   - Set webhook URL to: `https://your-cloudflare-url.trycloudflare.com/webhook`
   - Set verify token to whatever you put in `.env` as `VERIFY_TOKEN`
   - Subscribe to **messages** webhook field

---

## Step 4 — Run the Bot

```bash
# Clone / copy this folder to your machine
cd whatsapp-secretary

# Install dependencies
npm install

# Copy and fill in your config
copy .env.example .env
# Edit .env with your actual values

# Start the bot
node index.js
```

You should see:
```
🚀 Secretary bot running on port 3000
📡 LM Studio: http://localhost:1234
💼 Business: Your Business Name
```

---

## How It Works

- Customer messages your WhatsApp number
- Meta forwards it to your Cloudflare tunnel → your local server
- Server sends the conversation to LM Studio
- LM Studio replies with AI response
- Bot sends the reply back to the customer
- If the AI adds `[ESCALATE]` to its reply, your owner number gets a notification

---

## Customization

Edit the `SYSTEM_PROMPT` in `index.js` to match the business:
- Add specific services, pricing, FAQs
- Add booking policy details
- Add things the bot should never say

---

## Notes

- Sessions reset after 30 min of inactivity (fresh conversation)
- Conversation history is kept in memory — restarts clear it
- Max 20 messages per session to keep LM Studio fast
- Max 300 tokens per reply — keeps responses WhatsApp-appropriate

## Language

The admin UI is available in English and 日本語. Pick one in Settings → Appearance → Language (or press Ctrl K and type "language"); *Auto* follows the browser. Phrases live in `public/i18n-ja.js` as `[english, 日本語]` pairs — add a pair to translate more, and add another dictionary file to support another language. The Japanese was machine-written and should be reviewed by a native speaker.

## License

Copyright (c) 2026 sh0tybumbati. All rights reserved. The source is public for viewing only; see [LICENSE](LICENSE).
