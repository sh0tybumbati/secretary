// Static-preview shim: lets the admin UI run with no server (GitHub Pages).
// Loaded only by site/demo/index.html (written by scripts/build-static-demo.js). Reads come from snapshot.json,
// the suggested chat prompts replay the real scripted assistant's recorded replies, and everything else that would
// change data answers with a friendly "not saved" message.
(function () {
  var realFetch = window.fetch.bind(window);
  var data = null;
  var ready = realFetch("snapshot.json").then(function (r) { return r.json(); }).then(function (d) { data = d; });
  var NOTE = "This is a static preview — changes aren't saved. Run the live demo or your own copy to try everything.";
  var json = function (obj, status) { return new Response(JSON.stringify(obj), { status: status || 200, headers: { "content-type": "application/json" } }); };

  function reply(kind, message) {
    var table = data.replies[kind] || {};
    var hit = table[String(message || "").trim().toLowerCase()];
    if (hit) return hit;
    var any = table[Object.keys(table)[0]] || {};
    var out = JSON.parse(JSON.stringify(any));
    out.reply = "This is a static preview, so I can only answer the suggested messages. Tap one of the examples — or open the live demo to chat freely.";
    out.escalated = false; out.bookings = []; out.actions = []; out.chips = [];
    return out;
  }

  document.addEventListener("DOMContentLoaded", function () {
    var n = document.getElementById("demo-note");
    if (n) n.textContent = " · static preview: browse freely and tap the suggested messages — nothing is saved";
  });

  window.fetch = function (input, init) {
    var url;
    try { url = new URL(typeof input === "string" ? input : input.url, location.href); } catch (e) { return realFetch(input, init); }
    var p = url.pathname.replace(/^.*?(\/(admin|demo|health)(\/|$))/, "$1");
    if (url.origin !== location.origin || !/^\/(admin|demo|health)(\/|$)/.test(p)) return realFetch(input, init);
    var method = ((init && init.method) || (typeof input !== "string" && input.method) || "GET").toUpperCase();

    return ready.then(function () {
      if (method === "GET") {
        var hit = data.snapshot[p + url.search] || data.snapshot[p];
        if (hit !== undefined) return json(hit);
        if (p === "/admin/search") return json({ results: [] });
        return json({ error: "Not part of the static preview" }, 404);
      }
      var body = {};
      try { body = JSON.parse((init && init.body) || "{}"); } catch (e) {}
      if (p === "/admin/simulate") return json(reply("simulate", body.message));
      if (p === "/admin/chat") return json(reply("chat", body.message));
      if (p === "/admin/simulate/reset") return json({ ok: true });
      if (p === "/demo/reset") { setTimeout(function () { location.reload(); }, 50); return json({ ok: true }); }
      return json({ ok: false, error: NOTE, message: NOTE }, 403);
    });
  };
})();
