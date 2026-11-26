// ── Optional password protection ──────────────────────────────────────────────
// Hisho was built to run on your own computer, where anyone who can reach the page
// already has your machine. If you host it online, set ADMIN_PASSWORD and the
// dashboard (and every /admin API) asks for it via HTTP Basic auth. The WhatsApp
// webhook and /health stay open — Meta has to reach them.
const crypto = require("crypto");

const OPEN_PATHS = [/^\/webhook(\/|$)/, /^\/health$/];

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// → true when the Authorization header carries the right password (any username).
function checkBasic(header, password) {
  const m = /^Basic\s+(.+)$/i.exec(header || "");
  if (!m) return false;
  const decoded = Buffer.from(m[1], "base64").toString("utf8");
  const i = decoded.indexOf(":");
  return i >= 0 && safeEqual(decoded.slice(i + 1), password);
}

function basicAuth(password) {
  return (req, res, next) => {
    if (OPEN_PATHS.some((re) => re.test(req.path))) return next();
    if (checkBasic(req.headers.authorization, password)) return next();
    res.set("WWW-Authenticate", 'Basic realm="Hisho", charset="UTF-8"');
    res.status(401).send("Password required");
  };
}

module.exports = { basicAuth, checkBasic };
