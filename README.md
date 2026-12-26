# Cardmarket Optimizer (Firefox add-on)

Buys a Cardmarket wants list for less than the Shopping Wizard, counting cards **and** shipping.
Test deck (54 cards, 100 copies, to France), live 2026-12-26: Wizard 225.71 € → **194.53 €** (−13.8 %),
15 sellers instead of 26, 134 pages, 9 min, 1 Wizard run. Offline on saved pages: 216.75 € → 197.44 €.

## Install
- **Keep it:** `./sign.sh` (with your addons.mozilla.org API key, see the script) builds the release
  version and has Mozilla sign it as an unlisted add-on, then *about:addons* → ⚙ → *Install Add-on From
  File…* → `dist/signed/*.xpi`. It stays installed across restarts.
- **Develop:** `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on…* → `manifest.json`
  (gone at the next browser restart; with `dev.js` it reloads itself when files change).

`./build.sh` makes the release build alone: `dist/addon/` and an .xpi, without `dev.js` and the permission
it needs.

## Use
1. Install it (above).
2. Be logged in to Cardmarket, open one of your wants lists, and pick:
   - **Optimize (fast, ~2 min)**: a Cardmarket tab opens in front and reads pages in parallel. Cardmarket
     asks for browser checks now and then: pass them in that tab.
   - **Optimize in background (~10 min)**: the tab stays behind and reads one page every 3.5 s, slow
     enough that no check should be needed.
3. A report tab shows progress, then the basket per seller; each card
   links to that card at that seller.
4. Past results: **History (n)** next to the Optimize button on the list's page. Deleting the wants
   list deletes its history (noticed the next time you open your Wants page).

It reads, never writes: no cart, no wants-list changes. Every run is a fresh run with **one** Shopping
Wizard run (Cardmarket allows ~10 a day). Only **Retry**, offered after an error, continues the
stopped run with the pages and Wizard result it already had.

## How it works
1. Shopping Wizard, *Reduce Price*, with your own Wizard options → a good basket, the sellers worth
   looking at, and what shops really charge for shipping.
2. Each of those sellers' "articles on my wants list" view (20 per page, max 15 pages) → their full
   stock for the list, already filtered by your wants criteria.
3. Optimise Σ prices + Σ shipping. Shipping follows Cardmarket's letter weight steps (≤4, ≤17, ≤40
   cards) and the 25 € tracked threshold, so the search fills each paid letter with cheap cards that
   seller has, dropping other sellers. Private sellers: Cardmarket's public shipping tables to your
   account's country; shops: their price from the Wizard result (else the table, an upper bound).

Fast runs read pages in parallel (all sellers' first pages at once, then all remaining pages), as many as
Cardmarket accepts: 4 at first, growing to 8; a browser check halves that, and requests resume once the
tab has passed it. Background runs send one request at a time, 3.5 s apart. Apart from that gap, nothing
waits on a timer: the content script reports each page it lands on, and the background waits for the page
it needs. The cart is filled one request at a time, and a refused cart request is never re-sent.
Country ids come from the Wizard form's own country list.

## Files
| | |
|---|---|
| `parse.js` | parsers for the pages read |
| `model.js` | shipping model |
| `optimizer.js` | local search (greedy + move / close / open / kick, restarts) |
| `pipeline.js` | the method; all I/O injected |
| `background.js` | runs it in a background tab: pacing, page-ready events, Wizard form, retry, history |
| `content.js` | page-ready events, page-context fetch, Wizard form steps, Optimize / History buttons |
| `report.html/js` | progress, result, history of a list |
| `build.sh`, `sign.sh` | release build (no `dev.js`), Mozilla signing |
| `dev.js` | dev installs only (not in the release build): self-reload on file change, and a local bridge (127.0.0.1:8765) to start runs from a script |
