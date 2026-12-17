// Feature extractor shared by training (Node) and in-app inference (browser). No dependencies.
(function (root) {
  "use strict";
  const AMT = /-?\(?\$?\s?-?\d{0,4}(?:,\d{3})*[.,]\d{2}\)?-?/g;
  const norm = (s) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  function words(t) {
    return norm(t)
      .replace(AMT, " ")
      .replace(/[^a-z%#@]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 1)
      .slice(0, 8);
  }
  function shape(t) {
    const s = t.trim(),
      amts = s.match(AMT) || [],
      last = amts.length ? amts[amts.length - 1] : "";
    const letters = (s.match(/[A-Za-z]/g) || []).length,
      upper = (s.match(/[A-Z]/g) || []).length,
      digits = (s.match(/\d/g) || []).length;
    return {
      s,
      amts: amts.length,
      endAmt: /\d[.,]\d{2}\)?-?\s*[A-Z]{0,2}\s*$/.test(s),
      zero: /(^|[^\d])0[.,]00\)?\s*[A-Z]{0,2}\s*$/.test(s),
      neg: /-\s*\$?\d|\d-\s*$|\(\$?\d+[.,]\d{2}\)/.test(last),
      pct: /%/.test(s),
      qty: /^\s*\d{1,2}\s*[xX@]?\s+[A-Za-z#*]/.test(s),
      at: /@|\bea\b|\beach\b|c\/u/i.test(s),
      dollar: /\$/.test(s),
      letters,
      upper: letters ? upper / letters : 0,
      digits,
      onlyAmt: amts.length > 0 && !/[A-Za-z]{2,}/.test(s.replace(AMT, "")),
      len: s.length,
      time: /\d{1,2}:\d{2}/.test(s),
      date: /\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}/.test(s),
      long: /\d{5,}/.test(s),
    };
  }
  const TOTALW = /\b(total|totl|ttl|due|balance|totale)\b/;
  // rows: [{text,x0,y0,x1,y1,conf}], width/height of the photo (optional).
  function extract(rows, width, height) {
    const W = width || Math.max(1, ...rows.map((r) => r.x1 || 0)),
      H = height || Math.max(1, ...rows.map((r) => r.y1 || 0));
    const info = rows.map((r) => ({ ws: words(r.text), sh: shape(r.text) }));
    let seenTotal = false,
      seenItem = false;
    const out = [];
    const n = rows.length;
    for (let i = 0; i < n; i++) {
      const r = rows[i],
        { ws, sh } = info[i],
        f = [];
      for (const w of ws.slice(0, 4)) f.push("w:" + w);
      if (ws.length) f.push("w0:" + ws[0]);
      if (ws.length > 1) f.push("w01:" + ws[0] + "_" + ws[1]);
      const head = ws.slice(0, 3).join(" ");
      for (let k = 0; k + 3 <= head.length && k < 12; k++)
        f.push("c:" + head.slice(k, k + 3));
      for (const [k, v] of Object.entries(sh))
        if (typeof v === "boolean" && v) f.push("s:" + k);
      f.push("n:amts" + Math.min(sh.amts, 3));
      f.push("n:words" + Math.min(ws.length, 4));
      if (!ws.length) f.push("s:nowords");
      if (seenTotal) f.push("ctx:afterTotal");
      if (seenItem) f.push("ctx:afterItemish");
      const pos = n > 1 ? i / (n - 1) : 0;
      f.push("pos:" + Math.min(4, Math.floor(pos * 5)));
      const y = r.y0 != null ? r.y0 / H : pos;
      f.push("y:" + Math.min(4, Math.floor(y * 5)));
      if (r.x0 != null) {
        f.push("x0:" + Math.min(4, Math.floor((r.x0 / W) * 5)));
        f.push("wd:" + Math.min(4, Math.floor(((r.x1 - r.x0) / W) * 5)));
      }
      if (r.conf != null)
        f.push(
          "conf:" + (r.conf >= 0.97 ? "hi" : r.conf >= 0.9 ? "mid" : "lo"),
        );
      f.push("up:" + (sh.upper > 0.8 ? "hi" : sh.upper > 0.3 ? "mid" : "lo"));
      for (const [d, tag] of [
        [-1, "p"],
        [1, "nx"],
      ]) {
        const j = i + d;
        if (j < 0 || j >= n) {
          f.push(tag + ":none");
          continue;
        }
        const o = info[j];
        if (o.ws.length) f.push(tag + "w0:" + o.ws[0]);
        f.push(tag + ":amt" + (o.sh.endAmt ? 1 : 0));
        if (o.sh.qty) f.push(tag + ":qty");
        if (o.sh.onlyAmt) f.push(tag + ":onlyAmt");
      }
      if (sh.endAmt && TOTALW.test(ws.join(" "))) seenTotal = true;
      if (sh.endAmt && sh.qty) seenItem = true;
      if (
        /^\s*(?:[2-9]|[12]\d|30)\s*[x×@]\s*\$?\s*\d+[.,]\d{2}\s*$/i.test(r.text)
      )
        f.push("qty:unit");
      const t = norm(r.text).trim();
      const roles = {
        tip: /\b(tips?|gratuity|gratuities|grat|propina)\b/,
        fee: /\b(service charge|surcharge|serv chg|service|fees?|recargo)\b/,
        discount:
          /\b(discounts?|void|comp|comps|coupon|descuento|complimentary|promo|off|offer|savings)\b/,
      };
      for (const [role, rx] of Object.entries(roles))
        if (rx.test(t)) {
          f.push("hint:" + role);
          if (sh.endAmt) f.push("money:" + role);
        }
      if (/(?:-\s*\$?\s*\d+[.,]\d{2}|\d[.,]\d{2}-|\(\$?\d+[.,]\d{2}\))/.test(t))
        f.push("money:negative");
      const suggestion =
        /\b(suggested|suggestions|options|guide|recommend(ed)?|discretion)\b/i;
      const pctLine = /^\s*\d{1,2}(?:\.\d+)?\s*%/;
      if (suggestion.test(t)) f.push("guide:title");
      if (pctLine.test(t)) {
        f.push("guide:startsPct");
        if ([rows[i - 1], rows[i + 1]].some((x) => x && pctLine.test(x.text)))
          f.push("guide:series");
        if (
          rows.slice(Math.max(0, i - 4), i).some((x) => suggestion.test(x.text))
        )
          f.push("guide:near");
      }
      if (
        /\b(tip|gratuity|grat|propina)\b/.test(t) &&
        sh.endAmt &&
        !pctLine.test(t)
      )
        f.push("hint:tipValue");
      out.push([...new Set(f)]);
    }
    return out;
  }
  function predict(model, rows, width, height) {
    if (model.version !== "BLC-0.2") throw Error("Incompatible model");
    const feats = extract(rows, width, height);
    return feats.map((f) => {
      const s = model.bias.slice();
      for (const x of f) {
        const w = model.weights[x];
        if (w) for (let c = 0; c < s.length; c++) s[c] += w[c];
      }
      const m = Math.max(...s),
        e = s.map((v) => Math.exp(v - m)),
        z = e.reduce((a, b) => a + b, 0);
      const p = e.map((v) => v / z);
      let k = 0;
      for (let c = 1; c < p.length; c++) if (p[c] > p[k]) k = c;
      return { label: model.classes[k], p: p[k], probs: p };
    });
  }
  const api = { extract, predict, words, shape };
  if (typeof module !== "undefined") module.exports = api;
  else root.BillocateBLC = api;
})(this);
