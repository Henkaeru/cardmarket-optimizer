// Chooses offers minimising  Σ card prices + Σ shipping(seller, cards, value).
// Shipping is Cardmarket's step function (letter weight steps, 25 € tracked threshold), so the
// search itself makes the value-aware trade-offs: expensive cards go to their cheapest offer,
// cheap cards ride along with sellers already paid for, baskets get kept under thresholds or split.
//
// Greedy start (most valuable cards first) + local search:
//   move   - move a card's units (all, or one) to another offer
//   close  - empty a seller, reinsert its units elsewhere
//   open   - bring in an unused seller (only cheaper units, or everything it can supply)
//   kick   - force 1-2 sellers out and re-polish (escapes optima needing two swaps at once)
// with random restarts until the time budget runs out.
//
// problem: { cards: [{key, qty}], offers: [{card, seller, price, qty}],
//            shipCost(seller, nCards, value) -> euros (Infinity if impossible) }

// init: optional warm start [{offer, units}] (the Wizard's basket), completed greedily.
function optimize(problem, { timeMs = 3000, seed = 1, init = null } = {}) {
  const { cards, offers } = problem;
  const t0 = Date.now(), late = () => Date.now() - t0 > timeMs;
  const rnd = rng(seed);

  const byCard = new Map(cards.map((c) => [c.key, []]));
  const bySeller = new Map();
  offers.forEach((o, i) => {
    if (!byCard.has(o.card) || !(o.qty > 0)) return;
    byCard.get(o.card).push(i);
    if (!bySeller.has(o.seller)) bySeller.set(o.seller, []);
    bySeller.get(o.seller).push(i);
  });
  for (const l of byCard.values()) l.sort((a, b) => offers[a].price - offers[b].price);
  const avail = (k) => byCard.get(k).reduce((n, i) => n + offers[i].qty, 0);
  const missing = cards.filter((c) => avail(c.key) < c.qty).map((c) => ({ card: c.key, short: c.qty - avail(c.key) }));

  const ship = (s, n, v) => (n > 0 ? problem.shipCost(s, n, v) : 0);
  const State = () => ({ x: new Float64Array(offers.length), n: new Map(), v: new Map(), cost: 0 });
  const copy = (s) => ({ x: Float64Array.from(s.x), n: new Map(s.n), v: new Map(s.v), cost: s.cost });
  const sc = (st, s, dn = 0, dv = 0) => ship(s, (st.n.get(s) || 0) + dn, (st.v.get(s) || 0) + dv);
  const delta = (st, i, k) => { const o = offers[i]; return sc(st, o.seller, k, k * o.price) - sc(st, o.seller) + k * o.price; };
  function add(st, i, k) {
    const o = offers[i];
    st.cost += delta(st, i, k);
    st.x[i] += k;
    st.n.set(o.seller, (st.n.get(o.seller) || 0) + k);
    st.v.set(o.seller, (st.v.get(o.seller) || 0) + k * o.price);
  }
  function recost(st) {
    let c = 0;
    offers.forEach((o, i) => { c += st.x[i] * o.price; });
    for (const [s, n] of st.n) c += ship(s, n, st.v.get(s));
    st.cost = c;
  }
  // Insert k units of a card, one at a time, at the cheapest marginal cost.
  function insert(st, card, k, banned) {
    for (let u = 0; u < k; u++) {
      let best = -1, bd = Infinity;
      for (const i of byCard.get(card)) {
        if (st.x[i] >= offers[i].qty || (banned && banned.has(offers[i].seller))) continue;
        const d = delta(st, i, 1);
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0) return false;
      add(st, best, 1);
    }
    return true;
  }
  function empty(st, sellers) {
    const back = [];
    for (const s of sellers) for (const i of bySeller.get(s) || []) if (st.x[i]) { back.push([offers[i].card, st.x[i]]); add(st, i, -st.x[i]); }
    return back;
  }

  function move(st) {
    let better = false;
    for (const list of byCard.values()) {
      for (const a of list) {
        for (const k of new Set([st.x[a], 1])) {
          if (!st.x[a] || k > st.x[a]) continue;
          for (const b of list) {
            if (b === a || st.x[b] + k > offers[b].qty) continue;
            const sa = offers[a].seller, sb = offers[b].seller;
            const dp = k * (offers[b].price - offers[a].price);
            const d = sa === sb ? dp + sc(st, sa, 0, dp) - sc(st, sa) : delta(st, a, -k) + delta(st, b, k);
            if (d < -1e-9) { add(st, a, -k); add(st, b, k); better = true; break; }
          }
        }
      }
    }
    return better;
  }
  function close(st) {
    let better = false;
    for (const s of [...st.n.keys()]) {
      if (!(st.n.get(s) > 0) || late()) continue;
      const t = copy(st);
      const ban = new Set([s]);
      if (empty(t, ban).every(([c, k]) => insert(t, c, k, ban))) {
        recost(t);
        if (t.cost < st.cost - 1e-9) { Object.assign(st, t); better = true; }
      }
    }
    return better;
  }
  function open(st, budget = 25) {
    let better = false;
    const cand = [...bySeller.keys()].filter((s) => !(st.n.get(s) > 0)).map((s) => {
      let cover = 0;
      for (const j of bySeller.get(s)) for (const i of byCard.get(offers[j].card)) if (st.x[i]) cover++;
      return [s, cover + 2 * rnd()];
    }).sort((a, b) => b[1] - a[1]).slice(0, budget).map((e) => e[0]);
    for (const s of cand) {
      if (late()) break;
      for (const all of [false, true]) {
        const t = copy(st);
        for (const j of bySeller.get(s)) {
          const o = offers[j];
          for (const i of byCard.get(o.card))
            while (t.x[i] > 0 && t.x[j] < o.qty && offers[i].seller !== s && (all || offers[i].price > o.price)) { add(t, i, -1); add(t, j, 1); }
        }
        if (!(t.n.get(s) > 0)) continue;
        while (move(t)) {}
        close(t);
        recost(t);
        if (t.cost < st.cost - 1e-9) { Object.assign(st, t); better = true; break; }
      }
    }
    return better;
  }
  function polish(st) {
    for (let r = 0; r < 50 && !late(); r++) {
      let any = false;
      while (move(st)) any = true;
      if (close(st)) any = true;
      if (open(st)) any = true;
      if (!any) break;
    }
    recost(st);
    return st;
  }
  function kick(st) {
    const t = copy(st);
    const used = shuffle([...t.n.keys()].filter((s) => t.n.get(s) > 0), rnd);
    const ban = new Set(used.slice(0, 1 + Math.floor(rnd() * 2)));
    const back = shuffle(empty(t, ban), rnd);
    return back.every(([c, k]) => insert(t, c, k, ban)) ? polish(t) : null;
  }

  const worth = (c) => (byCard.get(c.key).length ? offers[byCard.get(c.key)[0]].price : 0) * c.qty;
  const ordered = [...cards].sort((a, b) => worth(b) - worth(a));
  let best = null, stale = 0;
  for (let r = 0; (r === 0 || !late()) && stale < 25; r++) {
    const st = State();
    if (r === 0 && init) {
      // warm start: the given assignment [{offer, units}], then fill whatever it lacks
      for (const { offer, units } of init) add(st, offer, Math.min(units, offers[offer].qty));
      for (const c of ordered) { let have = 0; for (const i of byCard.get(c.key)) have += st.x[i]; insert(st, c.key, Math.max(0, Math.min(c.qty, avail(c.key)) - have)); }
    } else for (const c of r === 0 ? ordered : shuffle([...ordered], rnd)) insert(st, c.key, Math.min(c.qty, avail(c.key)));
    let cur = polish(st);
    for (let k = 0; k < 20 && !late(); k++) { const t = kick(cur); if (t && t.cost < cur.cost - 1e-9) cur = t; }
    if (!best || cur.cost < best.cost - 1e-9) { best = cur; stale = 0; } else stale++;
  }
  return summary(best);

  function summary(st) {
    const baskets = new Map();
    offers.forEach((o, i) => {
      if (!st.x[i]) return;
      if (!baskets.has(o.seller)) baskets.set(o.seller, { seller: o.seller, items: [], cards: 0, value: 0 });
      const b = baskets.get(o.seller);
      b.items.push({ offer: i, units: st.x[i] });
      b.cards += st.x[i]; b.value += st.x[i] * o.price;
    });
    const list = [...baskets.values()].map((b) => ({ ...b, shipping: ship(b.seller, b.cards, b.value) }));
    list.sort((a, b) => b.value - a.value);
    const cardsTotal = list.reduce((s, b) => s + b.value, 0), shippingTotal = list.reduce((s, b) => s + b.shipping, 0);
    return { total: cardsTotal + shippingTotal, cardsTotal, shippingTotal, baskets: list, missing, ms: Date.now() - t0 };
  }
}

function rng(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shuffle(a, rnd) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

if (typeof module !== "undefined") module.exports = { optimize };
