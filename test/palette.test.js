const { test } = require("node:test");
const assert = require("node:assert");
const F = require("../public/fuzzy");
const { searchEntities } = require("../search");

test("fuzzy: every token must match; word starts beat mid-word beat loose letters", () => {
  assert.equal(F.score("zzz", "Knowledge Base").score, 0);
  assert.equal(F.score("calendar book", "Calendar").score, 0, "all tokens required");
  assert.ok(F.score("cal", "Calendar").score > F.score("cal", "Local settings").score);
  assert.ok(F.score("set", "Settings").score > F.score("set", "Reset chat").score, "prefix beats mid-word");
  assert.ok(F.score("book", "Book a visit").score > F.score("book", "Notebook").score);
  assert.ok(F.score("bkng", "Booking").score > 0 && F.score("bkng", "Booking").score < F.score("book", "Booking").score, "loose match is weaker");
  assert.equal(F.score("bk", "Booking").score, 0, "short tokens don't match loosely");
  assert.equal(F.score("", "anything").score, 1);
});

test("fuzzy: rank orders, highlights and merges marks; extra texts are weaker", () => {
  const items = [{ t: "Reset chat", k: "clear" }, { t: "Settings", k: "preferences config" }, { t: "Bentos", k: "settings widgets" }];
  const r = F.rank("sett", items, (i) => [i.t, i.k]);
  assert.deepEqual(r.map((x) => x.item.t), ["Settings", "Bentos"]);
  assert.deepEqual(r[0].marks, [[0, 4]]);
  assert.deepEqual(r[1].marks, [], "no highlight when it matched via keywords");
  assert.deepEqual(F.mergeMarks([[0, 2], [2, 4], [6, 8], [1, 3]]), [[0, 4], [6, 8]]);
  assert.deepEqual(F.rank("ai ko", [{ t: "Aiko Tanaka" }], (i) => i.t)[0].marks, [[0, 4]], "adjacent token matches merge into one highlight");
});

const data = {
  appointments: [
    { id: "a1", phone: "111", customerName: "Aiko Tanaka", service: "Haircut", date: "2026-12-02", time: "11:00", status: "booked" },
    { id: "a2", phone: "111", customerName: "Aiko Tanaka", service: "Color", date: "2026-11-01", time: "10:00", status: "booked" },
    { id: "a3", phone: "222", customerName: "Ben Carter", service: "Haircut", date: "2026-12-05", time: "09:00", status: "cancelled" },
    { id: "a4", phone: "__preview__", customerName: "Tester", service: "Haircut", date: "2026-12-06", time: "09:00", status: "booked" },
  ],
  escalations: [{ id: "e1", phone: "111", status: "open", reason: "Charged twice", lastMessage: "refund pls" }, { id: "e2", phone: "222", status: "handled", reason: "Old", lastMessage: "" }],
  gaps: [{ question: "Do you do bridal packages?", count: 3 }, { question: "Is there parking?", count: 1 }],
  bentos: [{ title: "Revenue (30d)", emoji: "💰", source: "appointments", measure: "sum" }],
};

test("entity search: customers, appointments (upcoming first), open escalations, gaps, bentos", () => {
  const r = searchEntities("aiko", data, { today: "2026-12-01" });
  const types = r.map((x) => x.type);
  assert.deepEqual(types.filter((t) => t === "customer").length, 1);
  assert.equal(r.find((x) => x.type === "customer").subtitle, "111 · 2 bookings · last Dec 2");
  const appts = r.filter((x) => x.type === "appointment");
  assert.deepEqual(appts.map((a) => a.target.id), ["a1", "a2"], "upcoming before past");
  assert.equal(r.find((x) => x.type === "escalation").subtitle, "Charged twice");
  assert.deepEqual(searchEntities("haircut", data, { today: "2026-12-01" }).filter((x) => x.type === "appointment").map((a) => a.target.id), ["a1", "a3"]);
});

test("entity search: AND semantics, status/date words, exclusions, limits", () => {
  assert.deepEqual(searchEntities("aiko color", data).filter((x) => x.type === "appointment").map((a) => a.target.id), ["a2"]);
  assert.equal(searchEntities("cancelled", data).filter((x) => x.type === "appointment")[0].target.id, "a3");
  assert.ok(searchEntities("dec 5", data).some((x) => x.target.id === "a3"));
  assert.ok(!searchEntities("tester", data).length, "the Test Customer's data is never listed");
  assert.ok(!searchEntities("old", data).some((x) => x.type === "escalation"), "handled escalations are hidden");
  assert.equal(searchEntities("bridal", data)[0].subtitle, "Knowledge gap · asked 3×");
  assert.equal(searchEntities("revenue", data)[0].icon, "💰");
  assert.deepEqual(searchEntities("   ", data), []);
  assert.deepEqual(searchEntities("zzzzzz", data), []);
  const many = { appointments: Array.from({ length: 30 }, (_, i) => ({ id: "x" + i, phone: "p" + i, customerName: "Sam " + i, service: "Cut", date: "2026-12-10", time: "10:00" })) };
  assert.equal(searchEntities("sam", many, { perType: 4 }).filter((x) => x.type === "customer").length, 4);
});
