// Shipping model. Private sellers: Cardmarket's public tables (help.cardmarket.com/api/shippingCosts).
// Shops set their own prices: use what they charge in the Wizard results for baskets of the same weight
// class and tracked class, otherwise the table (an upper bound: reality can only be cheaper).

const TRACKED_ABOVE = 25;
const weightOf = (n) => (n <= 4 ? 20 : n <= 17 ? 50 : n <= 40 ? 100 : Math.ceil(100 + (n - 40) * 2.2));

// raw: {fromCountryId: [api rows]} -> {fromCountryId: [{tracked, maxValue, maxWeight, price}] sorted by price}  (euro(): parse.js)
function normalizeTables(raw) {
  const out = {};
  for (const [id, rows] of Object.entries(raw)) out[id] = rows.filter((r) => !r.isVirtual).map((r) => ({
    tracked: !!r.isTracked, maxValue: euro(r.maxValue), maxWeight: Number(r.maxWeight), price: euro(r.price),
  })).sort((a, b) => a.price - b.price);
  return out;
}

function tableCost(methods, n, value) {
  if (n <= 0) return 0;
  const m = methods.find((m) => weightOf(n) <= m.maxWeight && value <= m.maxValue && (value <= TRACKED_ABOVE || m.tracked));
  return m ? m.price : Infinity;
}

// sellers: Map name -> {countryId, type}; observed: Map name -> [{n, v, price}]
function makeShipCost(sellers, observed, tables) {
  return (s, n, v) => {
    const info = sellers.get(s);
    const table = tableCost(tables[info.countryId], n, v);
    if (info.type === "Private") return table;
    // shops: what they charged in the Wizard for a basket of the same tracked class and at least this weight
    const fit = (observed.get(s) || []).filter((o) => (o.v > TRACKED_ABOVE) === (v > TRACKED_ABOVE) && weightOf(n) <= weightOf(o.n)).map((o) => o.price);
    return Math.min(table, ...fit);
  };
}

if (typeof module !== "undefined") module.exports = { normalizeTables, makeShipCost };
