const { test } = require("node:test");
const assert = require("node:assert");
const I = require("../interactive");

test("buttons respect Meta limits (3 buttons, 20-char titles)", () => {
  const m = I.buttonsMessage("Pick", [1, 2, 3, 4].map((n) => ({ id: "id" + n, title: "A very long button title number " + n })));
  assert.equal(m.buttons.length, 3);
  assert.ok(m.buttons.every((b) => b.title.length <= 20));
  assert.equal(I.buttonsMessage("", [{ id: "a", title: "x" }]).body, "Please choose an option:");
  assert.equal(I.buttonsMessage("x".repeat(2000), [{ id: "a", title: "x" }]).body.length, 1024);
});

test("list rows respect limits (10 rows, 24-char titles, 72-char descriptions)", () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({ id: "r" + i, title: "Row title that is much too long " + i, description: "d".repeat(100) }));
  const m = I.listMessage("Pick", rows);
  assert.equal(m.rows.length, 10);
  assert.ok(m.rows.every((r) => r.title.length <= 24 && r.description.length <= 72));
});

test("choicesMessage: buttons for short 2–3 options, a list otherwise, null for <2", () => {
  assert.equal(I.choicesMessage("?", ["Yes", "No"]).type, "buttons");
  assert.equal(I.choicesMessage("?", ["Haircut", "Beard trim", "Both", "Kids cut"]).type, "list");
  assert.equal(I.choicesMessage("?", ["A very long option that cannot be a button", "B"]).type, "list");
  assert.equal(I.choicesMessage("?", ["Only one"]), null);
  assert.equal(I.choicesMessage("?", ["Same", " Same ", "Same"]), null); // duplicates collapse to one option
  assert.deepEqual(I.choicesMessage("?", ["Yes", "Yes", "No"]).buttons.map((b) => b.title), ["Yes", "No"]);
});

test("slotsMessage builds a list with parseable ids, samples evenly past 10, null when empty", () => {
  const slots = ["09:00", "09:30", "13:00"].map((time) => ({ time }));
  const m = I.slotsMessage("Pick a time", { date: "2026-12-08", service: "Cut", slots, minutes: 45 });
  assert.equal(m.type, "list");
  assert.deepEqual(m.rows.map((r) => r.title), ["9:00 AM", "9:30 AM", "1:00 PM"]);
  assert.equal(m.rows[0].id, "slot|2026-12-08|09:00|Cut");
  assert.match(m.rows[0].description, /Tue, Dec 8 · 45 min/);
  const many = Array.from({ length: 24 }, (_, i) => ({ time: `${String(8 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}` }));
  const big = I.slotsMessage("x", { date: "2026-12-08", slots: many });
  assert.equal(big.rows.length, 10);
  assert.equal(big.rows[0].title, "8:00 AM");
  assert.equal(big.rows[9].title, "7:30 PM");
  assert.equal(I.slotsMessage("x", { date: "2026-12-08", slots: [] }), null);
  assert.equal(I.slotsMessage("x", { date: "2026-12-08", service: "A|B", slots }).rows[0].id.split("|").length, 4); // pipes in service names can't break ids
});

test("toMeta produces valid Cloud API payloads", () => {
  const b = I.toMeta("123", I.reminderMessage("Reminder", "appt1"));
  assert.equal(b.type, "interactive");
  assert.equal(b.interactive.type, "button");
  assert.deepEqual(b.interactive.action.buttons.map((x) => x.reply.id), ["rem|confirm|appt1", "rem|resched|appt1", "rem|cancel|appt1"]);
  assert.ok(b.interactive.action.buttons.every((x) => x.reply.title.length <= 20));
  const l = I.toMeta("123", I.ratingMessage("Rate"));
  assert.equal(l.interactive.type, "list");
  assert.equal(l.interactive.action.sections[0].rows.length, 5);
  assert.equal(l.interactive.action.button, "Rate us");
});

test("plainFallback numbers the options", () => {
  const t = I.plainFallback(I.choicesMessage("Which?", ["Cut", "Color"]));
  assert.match(t, /Which\?\n\n1\. Cut\n2\. Color\n\nReply with your choice\./);
});

test("parseIncoming + resolveIncoming turn taps into text / actions", () => {
  assert.deepEqual(I.resolveIncoming(I.parseIncoming({ type: "text", text: { body: "hi" } })), { text: "hi" });
  const btn = (id, title) => ({ type: "interactive", interactive: { type: "button_reply", button_reply: { id, title } } });
  const lst = (id, title) => ({ type: "interactive", interactive: { type: "list_reply", list_reply: { id, title } } });
  assert.deepEqual(I.resolveIncoming(I.parseIncoming(btn("rem|cancel|a1", "❌ Cancel"))), { text: "❌ Cancel", action: { type: "reminder", kind: "cancel", apptId: "a1" } });
  assert.deepEqual(I.resolveIncoming(I.parseIncoming(lst("fb|4", "⭐⭐⭐⭐ Good"))), { text: "4" });
  assert.equal(I.resolveIncoming(I.parseIncoming(lst("slot|2026-12-08|13:00|Cut", "1:00 PM"))).text, "I'd like the 1:00 PM slot on Tue, Dec 8 (2026-12-08 13:00) for a Cut.");
  assert.equal(I.resolveIncoming(I.parseIncoming(lst("slot|2026-12-08|09:30|", "9:30 AM"))).text, "I'd like the 9:30 AM slot on Tue, Dec 8 (2026-12-08 09:30).");
  assert.deepEqual(I.resolveIncoming(I.parseIncoming(btn("opt|1", "Beard trim"))), { text: "Beard trim" });
  assert.equal(I.parseIncoming({ type: "image" }), null);
  assert.equal(I.resolveIncoming(null), null);
});
