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

const appr = (over = {}) => ({ kind: "cancel", apptId: "a1", from: { date: "2026-12-08", time: "10:00", service: "Haircut", customerName: "Aiko" }, to: null, ...over });

test("approval requests are their own inbox items: never merged into a normal escalation, and never closed by a chat reply", () => {
  let l = E.recordEscalation([], { phone: "1", reason: "Question", message: "hi?", id: "e1", now: t0 }).list;
  const r = E.recordApproval(l, { phone: "1", approval: appr(), reason: "Wants to cancel", id: "p1", now: min(1) });
  assert.equal(r.created, true);
  l = r.list;
  assert.equal(l.length, 2);
  assert.equal(l.find((e) => e.id === "p1").approval.status, "pending");
  // a later ordinary escalation from the same customer folds into e1, not into the approval
  l = E.recordEscalation(l, { phone: "1", message: "hello??", id: "e2", now: min(2) }).list;
  assert.equal(l.find((e) => e.id === "e1").count, 2);
  assert.equal(l.find((e) => e.id === "p1").count, 1);
  // the owner answering the customer in chat closes the conversation item but leaves the request waiting
  l = E.markHandledByPhone(l, "1");
  assert.deepEqual(l.map((e) => [e.id, e.status]), [["e1", "handled"], ["p1", "open"]]);
  assert.equal(E.pendingApprovals(l).length, 1);
});

test("asking twice for the same change doesn't pile up requests; a different change does", () => {
  let l = E.recordApproval([], { phone: "1", approval: appr({ kind: "reschedule", to: { date: "2026-12-09", time: "14:00" } }), reason: "move", id: "p1", now: t0 }).list;
  const again = E.recordApproval(l, { phone: "1", approval: appr({ kind: "reschedule", to: { date: "2026-12-10", time: "09:00" } }), reason: "move again", id: "p2", now: min(3) });
  assert.equal(again.created, false);
  assert.equal(again.list.length, 1);
  assert.deepEqual(again.item.approval.to, { date: "2026-12-10", time: "09:00" }, "the latest wish wins");
  assert.equal(E.recordApproval(again.list, { phone: "1", approval: appr({ kind: "cancel" }), reason: "cancel", id: "p3", now: min(4) }).created, true);
  assert.equal(E.recordApproval(again.list, { phone: "1", approval: appr({ apptId: "other" }), reason: "x", id: "p4", now: min(4) }).created, true);
});

test("resolving records the outcome; approvals sort ahead of other open items; handled ones keep their outcome", () => {
  let l = E.recordEscalation([], { phone: "2", message: "m", id: "old", now: t0 }).list;
  l = E.recordApproval(l, { phone: "1", approval: appr(), reason: "cancel", id: "p1", now: min(30) }).list;
  assert.deepEqual(E.sortInbox(l).map((e) => e.id), ["p1", "old"], "even though 'old' has waited longer");
  l = E.resolveApproval(l, "p1", "approved", min(31));
  const done = l.find((e) => e.id === "p1");
  assert.deepEqual([done.status, done.handledBy, done.approval.status], ["handled", "approved", "approved"]);
  assert.equal(E.openCount(l), 1);
  assert.deepEqual(E.resolveApproval(l, "old", "declined"), l, "only approval items can be resolved this way");
  assert.deepEqual(E.resolveApproval(l, "p1", "declined").find((e) => e.id === "p1").approval.status, "approved", "already decided");
});
