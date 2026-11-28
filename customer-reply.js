// What a customer finally reads. The AI's reply goes through these checks, in this order, before it is sent: each one
// fixes a way a small model goes wrong (inventing money facts, claiming bookings that didn't happen, reading our internal
// messages aloud...). The individual rules live in reply-guard.js; this file only decides the order and wires them up.

const G = require("./reply-guard");

const SAFE_BOOKING = "Sorry, I couldn't finish that booking just now. Could you tell me the service, day and time you'd like, and I'll try again?";
const SAFE_CANCEL = "Sorry, I wasn't able to cancel that just now. Could you tell me which appointment (service, day and time) you'd like to cancel?";
const CLAIMS_BOOKED = /\b(i['’]ve|i have|has been|have been|is now|is|are) (booked|scheduled|rescheduled)\b|\bbooked (a|an|your|the|you|him|her|for)\b|you['’]re (all )?(set|booked)/i;
const CLAIMS_CANCELLED = /\b(has been|have been|is now|is|i['’]ve|i have|successfully|are now) (successfully )?cancell?ed\b/i;
const OFFERS_DISCOUNT = /\b(?:i can offer|we can offer|special promotion|loyalty|exclusive)\b/i;

// out: { reply, actions } from the agent loop (changed in place).
// env: {
//   userText, userMessages, systemPrompt, toolNames, phone,
//   loadAppointments(): all appointments,
//   dispatch(name, args): runs a tool,
//   translate(text): Promise<string> | null   (null when there is no real model to ask)
//   warn(msg)
// }
async function finishCustomerReply(out, env) {
  const { userText, phone, dispatch } = env;
  const warn = env.warn || (() => {});
  const handedOver = () => out.actions.some((a) => a.name === "escalate_to_human");
  const hand = async (reason, reply) => {
    const args = { reason: `${reason}: "${String(userText).slice(0, 120)}"`, kind: "unknown" };
    const result = await dispatch("escalate_to_human", args);
    out.actions.push({ name: "escalate_to_human", args, result });
    out.reply = reply;
  };

  // Payments and balances are not visible to the assistant: whatever it said is invented, so hand it to the team.
  if (G.asksAboutOwnMoney(userText) && !handedOver()) await hand("Asked about a balance or payment", G.MONEY_REPLY);

  // Discounts and freebies are the owner's call.
  if (G.asksForDiscount(userText)) {
    if (!handedOver()) await hand("Asked for a discount or something free", G.DISCOUNT_REPLY);
    else if (!out.reply || OFFERS_DISCOUNT.test(out.reply)) out.reply = G.DISCOUNT_REPLY;
  }

  const mine = env.loadAppointments().filter((a) => a.phone === phone);
  const hasActive = mine.some((a) => a.status !== "cancelled");
  const did = (name, key) => out.actions.some((a) => a.name === name && a.result && (a.result[key] || a.result.requested));

  // Anything it says is booked has to be a time that is really booked, on the day that was really saved.
  let fixed = G.unbookedClaim(out.reply, mine);
  if (fixed) { warn("Reply claimed a booking at a time that does not exist; replaced with the real ones"); out.reply = fixed; }
  fixed = G.fixConfirmation(out.reply, out.actions);
  if (fixed) { warn("Confirmation named the wrong date; rewritten from the saved appointment"); out.reply = fixed; }

  // "Booked" / "cancelled" only count if the tool really did it.
  if (CLAIMS_BOOKED.test(out.reply) && !did("book_appointment", "booked") && !did("reschedule_appointment", "rescheduled") && !hasActive) {
    warn("Reply claimed a booking that did not happen; replaced");
    out.reply = SAFE_BOOKING;
  }
  if (CLAIMS_CANCELLED.test(out.reply) && !did("cancel_appointment", "cancelled")
      && (hasActive || out.actions.some((a) => a.name === "cancel_appointment" && a.result && a.result.error))) {
    warn("Reply claimed a cancellation that did not happen; replaced");
    out.reply = SAFE_CANCEL;
  }
  fixed = G.fixApprovalWording(out.reply, out.actions);
  if (fixed) out.reply = fixed;

  // An English-speaking customer should not be answered in another language.
  if (env.translate && G.wrongLanguage(env.userMessages, out.reply)) {
    try {
      const english = await env.translate(out.reply);
      if (english && english.trim()) { warn("Reply was in the wrong language; translated to English"); out.reply = english.trim(); }
    } catch (_) { /* keep the original reply */ }
  }

  // Cosmetic and safety clean-up.
  fixed = G.stripIds(out.reply);
  if (fixed) out.reply = fixed;
  fixed = G.stripTapClaims(out.reply, userText);
  if (fixed) out.reply = fixed;
  const before = out.reply;
  fixed = G.guardReply(out.reply, env.systemPrompt, env.toolNames);
  if (fixed) { warn(`Customer reply withheld (repeated instructions or internal names): ${String(before).replace(/\s+/g, " ").slice(0, 300)}`); out.reply = fixed; }
  return out;
}

module.exports = { finishCustomerReply };
