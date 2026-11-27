# Putting Hisho online

Two separate things go online:

| What | Where | Source |
|---|---|---|
| **Landing page** — `hisho.ai` | any static host (GitHub Pages / Cloudflare Pages / Netlify) | [`site/`](../site) |
| **Live demo** — `demo.hisho.ai` | a small container host (Fly.io, Render, Railway…) | [`Dockerfile`](../Dockerfile), [`fly.toml`](../fly.toml) |

Nothing here can be deployed for you from the repo alone — you need the domain and a hosting account.

## 0. Before you launch

- [ ] Check "Hisho" doesn't clash with an existing product or trademark in your market before you buy the domain and commit to the branding.
- [ ] The landing page's **Download** and **GitHub** buttons point at this repo's GitHub (edit the `SITE` object at the bottom of `site/index.html`). They only work if the repo and its releases are public.
- [ ] `site/index.html` has `og:image` set to `https://hisho.ai/img/og.jpg` — change it if your domain differs, or link previews will be blank.
- [ ] Decide **scripted vs real AI** for the demo (see below). Scripted is the default and costs nothing.

## 1. Landing page (hisho.ai)

### GitHub Pages (free, already wired)
1. Merge to `main` (or `master`). `.github/workflows/pages.yml` publishes `site/` whenever it changes.
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. Same page → **Custom domain**: `hisho.ai`, tick *Enforce HTTPS*.
4. At your registrar, point the domain at GitHub Pages:
   - apex `hisho.ai`: `A` records → `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `www`: `CNAME` → `<your-github-username>.github.io`
   - (GitHub's docs list the current IPs — double-check them when you set this up.)

### Cloudflare Pages / Netlify
Connect the repo, **build command: none**, **output directory: `site`**, add `hisho.ai` as the custom domain.

## 1b. Static demo on GitHub Pages (no server, free)

`hisho.ai/demo/` is a server-less copy of the demo, built in CI from the real app:
`scripts/build-static-demo.js` boots the demo server, snapshots everything the admin UI shows and records the scripted assistant's
replies to the suggested messages, then writes `site/demo/` (git-ignored; the workflow rebuilds it on every deploy).
In the page, `public/static-shim.js` answers those reads from the snapshot. What works: browsing every page, the suggested chat
prompts, the language switch. What doesn't: free-form chat and saving anything (it says "static preview — changes aren't saved").
For the full interactive demo use section 2. Try it locally: `node scripts/build-static-demo.js && npx serve site`.

## 2. Live demo (demo.hisho.ai)

The demo is the normal app started with `DEMO_MODE=true`:

- every visitor gets an **isolated in-memory sandbox** of a fictional salon (cookie-based), reset after an idle hour or via the *Reset demo* button
- settings are read-only, WhatsApp is disabled (the token variables are deleted at boot), the webhook returns 404, and **nothing is ever written to disk**
- chat endpoints are **rate-limited** (60 messages / 10 min per visitor, 300 per IP) and new sandboxes are capped per IP (100/hour) and in total

### Fly.io
```bash
fly launch --no-deploy --copy-config      # accept fly.toml; pick your own app name if "hisho-demo" is taken
fly deploy
fly certs add demo.hisho.ai               # prints the DNS record to create (a CNAME to <app>.fly.dev)
```
Keep it to **one machine** — sandboxes live in that process's memory, so a second machine would lose visitors' sessions. `fly.toml` already sets `min_machines_running = 1` and never auto-stops.

### Render / Railway / anything with Docker
Create a web service from this repo using the `Dockerfile`, set the env vars below, health check path `/health`, port `8080`, and **one instance**.

### Environment variables
| Variable | Default | Meaning |
|---|---|---|
| `DEMO_MODE` | `true` in the image | `true` = public demo (sandboxes, read-only, no WhatsApp) |
| `DEMO_LLM` | `scripted` | `scripted` = free, deterministic assistant. `real` = use the configured AI provider (below) |
| `DEMO_TTL_MIN` | `60` | Idle minutes before a visitor's sandbox is discarded |
| `DEMO_MAX_SANDBOXES` | `200` | Hard cap; least-recently-used are dropped first |
| `DEMO_CTA_URL` | `https://hisho.ai` | Where the demo banner's button links |
| `DEMO_DOWNLOAD_URL` | GitHub releases | The banner's Download link |
| `PORT` | `8080` | Listen port |

### Scripted vs real AI
- **Scripted (default):** a rule-based assistant that drives the *real* booking, escalation, gap and bento tools, so everything in the demo genuinely works — but it only understands the demo salon's vocabulary. Free, fast, can't say anything odd to strangers.
- **Real:** set `DEMO_LLM=real` plus `LLM_PROVIDER`, `LLM_API_KEY` and `LM_MODEL` as **host secrets** (never in the repo). Feels better but **costs money per message** and can answer unpredictably in public. If you do this, set a spend cap at the provider and lower the limits in `index.js` (`llmLimiter`).

### Smoke test after deploying
1. Open the demo in two different browsers → each shows the same starting data, and a change in one doesn't appear in the other.
2. Test Customer: *Hi!* → buttons → book a haircut → tap a time → give a name → booked, and it shows on the Calendar.
3. Ask *Do you sell gift cards?* → it appears in **Needs you** and **Knowledge Base → gaps**.
4. Boss Chat: *Track my cancellations* → a new Bento appears.
5. **Reset demo** restores the original data.
6. `curl -i https://demo.hisho.ai/webhook` → `404`.

## 3. Hosting a *real* instance online (not the demo)

Hisho was designed to run on your own computer, where the dashboard has no login. **If you put a real instance on the internet, set `ADMIN_PASSWORD`**: the dashboard and every `/admin` API then require it (HTTP Basic auth, any username). `/webhook`, `/health` and the secret-token calendar feed (`/calendar/<token>.ics`) stay open so Meta and calendar apps can reach them.

```bash
docker run -p 8080:8080 \
  -e DEMO_MODE=false -e ADMIN_PASSWORD='a-long-random-password' \
  -e SECRETARY_DATA=/data/secretary.json -v hisho-data:/data hisho
```
- Mount a persistent volume at `/data` (that file holds all settings, customer data and API keys — treat it as a secret). Hisho saves a daily backup to `/data/backups` on the same volume; for real safety also copy that folder (or use **Settings → Data & backup → Download backup**) somewhere off the host.
- Point the Meta WhatsApp webhook at `https://<your-host>/webhook` (this replaces the Cloudflare Tunnel from the README).
- Single instance only. Use HTTPS (every host above provides it).
- This is a single-business install, **not** a multi-tenant service — don't host several customers' data in one instance.
