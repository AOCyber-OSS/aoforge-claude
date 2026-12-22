'use strict';

// Scoring math for the decision-model eval (quick 47). Pure functions: no I/O.
//
// accuracy        k right of n, and the rate (null for n = 0: no data is never 0%).
// perClassRecall  per gold class: how many of its cases were predicted as that class.
// macroF1         mean per-class F1 over the classes that appear in gold or pred; a gold class never predicted is 0.
// brierMulti      one case: sum over classes of (p_c - 1[c = gold])^2, range 0 (certain and right) to 2 (certain and wrong).
// brierBinary     mean (p - y)^2 over yes/no cases, range 0 to 1.
// ece             top-label expected calibration error: bins on [0,1], sum of (n_b/N) * |accuracy_b - mean confidence_b|.
//                 conf is the probability of the predicted answer (noul: max(p, 1 - p)); conf 1.0 sits in the last bin.
// mae             mean absolute error between a numeric prediction and its gold.
// percentile      nearest-rank: the ceil(p/100 * n)-th smallest value (p = 0 gives the smallest).
// argmax          key (object, first wins a tie) or index (array) of the largest value.

/** accuracy(pairs) -> {k, n, rate} for pairs of {pred, gold}; rate is null when n is 0. */
function accuracy(pairs) {
  const n = pairs.length;
  let k = 0;
  for (const p of pairs) if (p.pred === p.gold) k += 1;
  return { k, n, rate: n === 0 ? null : k / n };
}

/** perClassRecall(pairs, classes) -> {[class]: {k, n, rate}} over each gold class (n = its case count). */
function perClassRecall(pairs, classes) {
  const out = {};
  for (const c of classes) out[c] = { k: 0, n: 0, rate: null };
  for (const p of pairs) {
    const slot = out[p.gold];
    if (!slot) continue;
    slot.n += 1;
    if (p.pred === p.gold) slot.k += 1;
  }
  for (const c of classes) out[c].rate = out[c].n === 0 ? null : out[c].k / out[c].n;
  return out;
}

/** macroF1(pairs, classes) -> mean F1 over classes present in gold or pred; null when none is. */
function macroF1(pairs, classes) {
  let sum = 0;
  let counted = 0;
  for (const c of classes) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const p of pairs) {
      if (p.pred === c && p.gold === c) tp += 1;
      else if (p.pred === c) fp += 1;
      else if (p.gold === c) fn += 1;
    }
    if (tp + fp + fn === 0) continue; // absent from both gold and pred
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    sum += f1;
    counted += 1;
  }
  return counted === 0 ? null : sum / counted;
}

/** brierMulti(probs, gold, classes) -> sum over classes of (p_c - 1[c = gold])^2; a class missing from probs is 0. */
function brierMulti(probs, gold, classes) {
  let sum = 0;
  for (const c of classes) {
    const p = typeof probs[c] === 'number' ? probs[c] : 0;
    const d = p - (c === gold ? 1 : 0);
    sum += d * d;
  }
  return sum;
}

/** brierBinary(items) -> mean (p - y)^2 for items of {p, y: boolean}; null for an empty list. */
function brierBinary(items) {
  if (items.length === 0) return null;
  let sum = 0;
  for (const it of items) {
    const d = it.p - (it.y ? 1 : 0);
    sum += d * d;
  }
  return sum / items.length;
}

/** ece(items, bins = 10) -> top-label expected calibration error for items of {conf, correct}; null when empty. */
function ece(items, bins = 10) {
  const total = items.length;
  if (total === 0) return null;
  const slots = Array.from({ length: bins }, () => ({ n: 0, right: 0, conf: 0 }));
  for (const it of items) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(it.conf * bins)));
    const s = slots[idx];
    s.n += 1;
    s.conf += it.conf;
    if (it.correct) s.right += 1;
  }
  let sum = 0;
  for (const s of slots) {
    if (s.n === 0) continue;
    sum += (s.n / total) * Math.abs(s.right / s.n - s.conf / s.n);
  }
  return sum;
}

/** mae(items) -> mean |pred - gold| for items of {pred, gold}; null for an empty list. */
function mae(items) {
  if (items.length === 0) return null;
  let sum = 0;
  for (const it of items) sum += Math.abs(it.pred - it.gold);
  return sum / items.length;
}

/** percentile(values, p) -> nearest-rank percentile (p in 0..100); the input is not modified; null when empty. */
function percentile(values, p) {
  const n = values.length;
  if (n === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const rank = Math.min(n, Math.max(1, Math.ceil((p * n) / 100 - 1e-9)));
  return sorted[rank - 1];
}

/** argmax(x) -> the key of the largest value of an object (first wins a tie), or the index for an array. */
function argmax(x) {
  if (Array.isArray(x)) {
    let best = 0;
    for (let i = 1; i < x.length; i += 1) if (x[i] > x[best]) best = i;
    return best;
  }
  let bestKey = null;
  let bestVal = -Infinity;
  for (const key of Object.keys(x)) {
    if (x[key] > bestVal) {
      bestVal = x[key];
      bestKey = key;
    }
  }
  return bestKey;
}

module.exports = { accuracy, perClassRecall, macroF1, brierMulti, brierBinary, ece, mae, percentile, argmax };
