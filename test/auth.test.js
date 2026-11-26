const { test } = require("node:test");
const assert = require("node:assert");
const { basicAuth, checkBasic } = require("../auth");

const hdr = (user, pass) => "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");

test("checkBasic accepts the right password with any username, rejects the rest", () => {
  assert.equal(checkBasic(hdr("me", "s3cret"), "s3cret"), true);
  assert.equal(checkBasic(hdr("", "s3cret"), "s3cret"), true);
  assert.equal(checkBasic(hdr("me", "wrong"), "s3cret"), false);
  assert.equal(checkBasic(hdr("me", "s3cret!"), "s3cret"), false);
  assert.equal(checkBasic("Bearer abc", "s3cret"), false);
  assert.equal(checkBasic(undefined, "s3cret"), false);
  assert.equal(checkBasic("Basic !!!notbase64", "s3cret"), false);
  assert.equal(checkBasic(hdr("me", "pa:ss"), "pa:ss"), true, "colons in the password are fine");
});

test("middleware protects the dashboard and admin API but not the webhook or health", () => {
  const mw = basicAuth("pw");
  const run = (path, authorization) => {
    const out = { next: false, status: null, headers: {} };
    mw({ path, headers: { authorization } }, { set: (k, v) => { out.headers[k] = v; }, status(c) { out.status = c; return this; }, send() {} }, () => { out.next = true; });
    return out;
  };
  assert.equal(run("/", undefined).status, 401);
  assert.match(run("/admin/appointments", undefined).headers["WWW-Authenticate"], /Basic/);
  assert.equal(run("/admin/appointments", hdr("x", "pw")).next, true);
  assert.equal(run("/webhook", undefined).next, true);
  assert.equal(run("/health", undefined).next, true);
  assert.equal(run("/calendar/abc123XYZ.ics", undefined).next, true, "calendar apps cannot send a password; the feed has its own token");
  assert.equal(run("/calendar/../admin/backup.ics", undefined).status, 401);
  assert.equal(run("/calendar/abc.ics/extra", undefined).status, 401);
  assert.equal(run("/webhooks-evil", undefined).status, 401);
});
