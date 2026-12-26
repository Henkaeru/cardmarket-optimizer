// Inside Cardmarket tabs: reports each page load to the background (it waits on these), runs page-context
// jobs for it, and adds the Optimize / History buttons on wants list pages.
browser.runtime.sendMessage({ type: "ready", url: location.href, challenge: /Just a moment/i.test(document.title) });

browser.runtime.onMessage.addListener(async (job) => {
  if (job.type === "html") return { status: 200, url: location.href, text: document.documentElement.outerHTML };
  if (job.type === "fetch") {
    // content.fetch = the page's own fetch, with the site's headers (a plain extension fetch gets 403)
    const f = typeof content !== "undefined" && content.fetch ? content.fetch.bind(content) : fetch;
    const opt = { credentials: "include", referrer: location.href };
    if (job.body != null) Object.assign(opt, { method: "POST", body: job.body, headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" } });
    const r = await f(job.url, opt);
    return { status: r.status, url: r.url, text: await r.text() };
  }
  if (job.type === "dom") { // [{sel, checked|enable|click}] for the Wizard form
    for (const st of job.steps) {
      const els = [...document.querySelectorAll(st.sel)];
      if (!els.length) return { status: 404, url: location.href, text: "no element: " + st.sel };
      for (const el of els) {
        if ("checked" in st) { el.checked = st.checked; el.dispatchEvent(new Event("change", { bubbles: true })); }
        if (st.enable) { el.disabled = false; el.classList.remove("disabled"); }
      }
      if (st.click) els[0].click();
    }
    return { status: 200, url: location.href, text: "ok" };
  }
});

// A wants list: /<lang>/<Game>/Wants/<id>
const list = location.pathname.match(/^\/\w+\/([^/]+)\/Wants\/(\d+)\/?$/);
if (list && !document.getElementById("cmo-buttons")) {
  const game = list[1], listId = Number(list[2]);
  const box = Object.assign(document.createElement("div"), { id: "cmo-buttons" });
  box.style.cssText = "position:fixed;right:1em;bottom:1em;z-index:99999;display:flex;gap:.5em";
  const button = (text, cls, onclick) => Object.assign(document.createElement("button"), { className: "btn " + cls, textContent: text, onclick });
  const start = (mode) => browser.runtime.sendMessage({ type: "start", game, listId, mode });
  const fast = button("Optimize (fast, ~2 min)", "btn-success", () => start("fast"));
  fast.title = "Runs in a tab in front: pass Cardmarket's browser checks there when asked.";
  const slow = button("Optimize in background (~10 min)", "btn-outline-success", () => start("background"));
  slow.title = "Runs in a tab behind, one page at a time, so no browser check should be needed.";
  box.append(fast, slow);
  browser.runtime.sendMessage({ type: "historyCount", game, listId }).then((n) => {
    if (n) box.prepend(button(`History (${n})`, "btn-outline-primary", () => browser.runtime.sendMessage({ type: "openReport", game, listId })));
  });
  document.body.appendChild(box);
}

// The wants overview (/<lang>/<Game>/Wants) lists every wants list: the history of deleted lists is dropped.
const overview = location.pathname.match(/^\/\w+\/([^/]+)\/Wants\/?$/);
if (overview && document.querySelector('form[action*="WantsList_CreateWantsList"]')) {
  const ids = [...new Set([...document.querySelectorAll('a[href*="/Wants/"]')].map((a) => (a.getAttribute("href").match(/\/Wants\/(\d+)$/) || [])[1]).filter(Boolean).map(Number))];
  browser.runtime.sendMessage({ type: "wantsLists", game: overview[1], ids });
}
