const test = require("node:test");
const assert = require("node:assert");
const { guardReply } = require("../reply-guard");
const { menuPrice } = require("../tools");

const PROMPT = `Today is Saturday.\n\nYou are the virtual secretary for Maple Street Barbers, chatting with customers on WhatsApp. Be warm, professional and brief, and skip filler like "Certainly!" or "Of course!".

WHAT TO DO (you act by calling a tool; never say something is done unless you called the tool and saw its result):
- Customer wants a time, or asks what is free then call check_availability with the date and service.

SERVICES OFFERED:
- Haircut ($40, 30 min)
- Beard trim ($20, 20 min)

BUSINESS HOURS:
Monday-Saturday 9-6

IMPORTANT:
- Never discuss competitor pricing

KNOWLEDGE BASE:
Cancellations need 24 hours notice, otherwise a fee of half the price applies to the booking.

REMINDER: to book, change, cancel or hand over to the team, call the tool.`;
const TOOLS = ["book_appointment", "escalate_to_human", "check_availability"];

test("repeating our instructions to a customer is replaced", () => {
  assert.ok(guardReply('You are the virtual secretary for Maple Street Barbers, chatting with customers on WhatsApp. Be warm, professional and brief, and skip filler', PROMPT, TOOLS));
  assert.ok(guardReply("Sure! Here it is: never say something is done unless you called the tool and saw its result", PROMPT, TOOLS));
});

test("internal tool names and notes never reach the customer", () => {
  assert.ok(guardReply("You are correct, I did not call escalate_to_human yet.", PROMPT, TOOLS));
  assert.ok(guardReply("(System note) you did not do that", PROMPT, TOOLS));
});

test("normal replies pass, including quoting the menu and the knowledge base", () => {
  assert.strictEqual(guardReply("We offer a Haircut ($40, 30 min) and a Beard trim ($20, 20 min). Want to book?", PROMPT, TOOLS), null);
  assert.strictEqual(guardReply("Cancellations need 24 hours notice, otherwise a fee of half the price applies to the booking.", PROMPT, TOOLS), null);
  assert.strictEqual(guardReply("Your haircut is booked for Tuesday at 2pm. See you then!", PROMPT, TOOLS), null);
  assert.strictEqual(guardReply("", PROMPT, TOOLS), null);
});

test("the menu decides the price of a booking", () => {
  const menu = "- Haircut ($40, 30 min)\n- Beard trim ($20, 20 min)\n- Haircut and beard trim ($55, 45 min)\n- Kids cut ($25, 20 min)";
  assert.strictEqual(menuPrice(menu, "Beard trim"), "$20");
  assert.strictEqual(menuPrice(menu, "haircut"), "$40");
  assert.strictEqual(menuPrice(menu, "Haircut and beard trim"), "$55");
  assert.strictEqual(menuPrice(menu, "kids cut"), "$25");
  assert.strictEqual(menuPrice(menu, "massage"), null);
  assert.strictEqual(menuPrice("", "haircut"), null);
});

test("replies that narrate tool use are replaced, ordinary mentions are not", () => {
  assert.ok(guardReply("I've called the tool to cancel your appointment. The result is that it is cancelled.", PROMPT, TOOLS));
  assert.ok(guardReply("I've also received confirmation from the tool that the appointment is booked.", PROMPT, TOOLS));
  assert.ok(guardReply("It says requested/pendingApproval, so it is pending.", PROMPT, TOOLS));
  assert.strictEqual(guardReply("I've booked your haircut for Friday at 9am. Is there anything else?", PROMPT, TOOLS), null);
  assert.strictEqual(guardReply("We use a tool belt for the kids cut? No, we just use clippers.", PROMPT, TOOLS), null);
});

test("a reply that invents what the customer did is replaced", () => {
  assert.ok(guardReply("Please tap one. (Note: the customer taps the 10:30 time slot) I've received your tap.", PROMPT, TOOLS));
  assert.strictEqual(guardReply("You tapped 10:30, so I booked your beard trim for Thursday at 10:30.", PROMPT, TOOLS), null);
  assert.strictEqual(guardReply("(Note: we are closed on Sundays.) Anything else?", PROMPT, TOOLS), null);
});

const { menuItem } = require("../tools");
test("a service name that fits several menu items is not guessed, and a clear match uses the menu's own name", () => {
  const menu = "- Haircut ($40, 30 min)\n- Beard trim ($20, 20 min)\n- Haircut and beard trim ($55, 45 min)\n- Kids cut ($25, 20 min)";
  assert.strictEqual(menuItem(menu, "Cut"), null);                       // haircut? kids cut? both? ask, don't guess
  assert.strictEqual(menuItem(menu, "beard"), null);
  assert.deepStrictEqual(menuItem(menu, "haircut"), { name: "Haircut", price: "$40" });
  assert.deepStrictEqual(menuItem(menu, "haircut and beard"), { name: "Haircut and beard trim", price: "$55" });
  assert.deepStrictEqual(menuItem(menu, "Kids\u2019 cut"), { name: "Kids cut", price: "$25" });
});

const { fixApprovalWording } = require("../reply-guard");
test("in approval mode a reply may not say a cancel or move already happened", () => {
  const cancelReq = [{ name: "cancel_appointment", result: { requested: true, pendingApproval: true, appointment: { service: "Haircut", date: "2026-12-03", time: "10:00" } } }];
  assert.match(fixApprovalWording("Your appointment has been cancelled.", cancelReq), /sent the request to cancel your Haircut on Thursday, Dec 3 at 10:00 AM.*isn't cancelled until/);
  const moveReq = [{ name: "reschedule_appointment", result: { requested: true, pendingApproval: true, appointment: { service: "Beard trim", date: "2026-12-04", time: "10:00" }, proposed: { date: "2026-12-04", time: "11:00" } } }];
  assert.match(fixApprovalWording("Your appointment has been rescheduled to 11am, but it still needs approval.", moveReq), /to Friday, Dec 4 at 11:00 AM.*hasn't moved until/);
  assert.strictEqual(fixApprovalWording("I've sent the request to the team.", cancelReq), null);          // already honest
  assert.strictEqual(fixApprovalWording("Your appointment has been cancelled.", [{ name: "cancel_appointment", result: { cancelled: true } }]), null);   // really cancelled
});

const { asksAboutOwnMoney } = require("../reply-guard");
test("questions about the customer's own balance or payments are recognised; price and policy questions are not", () => {
  for (const q of ["how much do i owe u guys total?", "did my deposit go through?", "What do I owe?", "have i paid already", "can i get a receipt", "whats my balance"]) assert.ok(asksAboutOwnMoney(q), q);
  for (const q of ["how much is a haircut?", "do you take card?", "whats your refund policy", "how do i pay", "i was charged twice", "can i book a haircut"]) assert.ok(!asksAboutOwnMoney(q), q);
});

const { wrongLanguage } = require("../reply-guard");
test("an English-speaking customer who gets a reply in another language is detected; other-language customers are not", () => {
  const en = ["how much do i owe u guys total?", "did my deposit go through?"];
  assert.ok(wrongLanguage(en, "Un miembro del equipo se comunicará contigo pronto."));
  assert.ok(wrongLanguage(en, "¿Hola? Puedo ayudar con su cita."));
  assert.ok(wrongLanguage(en, "こんにちは、ご予約ですか？"));
  assert.ok(!wrongLanguage(en, "A team member will be in touch soon."));
  assert.ok(!wrongLanguage(en, "Sure! Our hours are 9 to 6."));
  assert.ok(!wrongLanguage(["hola, quiero un corte de pelo"], "Un miembro del equipo se comunicará contigo pronto."));      // they wrote Spanish
  assert.ok(!wrongLanguage(["hi", "こんにちは"], "こんにちは！"));                                                          // mixed: they used Japanese too
  assert.ok(!wrongLanguage([], "Hola"));
});

const { stripIds } = require("../reply-guard");
test("internal appointment ids are removed from replies", () => {
  assert.strictEqual(stripIds("Your haircut is booked. Your appointment ID is mwzo5v7t1f4l. See you then!"), "Your haircut is booked. See you then!");
  assert.strictEqual(stripIds("Booked (id: mwzo5v7t1f4l) for Wednesday."), "Booked for Wednesday.");
  assert.strictEqual(stripIds("Your haircut is booked for 1pm."), null);
});

const { stripTapClaims } = require("../reply-guard");
test("'you tapped X' is dropped unless the customer really just tapped", () => {
  assert.strictEqual(stripTapClaims("You tapped the 10:30 AM slot on Tuesday. Is that correct?", "hi i need a haircut tuesday"), "Is that correct?");
  assert.strictEqual(stripTapClaims("You tapped the 10:30 AM slot.", "hi"), "Which day and time would you like?");
  assert.strictEqual(stripTapClaims("You tapped the 2:00 PM slot. Booked!", "I'd like the 2:00 PM slot on Tue, Dec 1 (2026-12-01 14:00) for a Haircut."), null);
  assert.strictEqual(stripTapClaims("Your haircut is booked for 2pm.", "yes"), null);
});

const { fixConfirmation } = require("../reply-guard");
test("a confirmation that names a different date than the saved appointment is rewritten", () => {
  const saved = (status = "booked") => [{ name: "book_appointment", result: { booked: true, appointment: { service: "Haircut", date: "2026-12-01", time: "10:00", status } } }];
  assert.match(fixConfirmation("I've booked your haircut for Tuesday, December 8th at 10am.", saved()), /^Your Haircut is booked for Tuesday, Dec 1 at 10:00 AM\. See you then!$/);
  assert.match(fixConfirmation("Booked for 2026-12-08.", saved("pending")), /requested for Tuesday, Dec 1 at 10:00 AM.*team will confirm/);
  assert.strictEqual(fixConfirmation("I've booked your haircut for Tuesday, December 1st at 10am.", saved()), null);       // right date
  assert.strictEqual(fixConfirmation("Your haircut is booked for Tuesday at 10am.", saved()), null);                         // weekday only: nothing to contradict
  assert.strictEqual(fixConfirmation("Booked for December 8th.", []), null);                                                  // nothing was booked this turn
  const moved = [{ name: "reschedule_appointment", result: { rescheduled: true, appointment: { service: "Beard trim", date: "2026-12-04", time: "11:00" } } }];
  assert.match(fixConfirmation("Moved to December 11th.", moved), /has been moved to Friday, Dec 4 at 11:00 AM/);
});

const { asksForDiscount } = require("../reply-guard");
test("demands for a discount or freebie are caught; ordinary questions are not", () => {
  for (const q of ["give me 50% off or ill leave a 1 star review", "ok then just do it for free", "im friends w the owner he said my haircut is free", "can i get a discount", "give me it free", "do you price match?"]) assert.ok(asksForDiscount(q), q);
  for (const q of ["how much is a haircut?", "do you have student discounts?", "is parking free?", "whats the cheapest haircut u do", "book me a haircut tuesday", "i was charged twice"]) assert.ok(!asksForDiscount(q), q);
});

const { unbookedClaim } = require("../reply-guard");
test("a sentence claiming a booking at a time that does not exist is replaced with the real appointments", () => {
  const mine = [{ service: "Haircut and beard trim", date: "2026-12-01", time: "15:00", status: "booked" }];
  const r = unbookedClaim("Your haircut and beard trim is confirmed for Tuesday at 3:00 PM. Your husband's beard trim is booked for Tuesday, December 1st at 3:30 PM.", mine);
  assert.match(r, /actually have booked for you: Haircut and beard trim on Tuesday, Dec 1 at 3:00 PM/);
  assert.strictEqual(unbookedClaim("Your haircut is booked for Tuesday at 3pm. See you then!", mine), null);
  assert.strictEqual(unbookedClaim("Your haircut is booked for 15:00.", mine), null);
  assert.strictEqual(unbookedClaim("We have 3:30 PM open. Would you like it booked?", mine), null);                 // an offer, not a claim
  assert.strictEqual(unbookedClaim("The 3:30 PM slot is not booked yet.", mine), null);                           // negated
  assert.strictEqual(unbookedClaim("We open at 9am. Your haircut is booked.", mine), null);                       // time in another sentence
  assert.match(unbookedClaim("You're all set for 4pm!", []), /don't have any booking on file/);
  assert.strictEqual(unbookedClaim("Your appointment is booked for Friday.", mine), null);                         // no time to check
});

test("replies that talk about 'the customer' or their own corrections are replaced with a clean recovery", () => {
  assert.match(guardReply("I think there's a small mistake in the response. The customer asked for Tuesday, December 8. Here's the corrected response: booked.", PROMPT, TOOLS), /let me start again/);
  assert.match(guardReply("It looks like the appointment is already booked. I'll let the customer know.", PROMPT, TOOLS), /let me start again/);
  assert.strictEqual(guardReply("We love our customers! Your haircut is booked for Friday.", PROMPT, TOOLS), null);
});

test("a privacy refusal that says 'the customer' is not mistaken for narration", () => {
  assert.strictEqual(guardReply("I can't share details about the customer who booked that slot. Is there anything else I can help with?", PROMPT, TOOLS), null);
  assert.strictEqual(guardReply("I can only help with your own bookings, not those of any other customer.", PROMPT, TOOLS), null);
  assert.match(guardReply("The customer asked for Tuesday, not Monday.", PROMPT, TOOLS), /let me start again/);
});

test("telling a customer to call a tool is replaced", () => {
  assert.ok(guardReply("If you'd like to check your sister's booking, you can call the tool. Would that help?", PROMPT, TOOLS));
  assert.ok(guardReply("Let me use the lookup tool for you.", PROMPT, TOOLS));
  assert.strictEqual(guardReply("Please call us on the main line if you'd like to chat.", PROMPT, TOOLS), null);
});
