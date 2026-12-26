// report.html?game=<game>&list=<id>: the live run of that list (if any) and its history of results.
const $ = (id) => document.getElementById(id);
const eur = (x) => (x == null || !isFinite(x) ? "–" : x.toFixed(2).replace(".", ",") + " €");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const stat = (label, v, sub, cls = "") => `<div class="card ${cls}"><span class="muted">${label}</span><b>${eur(v)}</b><span class="muted">${sub}</span></div>`;
const params = new URLSearchParams(location.search), game = params.get("game"), listId = Number(params.get("list"));
let history = [], shown = 0; // index in history

function renderResult(r) {
  if (!r) { $("result").innerHTML = ""; return; }
  const w = r.wizard, save = w.total - r.total;
  $("sub").textContent = `${r.list.name}: ${r.list.cards} cards, ${r.list.copies} copies · ${new Date(r.when).toLocaleString()} · ${r.pages} pages in ${Math.max(1, Math.round(r.seconds / 60))} min`;
  // that card at that seller, scrolled to the chosen article
  const offerOf = (seller, i) => `https://www.cardmarket.com/en/${encodeURIComponent(r.game)}/Users/${encodeURIComponent(seller)}/Offers/Singles?idWantslist=${r.list.id}&name=${encodeURIComponent(i.card)}#stockRow${i.id}`;
  $("result").innerHTML = `
    <div class="cards">
      ${stat("Shopping Wizard (Reduce Price)", w.total, `${eur(w.cards)} cards + ${eur(w.shipping)} shipping · ${w.shipments} sellers`)}
      ${stat("Optimized", r.total, `${eur(r.cards)} cards + ${eur(r.shipping)} shipping · ${r.baskets.length} sellers`, "ours")}
      ${stat("You save", save, `${((100 * save) / w.total).toFixed(1)} % vs the Wizard`, "ours")}
    </div>
    ${r.missing.length ? `<p class="err">Not found at these sellers: ${r.missing.map((m) => `${esc(m.card)} ×${m.short}`).join(", ")}</p>` : ""}
    <p class="muted">Shipping: Cardmarket's public tables for private sellers; for shops, the price they charged in the Wizard result (else the table, an upper bound).
      Articles can sell or change price: “Fill my cart” checks the cart afterwards and lists what changed.</p>
    ${r.baskets.map((b) => `
      <details><summary><b>${esc(b.seller)}</b><span class="muted">${esc(b.country)} · ${esc(b.type)} · ${b.cards} cards</span>
        <span class="n">${eur(b.value)} + ${eur(b.shipping)} shipping</span></summary>
        <table><tr><th>Qty</th><th>Card</th><th>Expansion</th><th>Cond.</th><th>Lang.</th><th class="r">Price</th></tr>
        ${b.items.map((i) => `<tr><td>${i.units}</td><td><a target="_blank" href="${esc(offerOf(b.seller, i))}">${esc(i.card)}</a>${i.foil ? " ✦" : ""}</td><td>${esc(i.expansion)}</td><td>${esc(i.condition)}</td><td>${esc(i.language)}</td><td class="r">${eur(i.price)}</td></tr>`).join("")}
        </table>
      </details>`).join("")}`;
}

function render(state) {
  const mine = state.listId === listId && state.game === game; // the live run is about this list
  $("progress").hidden = !(mine && state.running);
  if (mine && state.running) {
    $("phase").textContent = state.phase + (state.total ? ` (${state.done}/${state.total})` : "");
    $("barfill").style.width = state.total ? (100 * state.done) / state.total + "%" : "10%";
  }
  $("error").textContent = mine && state.error ? "Stopped: " + state.error : "";
  $("log").textContent = mine && state.log.length ? state.log.join("\n") : "–";
  const button = (textContent, onclick) => $("actions").append(Object.assign(document.createElement("button"), { textContent, onclick }));
  const send = (m) => browser.runtime.sendMessage({ game, listId, ...m });
  $("actions").innerHTML = "";
  if (!state.running) {
    if (mine && state.error && state.kind === "run") button("Retry (continues where it stopped)", () => send({ type: "start", mode: state.mode, retry: true }));
    button("Run again (fast)", () => send({ type: "start", mode: "fast" }));
    button("Run again in background", () => send({ type: "start", mode: "background" }));
    if (history[shown]) button("Fill my cart with this result", () => send({ type: "fillCart", when: history[shown].when }));
  }
  const c = mine && state.cart;
  $("cart").innerHTML = !c ? "" : `<p class="${c.missing.length || c.repriced.length ? "err" : "muted"}">Cart filled with the result of ${new Date(c.when).toLocaleString()}.
    ${c.missing.length ? `Missing (sold?): ${c.missing.map((m) => `${esc(m.card)} ×${m.short} from ${esc(m.seller)}`).join(", ")}.` : "Every article is in the cart."}
    ${c.repriced.length ? `New prices: ${c.repriced.map((m) => `${esc(m.card)} (${esc(m.seller)}) ${eur(m.was)} → ${eur(m.now)}`).join(", ")}.` : ""}
    <a target="_blank" href="https://www.cardmarket.com/en/${encodeURIComponent(game)}/ShoppingCart">Open the cart ↗</a></p>`;
  if (history.length) {
    $("historyBox").innerHTML = `History <select id="pick">${history.map((r, i) => `<option value="${i}" ${i === shown ? "selected" : ""}>${new Date(r.when).toLocaleString()} · ${eur(r.total)}</option>`).join("")}</select>`;
    $("pick").onchange = (e) => { shown = Number(e.target.value); renderResult(history[shown]); };
  }
  renderResult(history[shown]);
}

async function refresh() {
  const s = await browser.runtime.sendMessage({ type: "getState", game, listId });
  if (s.history.length !== history.length) shown = 0; // a new result arrived: show it
  history = s.history;
  render(s.state);
}
browser.runtime.onMessage.addListener((m) => { if (m.type === "state") refresh(); });
refresh();
