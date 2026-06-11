# WhatsApp Secretary Bot — Setup Guide

An AI secretary for WhatsApp. The bot answers customers, checks real availability,
and **books, reschedules, and cancels appointments via LLM tool-calling** —
working across local (LM Studio) and cloud providers (OpenAI, Anthropic, Gemini,
NVIDIA), with a prompted JSON-action fallback for models without native tools.
Owners manage the knowledge base and instructions through a separate chat channel.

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
