const test = require("node:test");
const assert = require("node:assert");
const { timeSaid } = require("../tools");

test("a booking time must be one that was actually said", () => {
  assert.ok(timeSaid("15:00", "Shave and haircut on December 1 at 3pm"));
  assert.ok(timeSaid("14:30", "how about 2:30 pm?"));
  assert.ok(timeSaid("10:00", "10am works"));
  assert.ok(timeSaid("09:00", "9 in the morning, say 9:00"));
  assert.ok(timeSaid("15:00", "I'm free at 15:00"));
  assert.ok(timeSaid("12:00", "noon is fine"));
  assert.ok(timeSaid("15:00", "午後3時でお願いします"));
  assert.ok(timeSaid("15:30", "3時半はどうですか"));
});

test("rejects a different time, even one a half hour or hours away", () => {
  assert.ok(!timeSaid("15:30", "Adrian Pratt, shave and haircut on December 1 at 3pm"));
  assert.ok(!timeSaid("10:00", "on December 8 at 3pm"));
  assert.ok(!timeSaid("15:00", "3:30pm please"));
  assert.ok(!timeSaid("03:00", "at 3pm"));
});

test("dates are not mistaken for times", () => {
  assert.ok(!timeSaid("12:00", "book 2026-12-01 for me"));
  assert.ok(!timeSaid("01:00", "on 12/1 please"));
});

const { timeProblem, countTimes } = require("../tools");
test("a bare yes only accepts a time the assistant actually proposed", () => {
  const list = "Pick a time: 09:00 | 09:30 | 10:00 | 10:30 | 17:00 | 17:30";
  assert.ok(countTimes(list) > 2);
  assert.strictEqual(countTimes("How about 2pm on 2026-12-01?"), 1);
  assert.strictEqual(countTimes("book 3 haircuts"), 0);
  // customer said yes after a one-time proposal: fine
  assert.strictEqual(timeProblem("14:00", { convoText: "Tuesday?\nHow about 2pm?\nyes", userConvo: "Tuesday?\nyes", lastAssistant: "How about 2pm on Tuesday?" }), null);
  // customer said yes after a list of slots: no time was chosen
  assert.match(timeProblem("17:30", { convoText: "x", userConvo: "can i book friday\nyup", lastAssistant: list }), /not chosen 17:30/);
  // a time the customer typed is always fine
  assert.strictEqual(timeProblem("17:00", { convoText: "x", userConvo: "friday 5pm", lastAssistant: list }), null);
});
