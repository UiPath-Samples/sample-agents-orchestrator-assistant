// Defang: makes link and image syntax inert in every string a tool returns, so text
// planted in Orchestrator data (a job message, a queue item note) cannot render as a
// link or image in a markdown chat, even when the model repeats it word for word.
// Embedded at the /* @defang */ marker of tools/shape.js and of the last step of each
// batch workflow, by scripts/generate-tools.mjs and scripts/render-workflow-steps.mjs;
// there is one copy of the rules, here. It defines `defang(value)`, a deep copy in which
// string values and object keys are defanged (a key that collides with an earlier one
// after defang is dropped); numbers, booleans and null are left alone:
//   http: and https: (any case) before / or \  ->  hxxp: and hxxps:   (so http://, https:\\ and http:/\ too)
//   ](                               ->  ] (      (inline link and image syntax)
//   ]:  anywhere                     ->  ] :      (reference definitions, however nested)
//   <scheme:  for any scheme         ->  < scheme:   (autolinks: <javascript:...>, <data:...>, <ftp://...>, <mailto:...>)
//   <img <a <iframe <svg <video <audio <source <link <object <embed <image <input
//   <picture <track <frame <frameset <base <meta <style <body <form <math  ->  < img ...
// Applying it twice gives the same result as once.
const defangText = function (text) {
  return text
    .replace(/http(s?):(?=[\/\\])/gi, function (m, s) { return "hxxp" + s.toLowerCase() + ":"; })
    .replace(/\]\(/g, "] (")
    .replace(/\]:/g, "] :")
    .replace(/<(?=(?:img|a|iframe|svg|video|audio|source|link|object|embed|image|input|picture|track|frame|frameset|base|meta|style|body|form|math)(?:[\s\/>]|$))/gi, "< ")
    .replace(/<(?=[a-z][a-z0-9+.-]{1,31}:)/gi, "< ");
};
const defang = function (value) {
  if (typeof value === "string") return defangText(value);
  if (Array.isArray(value)) return value.map(defang);
  if (value === null || typeof value !== "object") return value;
  let out = {};
  // Keys seen so far, prefixed so that no key can match an inherited name.
  const seen = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = defangText(keys[i]);
    if (("k:" + key) in seen) continue;
    seen["k:" + key] = true;
    const v = defang(value[keys[i]]);
    // A computed key in a literal defines an own property, so "__proto__" stays data.
    if (key === "__proto__") out = { ...out, ["__proto__"]: v };
    else out[key] = v;
  }
  return out;
};
