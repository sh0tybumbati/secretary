// ── First-run setup checklist ─────────────────────────────────────────────────
// Pure: given a snapshot of the app's state, say which setup steps are done and where
// each unfinished one is fixed. index.js gathers the snapshot; the dashboard renders it.
// Steps complete themselves as the owner does the work — nothing to tick by hand.

const nonEmpty = (s) => String(s || "").trim().length > 0;

// state: { businessName, services, scheduleSaved, kbLength, testedChat, whatsapp, ownerPhone,
//          llm: { provider, hasKey, reachable } }
function computeSteps(state) {
  const llm = state.llm || {};
  const local = (llm.provider || "local") === "local";
  const steps = [
    {
      id: "business", title: "Describe your business",
      desc: "Add your business name and the services you offer, so Hisho can talk about them.",
      done: nonEmpty(state.businessName) && nonEmpty(state.services),
      action: { view: "settings", anchor: "#s-BUSINESS_NAME", label: "Open settings" },
    },
    {
      id: "hours", title: "Set your hours & holidays",
      desc: "Hisho only offers times that fit. Review the weekly hours, add closures and how long each service takes.",
      done: !!state.scheduleSaved,
      action: { view: "settings", anchor: "#schedule-section", label: "Set hours" },
    },
    {
      id: "ai", title: "Connect an AI model",
      desc: local
        ? "Start LM Studio's local server (port 1234) with a chat model loaded — or pick a cloud provider in Settings."
        : "Add your API key so Hisho can think.",
      done: local ? !!llm.reachable : !!llm.hasKey,
      action: { view: "settings", anchor: local ? "#s-LM_STUDIO_URL" : "#s-LLM_API_KEY", label: "AI settings" },
    },
    {
      id: "kb", title: "Teach it a few facts",
      desc: "Prices, policies, address — anything customers ask. It escalates what it doesn't know instead of guessing.",
      done: (state.kbLength || 0) >= 40,
      action: { view: "kb", anchor: "#kb-content", label: "Open knowledge base" },
    },
    {
      id: "test", title: "Try it as a customer",
      desc: "Chat with your bot in the Test Customer — nothing is sent to WhatsApp. Book something and see what happens.",
      done: !!state.testedChat,
      action: { view: "preview", anchor: "#preview-input", label: "Open Test Customer" },
    },
    {
      id: "whatsapp", title: "Connect WhatsApp", optional: true,
      desc: "When you're ready to go live, add your WhatsApp Business token and phone ID.",
      done: !!state.whatsapp,
      action: { view: "settings", anchor: "#s-WHATSAPP_TOKEN", label: "WhatsApp settings" },
    },
    {
      id: "owner", title: "Add your phone for alerts", optional: true,
      desc: "Escalation alerts and the morning digest are sent to your Owner Phone.",
      done: nonEmpty(state.ownerPhone),
      action: { view: "settings", anchor: "#s-OWNER_PHONE", label: "Add phone" },
    },
  ];
  const required = steps.filter((s) => !s.optional);
  const requiredDone = required.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done && !s.optional) || steps.find((s) => !s.done) || null;
  return {
    steps,
    requiredDone,
    requiredTotal: required.length,
    ready: requiredDone === required.length,
    nextId: next ? next.id : null,
    allDone: steps.every((s) => s.done),
  };
}

module.exports = { computeSteps };
