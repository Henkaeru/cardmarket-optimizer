// Development only (inert in a normal install): reloads the add-on when its files change (never during
// a run), and lets a local script (a bridge on 127.0.0.1:8765) start a run or a cart fill and read the state ("start", "fillCart", "state" jobs).
(async () => {
  if ((await browser.management.getSelf()).installType !== "development") return;
  const FILES = browser.runtime.getManifest().background.scripts.concat(["manifest.json", "content.js", "report.html", "report.js"]);
  const snap = async () => (await Promise.all(FILES.map((f) => fetch(browser.runtime.getURL(f), { cache: "no-store" }).then((r) => r.text())))).join("\0");
  const first = await snap();
  setInterval(async () => { if (!state.running && (await snap()) !== first) browser.runtime.reload(); }, 1500);

  // The bridge holds /next open until a job comes (long-poll); when it is not running, retry every 5 s.
  for (;;) {
    try {
      const r = await fetch("http://127.0.0.1:8765/next");
      if (r.status === 200) {
        const job = await r.json();
        if (job.type === "start") run(job);
        if (job.type === "fillCart") fillCart(job);
        await fetch("http://127.0.0.1:8765/result", { method: "POST", body: JSON.stringify({ id: job.id, status: 200, text: JSON.stringify(state) }) });
      }
    } catch (e) {
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
})();
