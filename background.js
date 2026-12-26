// Runs the pipeline, or fills the cart from a result, in its own Cardmarket tab; report.html shows
// progress, the result and the history.

// Two ways to run:
//  fast: the tab is in front, requests run in parallel (as many as Cardmarket accepts: `start`, one more after
//        each `limit` clean answers, up to `max`); Cardmarket then asks for browser checks, which the user
//        passes in that tab (waited for up to `checkTimeout`).
//  background: the tab stays behind, one request at a time, `gap` ms apart (1.5 s once triggered a check).
// Any browser check or refusal halves the parallel requests, and nothing is sent until the tab has passed it.
const MODES = {
  fast: { start: 4, max: 8, gap: 0, foreground: true, checkTimeout: 300e3 },
  background: { start: 1, max: 1, gap: 3500, foreground: false, checkTimeout: 60e3 },
};
const MAX_REFUSALS = 3, PAGE_TIMEOUT = 60e3, WIZARD_TIMEOUT = 240e3;
const HISTORY_MAX = 20;

let state = { running: false, phase: "", done: 0, total: 0, log: [], error: null, result: null };
let retryCache = { listId: null, game: null, pages: new Map() }; // pages of the current/last run, re-used only by "Retry" after an error
const toDoc = (html) => new DOMParser().parseFromString(html, "text/html");
const historyKey = (game, listId) => `history:${game}:${listId}`;
const getHistory = async (game, listId) => (await browser.storage.local.get(historyKey(game, listId)))[historyKey(game, listId)] || [];

function setState(patch) {
  Object.assign(state, patch);
  browser.runtime.sendMessage({ type: "state", state }).catch(() => {});
}

// Resolves when the content script in tabId reports a loaded page whose url matches `re` and that is not a
// Cloudflare check (content.js sends {type: "ready", url, challenge} on every page load).
function pageReady(tabId, re = /./, timeout = PAGE_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const done = (f, v) => { browser.runtime.onMessage.removeListener(on); clearTimeout(t); f(v); };
    const on = (m, sender) => { if (m.type === "ready" && sender.tab && sender.tab.id === tabId && !m.challenge && re.test(m.url)) done(resolve, m.url); };
    const t = setTimeout(() => done(reject, new Error("Cardmarket did not load in time.")), timeout);
    browser.runtime.onMessage.addListener(on);
  });
}
async function navigate(tabId, url, re, timeout) { const ready = pageReady(tabId, re, timeout); await browser.tabs.update(tabId, { url }); return ready; }
// Message the content script of the run's tab; if the user closed that tab, say so.
class TabClosed extends Error {}
async function send(tabId, msg) {
  try { return await browser.tabs.sendMessage(tabId, msg); } catch (e) {
    if (await browser.tabs.get(tabId).catch(() => null)) throw e;
    throw new TabClosed("The optimizer's Cardmarket tab was closed.");
  }
}
const tabDoc = async (tabId) => toDoc((await send(tabId, { type: "html" })).text);

async function openReport(game, listId) {
  const url = browser.runtime.getURL(`report.html?game=${encodeURIComponent(game)}&list=${listId}`);
  const [t] = await browser.tabs.query({ url: browser.runtime.getURL("report.html") + "*" });
  if (t) await browser.tabs.update(t.id, { url, active: true }); else await browser.tabs.create({ url });
}

function makeIo(tabId, origin, game, listId, mode) {
  let limit = mode.start, active = 0, clean = 0, blocked = null, next = 0;
  const queue = [];
  const pump = () => { while (!blocked && active < limit && queue.length) { active++; queue.shift()(); } };
  const slot = () => new Promise((r) => { queue.push(r); pump(); });
  // A request as the logged-in page (POST when there is a body) -> response text. A refused POST is not sent
  // again: it may have gone through (a cart addition twice would be worse than stopping).
  async function request(path, body = null) {
    for (let refusals = 0; ; ) {
      await slot();
      if (mode.gap) { await new Promise((r) => setTimeout(r, Math.max(0, next - Date.now()))); next = Date.now() + mode.gap; }
      let r;
      // A failed fetch (e.g. cut off by the tab navigating to pass a check) counts as a refusal.
      try { r = await send(tabId, { type: "fetch", url: origin + path, body }); } catch (e) { if (e instanceof TabClosed) throw e; r = { status: 0, text: "" }; } finally { active--; }
      if (r.status === 200 && !isChallenge(toDoc(r.text))) {
        if (++clean >= limit) { clean = 0; limit = Math.min(mode.max, limit + 1); }
        pump();
        return r.text;
      }
      if (body != null) throw new Error(`Cardmarket refused a request (${r.status}).`);
      if (++refusals > MAX_REFUSALS) throw new Error(`Cardmarket keeps refusing requests (${r.status}).`);
      if (!blocked) { // one check halves the limit once, however many requests it cut off
        limit = Math.max(1, Math.floor(limit / 2)); clean = 0;
        setState({ log: [...state.log, mode.foreground ? "Cardmarket asked for a browser check: pass it in the Cardmarket tab if it asks you to."
          : "Cardmarket asked for a browser check; waiting for it to pass."] });
        // the tab passes the check, then reports ready
        blocked = navigate(tabId, `${origin}/en/${game}/Wants`, undefined, mode.checkTimeout)
          .catch(() => { throw new Error(mode.foreground ? "The browser check was not passed." : "Cardmarket's browser check did not pass on its own: use the fast run and pass it in the tab."); })
          .finally(() => { blocked = null; pump(); });
      }
      await blocked;
    }
  }
  // A page of a run: re-used from retryCache when this run is a Retry.
  async function page(path) {
    if (!retryCache.pages.has(path)) retryCache.pages.set(path, await request(path));
    return toDoc(retryCache.pages.get(path));
  }
  return {
    request,
    page,
    // -> {form, doc}: the Wizard form (its seller-country list) and the result page (or whatever page came instead).
    async wizard() {
      const hit = retryCache.pages.get("wizard");
      if (hit) return { form: toDoc(hit.form), doc: toDoc(hit.doc) };
      await navigate(tabId, `${origin}/en/${game}/Wants/ShoppingWizard?idWantsList=${listId}`);
      const form = await tabDoc(tabId);
      // Only the strategy is set: the Wizard keeps the user's own options (countries, seller types...).
      const results = pageReady(tabId, /\/ShoppingWizard\/Results\//, WIZARD_TIMEOUT);
      const r = await send(tabId, { type: "dom", steps: [
        { sel: 'input[name=strategy][value="4"]', checked: true },
        { sel: "#ShoppingWizardForm button[type=submit]", enable: true, click: true }] });
      if (r.status !== 200) { results.catch(() => {}); return { form, doc: form }; } // no form, e.g. the daily-limit page
      await results;
      const doc = await tabDoc(tabId);
      retryCache.pages.set("wizard", { form: form.documentElement.outerHTML, doc: doc.documentElement.outerHTML });
      return { form, doc };
    },
    async tables(fromIds, toId) {
      return Object.fromEntries(await Promise.all(fromIds.map(async (id) => {
        const res = await fetch(`https://help.cardmarket.com/api/shippingCosts?locale=en&fromCountry=${id}&toCountry=${toId}&preview=false`);
        if (!res.ok) throw new Error(`Could not load Cardmarket's shipping table (${res.status}).`);
        return [id, await res.json()];
      })));
    },
  };
}

// One task at a time (a run or a cart fill), in its own tab, its progress in `state`.
async function task(kind, game, listId, modeName, body) {
  if (state.running) return openReport(state.game, state.listId);
  const mode = MODES[modeName];
  state = { running: true, kind, mode: modeName, phase: "Starting", done: 0, total: 0, log: [], error: null, result: null, cart: null, listId, game };
  await openReport(game, listId);
  const tab = await browser.tabs.create({ url: "about:blank", active: mode.foreground });
  try {
    await body(tab.id, makeIo(tab.id, "https://www.cardmarket.com", game, listId, mode), (l) => setState({ log: [...state.log, l] }));
  } catch (e) {
    setState({ running: false, phase: "Stopped", error: e.message });
  } finally {
    await browser.tabs.remove(tab.id).catch(() => {});
    if (mode.foreground) openReport(game, listId);
  }
}

// mode: "fast" or "background". retry: re-use the pages (and Wizard result) of the failed run of the same
// list; any other run starts clean.
function run({ listId, game, mode = "fast", retry = false }) {
  return task("run", game, listId, mode, async (tabId, io, log) => {
    if (!(retry && retryCache.listId === listId && retryCache.game === game)) retryCache = { listId, game, pages: new Map() };
    await navigate(tabId, `https://www.cardmarket.com/en/${game}/Wants/${listId}`);
    const result = await runPipeline({ listId, game, io, log, progress: (p) => setState({ done: 0, total: 0, ...p }) });
    await browser.storage.local.set({ [historyKey(game, listId)]: [result, ...(await getHistory(game, listId))].slice(0, HISTORY_MAX) });
    retryCache = { listId: null, game: null, pages: new Map() };
    setState({ running: false, phase: "Done", result });
  });
}

// Put a result's articles in the Cardmarket cart, one request per seller. Articles already in the cart are not
// added again (so clicking twice adds nothing); the cart is then read back and compared with the result.
// One request at a time: the cart page warns that cart abuse can get an account suspended.
function fillCart({ listId, game, when }) {
  return task("cart", game, listId, "background", async (tabId, io, log) => {
    const result = (await getHistory(game, listId)).find((r) => r.when === when);
    if (!result) throw new Error("That result is no longer in the history.");
    if (result.baskets.some((b) => b.items.some((i) => !i.id))) throw new Error("This result has no article ids: run the list again.");
    const cartPath = `/en/${game}/ShoppingCart`;
    await navigate(tabId, "https://www.cardmarket.com" + cartPath);
    const before = parseCart(toDoc(await io.request(cartPath)));
    if (!before.token) throw new Error("Not logged in to Cardmarket.");
    for (const [k, b] of result.baskets.entries()) {
      setState({ phase: "Filling the cart", done: k, total: result.baskets.length });
      const add = b.items.map((i) => ({ id: i.id, n: i.units - ((before.items.get(i.id) || {}).qty || 0) })).filter((a) => a.n > 0);
      if (!add.length) { log(`${b.seller}: already in the cart.`); continue; }
      const json = (f) => JSON.stringify(Object.fromEntries(add.map((a) => [a.id, String(f(a))])));
      await io.request(`/en/${game}/AjaxAction/ShoppingCart_Add_AddArticlesFromUserOffers`,
        new URLSearchParams({ __cmtkn: before.token, idArticle: json((a) => a.id), amount: json((a) => a.n) }).toString());
      log(`${b.seller}: ${add.reduce((s, a) => s + a.n, 0)} articles added.`);
    }
    setState({ phase: "Checking the cart", done: 0, total: 0 });
    const after = parseCart(toDoc(await io.request(cartPath)));
    const missing = [], repriced = [];
    for (const b of result.baskets) for (const i of b.items) {
      const c = after.items.get(i.id);
      if (!c || c.qty < i.units) missing.push({ seller: b.seller, card: i.card, short: i.units - (c ? c.qty : 0) });
      else if (!(Math.abs(c.price - i.price) < 0.005)) repriced.push({ seller: b.seller, card: i.card, was: i.price, now: c.price });
    }
    log(`Cart checked: ${missing.length} missing, ${repriced.length} with a new price.`);
    setState({ running: false, phase: "Cart filled", cart: { when, missing, repriced } });
  });
}

browser.runtime.onMessage.addListener((m) => {
  if (m.type === "start") { run(m); return; }
  if (m.type === "fillCart") { fillCart(m); return; }
  if (m.type === "openReport") { openReport(m.game, m.listId); return; }
  if (m.type === "getState") return getHistory(m.game, m.listId).then((history) => ({ state, history }));
  if (m.type === "historyCount") return getHistory(m.game, m.listId).then((h) => h.length);
  if (m.type === "wantsLists") { // the wants overview page lists every list: drop the history of deleted ones
    return browser.storage.local.get(null).then((all) => browser.storage.local.remove(Object.keys(all).filter((k) =>
      k.startsWith(`history:${m.game}:`) && !m.ids.includes(Number(k.split(":")[2])))));
  }
});
