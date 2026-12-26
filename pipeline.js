// The method (research/method.md), one Shopping Wizard run per list:
//   1. Wizard "Reduce Price" -> a good basket + the sellers worth looking at + shops' real shipping prices
//   2. each of those sellers' wants view = their full stock for the list
//   3. optimise cards + shipping (letter weight steps), starting from the Wizard's basket
// (A "Reduce Shipments" run added nothing on the research deck: 197.45 vs 197.44 € for +45 pages.)
//
// All I/O is injected, so the add-on and the node tests run the same code:
//   io.page(path) -> Document             io.wizard() -> {form, doc}: the Wizard form and its result page
//   io.tables(fromIds, toId) -> {fromId: shipping API rows}

const MAX_PAGES = 15; // seller views stop at 300 articles

async function runPipeline({ listId, game, io, log = () => {}, progress = () => {}, optimizeMs = 3000 }) {
  const t0 = Date.now(), base = `/en/${game}`;
  let pages = 0;
  const page = (p) => { pages++; return io.page(base + p); };

  progress({ phase: "Reading the wants list" });
  const [listDoc, accountDoc] = await Promise.all([page(`/Wants/${listId}`), page("/Account")]);
  if (isLoginPage(listDoc)) throw new Error("Not logged in to Cardmarket.");
  const list = parseWantsList(listDoc);
  if (!list.wants.length) throw new Error("This wants list is empty.");
  const copies = list.wants.reduce((s, w) => s + w.qty, 0);
  log(`"${list.name}": ${list.wants.length} cards, ${copies} copies.`);
  const home = parseAccountCountry(accountDoc);

  progress({ phase: "Shopping Wizard (Reduce Price)" });
  const { form, doc: wizDoc } = await io.wizard();
  if (quotaExceeded(wizDoc)) throw new Error("Cardmarket's daily Shopping Wizard limit is reached. Try again tomorrow.");
  const wiz = parseWizard(wizDoc);
  if (!wiz.baskets.length) throw new Error("The Shopping Wizard found nothing for this list.");
  log(`Wizard: ${wiz.total.toFixed(2)} € with ${wiz.shipments} sellers.`);

  // Cardmarket's own country ids (the Wizard's seller-country list) for the shipping tables.
  const countryIds = parseCountryIds(form);
  const countryId = (name) => { if (!countryIds[name]) throw new Error(`Unknown country "${name}" (not in the Shopping Wizard's country list).`); return countryIds[name]; };
  const shipTo = countryId(home);

  // Sellers, shop shipping seen in the Wizard, and offers (the Wizard's own + each seller's stock).
  const wanted = new Set(list.wants.map((w) => w.name));
  const sellers = new Map(), observed = new Map(), offers = new Map();
  const add = (o) => { if (wanted.has(o.card)) offers.set(o.id, o); };
  for (const b of wiz.baskets) {
    sellers.set(b.seller, { country: b.country, countryId: countryId(b.country), type: b.sellerType });
    observed.set(b.seller, [{ n: b.items.reduce((a, i) => a + i.qty, 0), v: b.items.reduce((a, i) => a + i.qty * i.price, 0), price: b.shipping }]);
    for (const i of b.items) add({ ...i, seller: b.seller });
  }
  const names = [...sellers.keys()];
  // Shipping tables load meanwhile; then page 1 of every seller at once (it gives the page count), then the rest.
  const tables = io.tables([...new Set(names.map((s) => sellers.get(s).countryId))], shipTo);
  let done = 0, total = names.length;
  const tick = () => progress({ phase: "Reading sellers' stock", done: ++done, total });
  const read = (name, site) => page(`/Users/${encodeURIComponent(name)}/Offers/Singles?idWantslist=${listId}${site > 1 ? "&site=" + site : ""}`)
    .then((doc) => { tick(); return parseSellerWants(doc); });
  progress({ phase: "Reading sellers' stock", done, total });
  const first = await Promise.all(names.map((name) => read(name, 1)));
  const more = names.flatMap((name, k) => Array.from({ length: Math.min(MAX_PAGES, first[k].pages) - 1 }, (_, i) => [name, i + 2]));
  total += more.length;
  const rest = await Promise.all(more.map(([name, site]) => read(name, site)));
  names.forEach((name, k) => [first[k], ...rest.filter((_, j) => more[j][0] === name)].forEach((pg) => pg.offers.forEach((o) => add({ ...o, seller: name }))));

  progress({ phase: "Optimising" });
  const shipping = normalizeTables(await tables);
  const offerList = [...offers.values()], idx = new Map(offerList.map((o, i) => [o.id, i]));
  const problem = { cards: list.wants.map((w) => ({ key: w.name, qty: w.qty })), offers: offerList, shipCost: makeShipCost(sellers, observed, shipping) };
  const init = wiz.baskets.flatMap((b) => b.items.filter((i) => idx.has(i.id)).map((i) => ({ offer: idx.get(i.id), units: i.qty })));
  const r = optimize(problem, { timeMs: optimizeMs, init });
  log(`Optimised: ${r.total.toFixed(2)} € with ${r.baskets.length} sellers (${offerList.length} offers, ${pages} pages).`);

  return {
    list: { id: listId, name: list.name, cards: list.wants.length, copies }, game, when: Date.now(),
    seconds: Math.round((Date.now() - t0) / 1000), pages, offers: offerList.length,
    wizard: { total: wiz.total, cards: wiz.cards, shipping: wiz.shipping, shipments: wiz.shipments },
    total: r.total, cards: r.cardsTotal, shipping: r.shippingTotal, missing: r.missing,
    baskets: r.baskets.map((b) => ({ seller: b.seller, ...sellers.get(b.seller), cards: b.cards, value: b.value, shipping: b.shipping,
      items: b.items.map(({ offer, units }) => { const { id, card, price, expansion, condition, language, foil } = offerList[offer]; return { id, units, card, price, expansion, condition, language, foil: !!foil }; }) })),
  };
}

if (typeof module !== "undefined") module.exports = { runPipeline };
