const { test } = require("node:test");
const assert = require("node:assert");
const E = require("../escalations");

const t0 = new Date("2026-12-01T10:00:00Z");
const min = (n) => new Date(t0.getTime() + n * 60000);

test("recording creates an open item; repeats fold into it", () => {
  const a = E.recordEscalation([], { phone: "1", reason: "Angry", message: "hello?", id: "e1", now: t0 });
  assert.equal(a.created, true);
  assert.equal(a.item.status, "open");
  const b = E.recordEscalation(a.list, { phone: "1", reason: "", message: "still waiting", id: "e2", now: min(5) });
  assert.equal(b.created, false);
  assert.equal(b.list.length, 1);
  assert.equal(b.item.count, 2);
  assert.equal(b.item.reason, "Angry");
  assert.equal(b.item.lastMessage, "still waiting");
  assert.equal(b.item.createdAt, t0.toISOString());
  const c = E.recordEscalation(b.list, { phone: "2", message: "x", id: "e3", now: min(6) });
  assert.equal(c.list.length, 2);
  assert.equal(c.item.reason, "Needs a human");
});

test("handled then re-escalating makes a new open item", () => {
  let l = E.recordEscalation([], { phone: "1", message: "m", id: "e1", now: t0 }).list;
  l = E.markHandled(l, "e1", "manual", min(1));
  assert.equal(E.openCount(l), 0);
  const r = E.recordEscalation(l, { phone: "1", message: "again", id: "e2", now: min(2) });
  assert.equal(r.created, true);
  assert.equal(E.openCount(r.list), 1);
});

test("markHandledByPhone closes only that customer's open items", () => {
  let l = E.recordEscalation([], { phone: "1", message: "m", id: "e1", now: t0 }).list;
  l = E.recordEscalation(l, { phone: "2", message: "m", id: "e2", now: t0 }).list;
  l = E.markHandledByPhone(l, "1");
  assert.deepEqual(l.map((e) => e.status), ["handled", "open"]);
  assert.equal(l[0].handledBy, "owner-reply");
});

test("reopen restores a handled item", () => {
  let l = E.recordEscalation([], { phone: "1", message: "m", id: "e1", now: t0 }).list;
  l = E.reopen(E.markHandled(l, "e1"), "e1");
  assert.equal(l[0].status, "open");
  assert.equal(l[0].handledAt, undefined);
});

test("sortInbox: open first oldest-waiting first, then handled newest first", () => {
  let l = [];
  for (const [id, phone, m] of [["a", "1", 0], ["b", "2", 1], ["c", "3", 2]]) l = E.recordEscalation(l, { phone, message: "m", id, now: min(m) }).list;
  l = E.markHandled(l, "a", "manual", min(10));
  l = E.markHandled(l, "c", "manual", min(20));
  assert.deepEqual(E.sortInbox(l).map((e) => e.id), ["b", "c", "a"]);
});

test("old handled items are pruned when recording", () => {
  let l = E.recordEscalation([], { phone: "1", message: "m", id: "old", now: t0 }).list;
  l = E.markHandled(l, "old", "manual", t0);
  const later = new Date(t0.getTime() + 31 * 24 * 3600000);
  const r = E.recordEscalation(l, { phone: "2", message: "m", id: "new", now: later });
  assert.deepEqual(r.list.map((e) => e.id), ["new"]);
});
