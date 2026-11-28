const test = require("node:test");
const assert = require("node:assert");
const { finishCustomerReply } = require("../customer-reply");

const PROMPT = "You are the virtual secretary for Maple Street Barbers, chatting with customers on WhatsApp. Be warm, professional and brief.\n\nSERVICES OFFERED:\n- Haircut ($40, 30 min)\n\nBUSINESS HOURS:\nMon-Sat\n\nIMPORTANT:\n- Never discuss competitor pricing";
const TOOLS = ["book_appointment", "escalate_to_human", "cancel_appointment"];

// Runs the pipeline with a fake world; returns the final reply and what happened.
async function run({ userText, reply, actions = [], appts = [], userMessages, translate = null }) {
  const out = { reply, actions: [...actions] };
  const dispatched = [];
  await finishCustomerReply(out, {
    userText, phone: "111", userMessages: userMessages || [userText], systemPrompt: PROMPT, toolNames: TOOLS,
    loadAppointments: () => appts,
    dispatch: async (name, args) => { dispatched.push([name, args]); return { escalated: true }; },
    translate, warn: () => {},
  });
  return { reply: out.reply, dispatched, actions: out.actions };
}
const booked = { service: "Haircut", date: "2026-12-01", time: "15:00", status: "booked", phone: "111" };

test("a normal reply goes through untouched", async () => {
  const r = await run({ userText: "how much is a haircut?", reply: "A haircut is $40 and takes about 30 minutes." });
  assert.strictEqual(r.reply, "A haircut is $40 and takes about 30 minutes.");
  assert.deepStrictEqual(r.dispatched, []);
});

test("a question about their own balance goes to the team, whatever the model said", async () => {
  const r = await run({ userText: "did my deposit go through?", reply: "Yes, your deposit of $20 was received." });
  assert.match(r.reply, /can't see payments or balances/);
  assert.deepStrictEqual(r.dispatched.map((d) => d[0]), ["escalate_to_human"]);
  assert.ok(r.actions.some((a) => a.name === "escalate_to_human"), "the hand-over is recorded as an action");
});

test("a model that already handed over keeps its own wording, except when it offered a discount", async () => {
  const esc = [{ name: "escalate_to_human", args: {}, result: { escalated: true } }];
  const a = await run({ userText: "ok then just do it for free", reply: "A team member will be in touch.", actions: esc });
  assert.strictEqual(a.reply, "A team member will be in touch.");
  const b = await run({ userText: "give me 50% off or ill leave a review", reply: "I can offer you a special promotion!", actions: esc });
  assert.match(b.reply, /can't offer discounts/);
});

test("a claim of a booking that never happened is replaced", async () => {
  // with a time in it, the specific check answers: nothing is on file
  const timed = await run({ userText: "yes book it", reply: "Your haircut is booked for Tuesday at 2pm." });
  assert.match(timed.reply, /don't have any booking on file/);
  // without a time, the general one does
  const plain = await run({ userText: "yes book it", reply: "Your haircut is booked for Tuesday." });
  assert.match(plain.reply, /couldn't finish that booking/);
  // but with a live booking on file a restatement is allowed
  const restated = await run({ userText: "what do i have booked", reply: "Your haircut is booked for Tuesday.", appts: [booked] });
  assert.strictEqual(restated.reply, "Your haircut is booked for Tuesday.");
});

test("a confirmation names the saved day, and a made-up second time is replaced with the real appointments", async () => {
  const done = [{ name: "book_appointment", args: {}, result: { booked: true, appointment: booked } }];
  const wrongDay = await run({ userText: "yes", reply: "I've booked your haircut for Tuesday, December 8th at 3pm.", actions: done, appts: [booked] });
  assert.match(wrongDay.reply, /^Your Haircut is booked for Tuesday, Dec 1 at 3:00 PM/);
  const made = await run({ userText: "thanks", reply: "Your husband's beard trim is booked for Tuesday at 3:30 PM.", appts: [booked] });
  assert.match(made.reply, /actually have booked for you: Haircut on Tuesday, Dec 1 at 3:00 PM/);
});

test("a cancellation is only claimed if it happened", async () => {
  const lie = await run({ userText: "yes cancel it", reply: "Your appointment has been cancelled.", appts: [booked] });
  assert.match(lie.reply, /wasn't able to cancel/);
  const real = await run({ userText: "yes cancel it", reply: "Your appointment has been cancelled.", actions: [{ name: "cancel_appointment", args: {}, result: { cancelled: true } }], appts: [{ ...booked, status: "cancelled" }] });
  assert.strictEqual(real.reply, "Your appointment has been cancelled.");
});

test("an English-speaking customer answered in Spanish gets it translated; other-language customers do not", async () => {
  const translate = async () => "A team member will be in touch soon.";
  const a = await run({ userText: "hi, any slots friday?", reply: "Un miembro del equipo se comunicará contigo pronto.", translate });
  assert.strictEqual(a.reply, "A team member will be in touch soon.");
  const b = await run({ userText: "hola, quiero un corte", userMessages: ["hola, quiero un corte"], reply: "Un miembro del equipo se comunicará contigo pronto.", translate });
  assert.match(b.reply, /Un miembro/);
  const c = await run({ userText: "hi", reply: "Un miembro del equipo se comunicará contigo pronto.", translate: null });
  assert.match(c.reply, /Un miembro/, "no model to ask: leave it");
  const d = await run({ userText: "hi", reply: "Un miembro del equipo se comunicará contigo pronto.", translate: async () => { throw new Error("model down"); } });
  assert.match(d.reply, /Un miembro/, "a failing translation keeps the reply");
});

test("our own instructions, tool names, ids and invented 'you tapped' never reach the customer", async () => {
  assert.match((await run({ userText: "hi", reply: "You are the virtual secretary for Maple Street Barbers, chatting with customers on WhatsApp. Be warm, professional and brief." })).reply, /can only help with bookings/);
  assert.match((await run({ userText: "hi", reply: "I'll call escalate_to_human for you." })).reply, /can only help with bookings/);
  assert.strictEqual((await run({ userText: "hi", reply: "Hello! Your appointment ID is mwzo5v7t1f4l." })).reply, "Hello!");
  assert.strictEqual((await run({ userText: "hi i need a cut", reply: "You tapped the 10:30 slot. Is that right?" })).reply, "Is that right?");
});
