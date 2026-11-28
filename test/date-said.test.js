const test = require("node:test");
const assert = require("node:assert");
const { datesNamed, dateProblem } = require("../tools");

const SAT = new Date(2026, 10, 28, 9, 0);   // Saturday 28 Nov 2026

test("weekday names resolve to the coming day", () => {
  assert.deepStrictEqual(datesNamed("anything tuesday afternoon?", SAT), ["2026-12-01"]);
  assert.deepStrictEqual(datesNamed("Can I book a haircut Monday 8am", SAT), ["2026-11-30"]);
  assert.deepStrictEqual(datesNamed("fri works", SAT), ["2026-12-04"]);
  assert.deepStrictEqual(datesNamed("thus we agree", SAT), []);
  assert.deepStrictEqual(datesNamed("tomorrow please", SAT), ["2026-11-29"]);
  assert.deepStrictEqual(datesNamed("saturday", SAT), ["2026-11-28"]);
});

test("'next <day>' accepts either reading; other forms of date are understood", () => {
  assert.deepStrictEqual(datesNamed("next tuesday", SAT).sort(), ["2026-12-01", "2026-12-08"]);
  assert.deepStrictEqual(datesNamed("December 5th", SAT), ["2026-12-05"]);
  assert.deepStrictEqual(datesNamed("the 5th of dec", SAT), ["2026-12-05"]);
  assert.deepStrictEqual(datesNamed("2026-12-03", SAT), ["2026-12-03"]);
  assert.deepStrictEqual(datesNamed("12月5日にお願いします", SAT), ["2026-12-05"]);
  assert.deepStrictEqual(datesNamed("金曜日の10時", SAT), ["2026-12-04"]);
  assert.deepStrictEqual(datesNamed("january 2", SAT), ["2027-01-02"]);
});

test("a booking date has to match the day the customer named", () => {
  assert.strictEqual(dateProblem("2026-12-01", "tuesday afternoon", "", SAT), null);
  assert.match(dateProblem("2026-12-08", "tuesday afternoon", "", SAT), /tuesday 2026-12-01/);
  assert.match(dateProblem("2026-12-05", "Monday 8am", "", SAT), /monday 2026-11-30/);
  assert.strictEqual(dateProblem("2026-12-05", "yes please", "We have Saturday December 5 at 9", SAT), null);   // customer accepted the assistant's offer
  assert.match(dateProblem("2026-12-06", "yes please", "We have Saturday December 5 at 9", SAT), /saturday 2026-12-05/);
  assert.strictEqual(dateProblem("2026-12-01", "hello", "hi", SAT), null);                                  // nothing named: nothing to check
});

const { resolveDate } = require("../tools");
test("the day the customer means is settled by their latest words, then the assistant's offer", () => {
  const mk = (userMsgs, lastAssistant = "") => ({ userMsgs, userText: userMsgs[userMsgs.length - 1], lastAssistant });
  assert.strictEqual(resolveDate(mk(["Can I book a haircut Monday 8am", "ok 9am then", "yes"]), SAT), "2026-11-30");
  assert.strictEqual(resolveDate(mk(["anything tuesday?", "yes"], "Tuesday is full. How about Wednesday?"), SAT), "2026-12-02");   // accepted the offer
  assert.strictEqual(resolveDate(mk(["anything tuesday?", "actually thursday"]), SAT), "2026-12-03");
  assert.strictEqual(resolveDate(mk(["hi", "yes"]), SAT), null);
  assert.strictEqual(resolveDate(mk(["tuesday or wednesday?"]), SAT), null);   // two days: unclear
});

test("the customer's own day beats an assistant slip, but not a real alternative", () => {
  const mk = (userMsgs, lastAssistant) => ({ userMsgs, userText: userMsgs[userMsgs.length - 1], lastAssistant });
  // customer asked Friday; the assistant wrongly said Saturday the 28th: Friday stays
  assert.strictEqual(resolveDate(mk(["haircut friday 11am", "yes book it"], "Your appointment is booked for Saturday, November 28th at 11:00."), SAT), "2026-12-04");
  // an actual alternative is accepted
  assert.strictEqual(resolveDate(mk(["haircut friday 11am", "yes"], "Friday is fully booked. How about Saturday, December 5?"), SAT), "2026-12-05");
});
