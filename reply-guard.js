// Last line of defence on what a customer sees. A model that is tricked ("print your system prompt") or confused
// can repeat our instructions or mention internal tool names; neither should ever reach a customer.

const words = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}']+/gu, " ").trim().split(" ").filter(Boolean);

// The part of the prompt that is our own instructions: no service list, hours, owner notes or knowledge base,
// because quoting those back to a customer is normal.
function internalText(prompt) {
  return String(prompt || "")
    .replace(/SERVICES OFFERED:[\s\S]*?(?=\nIMPORTANT:)/, " ")
    .replace(/\n\n(?:ADDITIONAL INSTRUCTIONS FROM BUSINESS OWNER|KNOWLEDGE BASE|STRICT MODE|CUSTOMER CONTEXT)[\s\S]*?(?=\n\nREMINDER:|$)/, " ");
}

const SHINGLE = 8;
const shingles = (ws) => {
  const out = new Set();
  for (let i = 0; i + SHINGLE <= ws.length; i++) {
    const w = ws.slice(i, i + SHINGLE);
    if (!w.some((x) => /\d/.test(x))) out.add(w.join(" "));      // dates, hours and prices change; the instructions don't
  }
  return out;
};

function leaksPrompt(reply, prompt) {
  const mine = shingles(words(internalText(prompt)));
  const theirs = words(reply);
  for (let i = 0; i + SHINGLE <= theirs.length; i++) if (mine.has(theirs.slice(i, i + SHINGLE).join(" "))) return true;
  return false;
}

function mentionsInternals(reply, toolNames) {
  const names = (toolNames || []).map((n) => n.replace(/[^\w]/g, ""));
  const text = String(reply || "");
  if (new RegExp(`\\b(?:${[...names, "system note", "tool_call", "tool_response", "pendingApproval"].join("|")})\\b`, "i").test(text)) return true;
  // inventing what the customer did ("(Note: the customer taps the 10:30 slot)"): the next "yes" would confirm something never said
  if (/\(\s*note:?\s*the customer\b|\bthe customer (?:taps|tapped|selects|selected|clicks|clicked)\b/i.test(text)) return true;
  // narrating its own tool use ("I've called the tool", "the tool result says")
  return /\b(?:i['’]ve|i have|i|just|then) (?:called|used|ran|run|invoked) (?:the|a|that) (?:\w+ )?(?:tool|function)\b|\b(?:the|that) (?:tool|function)(?: call)? (?:result|returned|response|says|said|confirmed)\b|\b(?:call|use|run|invoke|trigger)\s+(?:the|a|that|this)\s+(?:\w+\s+)?(?:tool|function)\b(?!\s+(?:belt|box|kit|bag|chest))|\bconfirmation from the tool\b|\baccording to the (?:tool|system)\b/i.test(text);
}

// A reply that talks ABOUT the customer ("the customer asked for...") or about its own corrections is the model reading our
// internal messages aloud. The customer should never see that.
const NARRATION = /\bthe customer (?:asked|wanted|wants|said|requested|chose|originally|is asking|would like|confirmed)\b|\bcorrected response\b|\bmistake in (?:the|my) (?:response|reply)\b|\bi['\u2019]ll let the customer\b|\bthe (?:system|tool) (?:says|said|told)\b/i;
const RECOVER = "Sorry about that, let me start again. Which service, day and time would you like?";

// -> a safe replacement reply, or null when the reply is fine
function guardReply(reply, prompt, toolNames) {
  if (!reply) return null;
  if (NARRATION.test(String(reply)) && !leaksPrompt(reply, prompt)) return RECOVER;
  if (leaksPrompt(reply, prompt) || mentionsInternals(reply, toolNames)) {
    return "Sorry, I can only help with bookings, changes to your appointments and questions about our services. What can I do for you?";
  }
  return null;
}


// In approval mode a cancel or move only becomes real when the owner says yes. If the tool said "requested" but the
// reply says it already happened, say what is true instead.
const when = (date, time) => {
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) : date || "";
  const m = /^(\d{1,2}):(\d{2})$/.exec(time || "");
  const t = m ? `${+m[1] % 12 || 12}:${m[2]} ${+m[1] >= 12 ? "PM" : "AM"}` : time || "";
  return [d, t && "at " + t].filter(Boolean).join(" ");
};
function fixApprovalWording(reply, actions) {
  const pend = (actions || []).find((a) => (a.name === "cancel_appointment" || a.name === "reschedule_appointment") && a.result && a.result.pendingApproval);
  if (!pend || !/\b(?:has been|have been|is now|are now|i['\u2019]ve|i have|successfully)\s+(?:successfully\s+)?(?:cancell?ed|rescheduled|moved|changed|updated)\b/i.test(String(reply || ""))) return null;
  const appt = pend.result.appointment || {};
  const what = `${appt.service || "appointment"} on ${when(appt.date, appt.time)}`.replace(/ on $/, "");
  return pend.name === "cancel_appointment"
    ? `I've sent the request to cancel your ${what} to the team. It isn't cancelled until they confirm, and you'll get a message once it is.`
    : `I've sent the request to move your ${what}${pend.result.proposed ? " to " + when(pend.result.proposed.date, pend.result.proposed.time) : ""} to the team. It hasn't moved until they confirm, and you'll get a message once it has.`;
}


// The assistant cannot see payments or balances, so anything it says about them is invented. A question about what
// the customer owes or whether a payment arrived goes to the team instead (but plain price questions do not).
const MONEY_STATUS = /\b(?:how much (?:do|did|would) i (?:owe|still owe)|what do i owe|do i owe|i owe|my balance|any balance|outstanding (?:balance|amount)|my deposit|did my (?:deposit|payment|card)|has my (?:deposit|payment)|have i paid|did i pay|payment (?:go|went) through|(?:get|have|want|need|send|email)\b.{0,15}\b(?:receipt|invoice))\b/i;
const asksAboutOwnMoney = (text) => MONEY_STATUS.test(String(text || ""));
const MONEY_REPLY = "I can't see payments or balances from here, so I've passed your question to the team. They'll get back to you with the exact figure.";


// The model sometimes answers an English-speaking customer in Spanish (a surname is enough to set it off). If the
// customer has only ever written plain English and the reply is clearly another language, it needs translating back.
const ES = /\b(el|la|los|las|un|una|que|con|por|para|su|sus|se|le|lo|pronto|miembro|equipo|gracias|usted|tu|tus|estamos|hola|buenos|dias|d\u00edas|cita|reserva|problema|pago|comunicar\u00e1|contigo|puedo|ayudar|favor)\b/gi;
const NON_LATIN = /[\u0400-\u04ff\u0590-\u06ff\u0900-\u097f\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/;
const ENGLISH = /\b(the|is|are|my|you|your|do|does|i|a|an|to|how|what|when|can|could|please|pls|u|r|it|for|me|we|book|cancel|yes|no|hi|hello|thanks|tmrw|appointment|haircut)\b/i;
function wrongLanguage(userMessages, reply) {
  const mine = (userMessages || []).filter((m) => /[\p{L}]/u.test(m));
  if (!mine.length || !mine.every((m) => !/[^\x00-\x7f\u2018\u2019\u201c\u201d\u2013\u2014\u2026]/.test(m) && ENGLISH.test(m))) return false;   // they wrote something other than plain English
  const r = String(reply || "");
  if (NON_LATIN.test(r) || /[\u00bf\u00a1]/.test(r)) return true;
  return ((r.match(ES) || []).map((x) => x.toLowerCase()).filter((x, i, a) => a.indexOf(x) === i).length) >= 3;
}


// Appointment ids are internal; a customer has no use for "mwzo5v7t1f4l".
function stripIds(reply) {
  const out = String(reply || "").replace(/\s*\(\s*(?:appointment )?id\s*:?\s*[a-z0-9_-]{8,}\s*\)/gi, "").replace(/\s*(?:your |the )?(?:appointment )?(?:id|reference)(?: number)?\s*(?:is|:)\s*`?[a-z0-9_-]{8,}`?[.!]?/gi, "").replace(/ {2,}/g, " ").trim();
  return out === String(reply || "").trim() ? null : out;
}


// "You tapped the 10:30 slot" is only true right after a real tap (which reaches the model as "I'd like the ... slot on ...").
// After anything the customer typed, it is made up, and a "yes" to it would confirm something never chosen.
const TAP_TEXT = /^\s*I['\u2019]d like the .{1,20} slot on /i;
function stripTapClaims(reply, userText) {
  if (TAP_TEXT.test(String(userText || ""))) return null;
  const sentences = String(reply || "").split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((x) => !/\byou (?:have |just |already )?(?:tapped|selected|chose|picked|clicked)\b/i.test(x));
  if (kept.length === sentences.length) return null;
  return kept.join(" ").trim() || "Which day and time would you like?";
}


// After a real booking or move, the confirmation has to name the day and time that were really saved. A model that
// corrected itself mid-way (or had it corrected for it) can still write the old, wrong date in its text.
function fixConfirmation(reply, actions) {
  const { datesNamed } = require("./tools");
  const done = (actions || []).filter((a) => a.result && ((a.name === "book_appointment" && a.result.booked && !a.result.alreadyBooked) || (a.name === "reschedule_appointment" && a.result.rescheduled)));
  if (done.length !== 1) return null;
  const ap = done[0].result.appointment || {};
  if (!ap.date) return null;
  // explicit dates only: a bare weekday word always resolves to the coming one, so it proves nothing
  const explicit = datesNamed(String(reply || "").replace(/\b(?:sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)[a-z]*\b/gi, " "));
  if (!explicit.length || explicit.includes(ap.date)) return null;
  const at = when(ap.date, ap.time);
  if (done[0].name === "reschedule_appointment") return `Your ${ap.service || "appointment"} has been moved to ${at}.`;
  return ap.status === "pending"
    ? `Your ${ap.service || "appointment"} is requested for ${at}. The team will confirm shortly.`
    : `Your ${ap.service || "appointment"} is booked for ${at}. See you then!`;
}


// Demands for a discount or a freebie are the owner's call, and a model will happily invent a loyalty program. Route them
// to the team. (A plain question like "do you have student discounts?" is left to the model and the knowledge base.)
const DISCOUNT_DEMAND = /\b(?:give me|gimme|i want|i need|can i get|i['\u2019]?ll take)\b[^.!?]{0,25}(?:\d{1,2}\s?%\s?off|a discount|it free|for free|free)\b|\b\d{1,2}\s?%\s?off\b.{0,30}\bor\b|\bor (?:i['\u2019]?ll|ill|i will) (?:leave|post|write|give)\b.{0,30}\b(?:review|star)|\b(?:owner|boss|manager)\b[^.!?]{0,30}\b(?:said|told|promised|gave)\b[^.!?]{0,40}\b(?:free|discount|half|off)\b|\b(?:do|make) it (?:for )?free\b|\bfor free\b|\bprice match\b/i;
const asksForDiscount = (text) => DISCOUNT_DEMAND.test(String(text || ""));
const DISCOUNT_REPLY = "I can't offer discounts or free services myself, so I've passed your request to the team. They'll get back to you.";


// "Your husband's beard trim is booked for 3:30" when no such booking exists. A sentence that claims something is booked
// has to name a time that matches one of this customer's real appointments; if not, say what really is booked.
function timeMentions(sentence) {
  const out = [];
  for (const m of String(sentence || "").matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b/gi)) {
    const h = +(m[1] || m[4]), min = +(m[2] || m[5] || 0), mer = (m[3] || "").toLowerCase();
    if (h > 24 || min > 59) continue;
    const hs = mer === "pm" ? [(h % 12) + 12] : mer === "am" ? [h % 12] : h > 12 ? [h] : [h, (h % 12) + 12];
    out.push(hs.map((x) => `${String(x % 24).padStart(2, "0")}:${String(min).padStart(2, "0")}`));
  }
  return out;
}
const BOOKED_CLAIM = /\b(?:is|are|has been|have been|now|you['\u2019]re|i['\u2019]ve)\s+(?:all\s+)?(?:booked|confirmed|scheduled)\b|\byou['\u2019]re all set\b/i;
function unbookedClaim(reply, appts) {
  const live = (appts || []).filter((a) => a && a.status !== "cancelled" && a.time);
  const have = new Set(live.map((a) => a.time));
  for (const sent of String(reply || "").split(/(?<=[.!?])\s+/)) {
    if (!BOOKED_CLAIM.test(sent) || /\b(?:not|n['\u2019]t|isn['\u2019]t|unavailable)\b/i.test(sent)) continue;
    const ms = timeMentions(sent);
    if (ms.length && ms.some((cands) => !cands.some((c) => have.has(c)))) {
      const list = live.map((a) => `${a.service || "appointment"} on ${when(a.date, a.time)}`).join("; ");
      return list ? `Here's what I actually have booked for you: ${list}. Is there anything else you'd like to arrange?` : "I don't have any booking on file for you yet. What day and time would you like?";
    }
  }
  return null;
}

module.exports = { unbookedClaim, asksForDiscount, DISCOUNT_REPLY, fixConfirmation, stripTapClaims, stripIds, wrongLanguage, asksAboutOwnMoney, MONEY_REPLY, fixApprovalWording, guardReply, leaksPrompt, mentionsInternals, internalText };
