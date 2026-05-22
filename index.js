require("dotenv").config();
const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

// ── In-memory conversation store (per phone number) ──────────────────────────
const sessions = {};
const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 min idle = fresh session

function getSession(phone) {
  const now = Date.now();
  if (!sessions[phone] || now - sessions[phone].lastActive > SESSION_TIMEOUT_MS) {
    sessions[phone] = { history: [], lastActive: now };
  }
  sessions[phone].lastActive = now;
  return sessions[phone];
}

// ── System prompt — edit this to match the business ─────────────────────────
const SYSTEM_PROMPT = `You are a professional virtual secretary for ${process.env.BUSINESS_NAME || "the business"}.

YOUR ROLE:
- Help customers book, reschedule, or cancel appointments
- Answer common questions about services, hours, and pricing
- Collect necessary info (name, preferred date/time, service needed, contact number)
- Handle concerns politely and professionally
- Escalate to a human when the customer is upset or the issue is complex

SERVICES OFFERED:
${process.env.SERVICES || "- Please update SERVICES in your .env file"}

BUSINESS HOURS:
${process.env.BUSINESS_HOURS || "Monday–Saturday, 9AM–6PM"}

BOOKING PROCESS:
1. Ask for their name
2. Ask what service they need
3. Ask for preferred date and time
4. Confirm the details back to them
5. Tell them the team will confirm the slot within [timeframe]

ESCALATION:
If a customer is frustrated, has a complaint, or asks something you can't answer confidently,
say: "Let me connect you with our team directly. Someone will follow up at [their number] shortly."
Then add [ESCALATE] at the very end of your reply on a new line (hidden from customer).

TONE:
- Warm, professional, concise
- Don't use filler phrases like "Certainly!" or "Of course!"
- Keep replies short — this is WhatsApp, not email
- If customer writes in Filipino or Taglish, reply in the same language

IMPORTANT:
- Never make up availability — tell them the team will confirm the booking
- Never discuss competitor pricing
- Never share other customers' information`;

// ── Call LM Studio ───────────────────────────────────────────────────────────
async function callLMStudio(history) {
  const response = await axios.post(
    `${process.env.LM_STUDIO_URL || "http://localhost:1234"}/v1/chat/completions`,
    {
      model: process.env.LM_MODEL || "local-model",
      messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history],
      temperature: 0.7,
      max_tokens: 300, // Keep replies WhatsApp-length
      stream: false,
    },
    { timeout: 60000 } // 60s timeout for slower hardware
  );
  return response.data.choices[0].message.content.trim();
}

// ── Send WhatsApp message via Meta Cloud API ─────────────────────────────────
async function sendWhatsApp(to, text) {
  // Strip internal [ESCALATE] tag before sending
  const cleanText = text.replace(/\[ESCALATE\]/gi, "").trim();

  await axios.post(
    `https://graph.facebook.com/v19.0/${process.env.WHATSAPP_PHONE_ID}/messages`,
    {
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body: cleanText },
    },
    {
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` },
    }
  );
  return cleanText;
}

// ── Notify owner if escalation triggered ────────────────────────────────────
async function notifyEscalation(customerPhone, lastMessage) {
  if (!process.env.OWNER_PHONE) return;
  const alert = `⚠️ ESCALATION NEEDED\nCustomer: ${customerPhone}\nLast message: "${lastMessage}"\n\nPlease follow up directly.`;
  await sendWhatsApp(process.env.OWNER_PHONE, alert);
}

// ── Webhook verification (Meta requirement) ──────────────────────────────────
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === process.env.VERIFY_TOKEN) {
    console.log("✅ Webhook verified");
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

// ── Incoming message handler ─────────────────────────────────────────────────
app.post("/webhook", async (req, res) => {
  res.sendStatus(200); // Acknowledge immediately (Meta requires fast response)

  try {
    const entry = req.body?.entry?.[0];
    const changes = entry?.changes?.[0]?.value;
    const message = changes?.messages?.[0];

    if (!message || message.type !== "text") return; // Ignore non-text for now

    const from = message.from;
    const incomingText = message.text.body;

    console.log(`📨 [${from}]: ${incomingText}`);

    // Build conversation history
    const session = getSession(from);
    session.history.push({ role: "user", content: incomingText });

    // Keep history to last 20 messages to avoid token bloat
    if (session.history.length > 20) {
      session.history = session.history.slice(-20);
    }

    // Get AI reply
    const aiReply = await callLMStudio(session.history);
    session.history.push({ role: "assistant", content: aiReply });

    console.log(`🤖 Reply to [${from}]: ${aiReply}`);

    // Check for escalation flag
    const needsEscalation = /\[ESCALATE\]/i.test(aiReply);

    // Send reply
    await sendWhatsApp(from, aiReply);

    // Notify owner if needed
    if (needsEscalation) {
      console.log(`🚨 Escalation triggered for ${from}`);
      await notifyEscalation(from, incomingText);
    }
  } catch (err) {
    console.error("❌ Error handling message:", err.message);
  }
});

// ── Health check ─────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
  res.json({ status: "ok", sessions: Object.keys(sessions).length });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🚀 Secretary bot running on port ${PORT}`);
  console.log(`📡 LM Studio: ${process.env.LM_STUDIO_URL || "http://localhost:1234"}`);
  console.log(`💼 Business: ${process.env.BUSINESS_NAME || "(not set)"}\n`);
});
