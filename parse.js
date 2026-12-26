// Parsers for the Cardmarket pages the extension reads (English site). Each takes a Document.

const euro = (s) => Number(String(s).replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."));
const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
// Tooltip text: Bootstrap moves `title` to data-bs-original-title once initialised.
const tip = (el) => (el && (el.getAttribute("aria-label") || el.getAttribute("data-bs-original-title") || el.getAttribute("title"))) || "";
const tips = (root) => [...root.querySelectorAll("[aria-label],[data-bs-original-title],[title]")].map(tip);
const baseName = (n) => n.replace(/\s*\(V\.\d+\)\s*$/, "").trim(); // "Plains (V.3)" -> "Plains"

const isChallenge = (doc) => /Just a moment/i.test(text(doc.querySelector("title")));
const isLoginPage = (doc) => !!doc.querySelector('input[type=password]');
const quotaExceeded = (doc) => /exceeded your daily Shopping Wizard uses/i.test(text(doc.body));

// /Account -> the buyer's country name (shipping destination).
function parseAccountCountry(doc) {
  return text(doc.querySelector(".Country"));
}

// Shopping Wizard form -> {country name: Cardmarket country id}, from its seller-country list.
function parseCountryIds(doc) {
  const ids = {};
  for (const o of doc.querySelectorAll('select[name="sellerCountry[]"] option')) if (/^\d+$/.test(o.getAttribute("value"))) ids[text(o) || tips(o)[0]] = Number(o.getAttribute("value"));
  return ids;
}

// /Wants/<id> -> {name, wants: [{name, qty}]}. Criteria are not needed: seller views apply them.
function parseWantsList(doc) {
  const wants = [...doc.querySelectorAll("tbody tr")].filter((tr) => tr.querySelector("[data-id-want]")).map((tr) => ({
    name: text(tr.querySelector("td.name")), qty: Number(text(tr.querySelector("td.amount"))) || 1 }));
  return { name: text(doc.querySelector("h1")), wants };
}

// /Wants/ShoppingWizard/Results/<id> -> {total, cards, shipping, shipments, baskets}
function parseWizard(doc) {
  const dl = (root) => { const o = {}, dds = root.querySelectorAll("dd"); root.querySelectorAll("dt").forEach((t, i) => { o[text(t)] = text(dds[i]); }); return o; };
  const sum = doc.querySelector("section dl") ? dl(doc.querySelector("section dl")) : {};
  const baskets = [...doc.querySelectorAll(".detailed-result-card")].map((c) => {
    const head = c.querySelector(".seller-name");
    const vals = c.querySelector("dl") ? dl(c.querySelector("dl")) : {};
    const qty = {};
    for (const inp of c.querySelectorAll('input[name^="amount"]')) qty[inp.getAttribute("name").match(/\d+/)[0]] = Number(inp.getAttribute("value"));
    const items = [...c.querySelectorAll("tbody tr")].map((tr) => {
      const cb = tr.querySelector("[data-id-article]"), id = cb && cb.getAttribute("data-id-article");
      const tds = tr.querySelectorAll("td");
      return { id, qty: qty[id] || Number(text(tds[2])) || 1, card: baseName(text(tr.querySelector(".card-name"))),
        expansion: tips(tds[4] || tr)[0] || "", language: tips(tds[5] || tr)[0] || "", condition: text(tds[6]), price: euro(text(tds[tds.length - 1])) };
    }).filter((i) => i.id && i.price > 0);
    const typeEl = head.querySelector('[class*="fonticon-users"]');
    return { seller: text(head.querySelector("a")), country: (tips(head).find((t) => t.startsWith("Item location:")) || "").replace("Item location: ", ""),
      sellerType: typeEl ? tip(typeEl) : "Private", shipping: euro(vals["Shipping Cost"]), items };
  });
  return { total: euro(sum["Total"]), cards: euro(sum["Articles Value"]), shipping: euro(sum["Shipping Cost"]), shipments: baskets.length, baskets };
}

// /Users/<name>/Offers/Singles?idWantslist=<id>[&site=n] -> that seller's stock of the list (20 per page, A->Z).
function parseSellerWants(doc) {
  const offers = [...doc.querySelectorAll(".article-row")].map((row) => {
    const a = row.querySelector('a[href*="/Products/"]'), cnt = row.querySelector(".item-count"), t = tips(row);
    return { id: (row.getAttribute("id") || "").replace(/\D/g, ""), card: a ? baseName(text(a)) : "",
      price: euro(text(row.querySelector(".price-container"))), qty: cnt ? Number(text(cnt)) || 1 : 1,
      expansion: tip(row.querySelector('a[href*="/Expansions/"]')), condition: text(row.querySelector('a[href*="CardCondition"]')),
      language: t.find((x) => /^(English|French|German|Spanish|Italian|Japanese|Portuguese|Russian|Korean|S-Chinese|T-Chinese)$/.test(x)) || "",
      foil: t.includes("Foil") };
  }).filter((o) => o.id && o.card && o.price > 0);
  // "Page 1 of 15+": number of pages of this view (one page when there is no pagination)
  const count = [...doc.querySelectorAll("span")].map(text).find((t) => /^Page \d+ of \d+/.test(t));
  return { offers, pages: count ? Number(count.match(/of (\d+)/)[1]) : 1 };
}

// /ShoppingCart -> {token, items: Map(articleId -> {qty, price})}. Each article row has a remove form with its
// idArticle and reads "<qty> x <card> ... <price> €" (the page shows each article twice: desktop and mobile).
function parseCart(doc) {
  const items = new Map();
  for (const input of doc.querySelectorAll('form[data-ajax-action="ShoppingCart_RemoveArticle"] input[name="idArticle"], form[action*="ShoppingCart_RemoveArticle"] input[name="idArticle"]')) {
    let row = input.closest("form");
    while (row && !/^\s*\d+\s*x\s/.test(row.textContent)) row = row.parentElement;
    if (!row) continue;
    const prices = row.textContent.match(/\d+,\d\d\s*€/g) || [];
    items.set(input.getAttribute("value"), { qty: Number(row.textContent.match(/^\s*(\d+)\s*x\s/)[1]), price: euro(prices[prices.length - 1]) });
  }
  const token = doc.querySelector('input[name="__cmtkn"]');
  return { token: token && token.getAttribute("value"), items };
}

if (typeof module !== "undefined") module.exports = { euro, isChallenge, isLoginPage, quotaExceeded, parseAccountCountry, parseCountryIds, parseWantsList, parseWizard, parseSellerWants, parseCart };
