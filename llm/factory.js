const { isToolsError } = require("./capability");

// buildNative() -> nativeComplete(messages, schemas)
// buildJson()   -> jsonComplete(messages, schemas)
// cache: from makeCapabilityCache()
function makeComplete({ provider, model, cache, buildNative, buildJson }) {
  let jsonComplete = null;
  const json = () => (jsonComplete ||= buildJson());

  let nativeComplete = null;
  const native = () => (nativeComplete ||= buildNative());

  return async function complete(messages, schemas) {
    if (cache.mode(provider, model) === "json") {
      return json()(messages, schemas);
    }
    try {
      return await native()(messages, schemas);
    } catch (err) {
      if (isToolsError(err)) {
        cache.downgrade(provider, model);
        return json()(messages, schemas);
      }
      throw err;
    }
  };
}

module.exports = { makeComplete };
