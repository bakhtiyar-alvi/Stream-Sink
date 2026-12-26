/**
 * StreamSink Smart Radar v2 (radar.js)
 * Host this file in your StreamSink repo (e.g. https://streamsink.vercel.app/radar.js)
 * and trigger it with the tiny 151-char bookmarklet loader!
 */
(function () {
  const APP_URL = "https://streamsink.vercel.app/";
  const old = document.getElementById("ss-hud");
  if (old) old.remove();

  const AD_RX =
    /doubleclick|googlesyndication|googleadservices|imasdk|exoclick|trafficjunky|juicyads|popads|propellerads|adsterra|realsrv|tsyndicate|adnxs|taboola|outbrain|springserve|spotx|\/(ads?|adserver|advert|vast|vpaid|preroll|pre-roll|midroll|bumper|promo|sponsor|commercial|banner|teaser|preview|trailer|thumb|thumbs|sprite|poster|hover)[\/._-]|[?&](ad|ads|vast|preroll|preview|thumb)=/i;
  const MEDIA_RX = /\.(m3u8|mp4|mpd|webm)(?:[?#]|$)/i;
  const IGNORE_RX = /\.(ts|m4s|vtt|jpg|jpeg|png|gif|webp|css|js)(?:[?#]|$)/i;

  const streamMap = new Map();
  let showAds = false;
  let hooked = false;
  let perfObs = null;

  function cleanUrl(raw) {
    if (!raw || typeof raw !== "string") return "";
    let u = raw
      .replace(/\\u002[fF]/g, "/")
      .replace(/\\u0026/g, "&")
      .replace(/\\u003[dD]/g, "=")
      .replace(/\\\//g, "/")
      .replace(/&amp;/g, "&")
      .replace(/["'<>\\),;]+$/g, "")
      .trim();
    if (u.startsWith("//")) u = location.protocol + u;
    try { u = new URL(u, location.href).href; } catch { return ""; }
    if (!/^https?:/i.test(u) || u.startsWith("blob:") || IGNORE_RX.test(u)) return "";
    return u;
  }

  function scoreStream(u, meta) {
    let s = 50;
    const l = u.toLowerCase();
    const isAd = AD_RX.test(u);
    if (isAd) s -= 115;
    if (/\.m3u8(\?|$)/i.test(l)) s += 45;
    else if (/\.mpd(\?|$)/i.test(l)) s += 35;
    else if (/\.mp4(\?|$)/i.test(l)) s += 18;
    if (/(master|index|playlist|manifest|hls|main|full|movie|episode)/i.test(l)) s += 22;
    if (/(2160p|4k|1440p|1080p|fhd|720p|hd)/i.test(l)) s += 16;
    if (/(360p|240p|144p|low|mobile|small|mini|clip|sample|short)/i.test(l)) s -= 15;
    if (meta) {
      if (meta.size > 0) {
        const mb = meta.size / 1048576;
        if (mb < 0.4 && /\.mp4/i.test(l)) s -= 35;
        else s += Math.min(55, Math.round(Math.log2(mb + 1) * 14));
      }
      if (meta.dur > 30) s += 55;
      else if (meta.dur > 0 && meta.dur < 18) s -= 35;
      if (meta.live) s += 25;
    }
    return { score: s, isAd };
  }

  function addStream(raw, meta) {
    const u = cleanUrl(raw);
    if (!u || !MEDIA_RX.test(u)) return;
    const prev = streamMap.get(u) || { url: u, size: 0, dur: 0, live: false };
    if (meta) {
      if (meta.size && meta.size > prev.size) prev.size = meta.size;
      if (meta.dur && meta.dur > prev.dur) prev.dur = meta.dur;
      if (meta.live) prev.live = true;
    }
    const sc = scoreStream(u, prev);
    prev.score = sc.score;
    prev.isAd = sc.isAd;
    prev.type = /\.m3u8/i.test(u)
      ? /(master|index|playlist)/i.test(u) ? "MASTER" : "HLS"
      : /\.mpd/i.test(u) ? "DASH" : "MP4";
    streamMap.set(u, prev);
  }

  function scanDoc(doc) {
    try {
      doc.querySelectorAll("video,source").forEach((el) => {
        const v = el.tagName === "VIDEO" ? el : el.closest("video");
        const dur = v && isFinite(v.duration) ? v.duration : 0;
        if (el.src) addStream(el.src, { dur });
        if (el.currentSrc) addStream(el.currentSrc, { dur });
      });
      const norm = (doc.documentElement ? doc.documentElement.innerHTML : "")
        .replace(/\\u002[fF]/g, "/")
        .replace(/\\u0026/g, "&")
        .replace(/\\\//g, "/")
        .replace(/&amp;/g, "&");
      (norm.match(/https?:\/\/[^\s"'<>\\`]+?\.(?:m3u8|mp4|mpd)[^\s"'<>\\`]*/gi) || [])
        .forEach((u) => addStream(u));
    } catch {}
  }

  function scanPage() {
    scanDoc(document);
    document.querySelectorAll("iframe").forEach((f) => {
      try { if (f.contentDocument) scanDoc(f.contentDocument); } catch {}
    });
    if (window.performance && performance.getEntriesByType) {
      performance.getEntriesByType("resource").forEach((r) => {
        if (r.name && MEDIA_RX.test(r.name)) {
          addStream(r.name, { size: r.transferSize || r.encodedBodySize || 0 });
        }
      });
    }
    render();
  }

  function enableLiveHook() {
    if (hooked) return;
    hooked = true;
    if (window.fetch && !window.__ssFetch) {
      window.__ssFetch = window.fetch;
      window.fetch = function () {
        try {
          const a = arguments[0];
          const u = typeof a === "string" ? a : a && a.url;
          if (u && MEDIA_RX.test(u)) { addStream(u, { live: true }); render(); }
        } catch {}
        return window.__ssFetch.apply(this, arguments);
      };
    }
    if (window.XMLHttpRequest && !XMLHttpRequest.prototype.__ssOpen) {
      XMLHttpRequest.prototype.__ssOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (m, u) {
        try {
          if (typeof u === "string" && MEDIA_RX.test(u)) { addStream(u, { live: true }); render(); }
        } catch {}
        return XMLHttpRequest.prototype.__ssOpen.apply(this, arguments);
      };
    }
    if (window.PerformanceObserver) {
      try {
        perfObs = new PerformanceObserver((list) => {
          let hit = false;
          list.getEntries().forEach((r) => {
            if (r.name && MEDIA_RX.test(r.name)) {
              addStream(r.name, { live: true, size: r.transferSize || r.encodedBodySize || 0 });
              hit = true;
            }
          });
          if (hit) render();
        });
        perfObs.observe({ entryTypes: ["resource"] });
      } catch {}
    }
    render();
  }

  const fmtSize = (b) => b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : b >= 1024 ? Math.round(b / 1024) + " KB" : "";
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const hud = document.createElement("div");
  hud.id = "ss-hud";
  hud.style.cssText =
    "position:fixed;bottom:14px;left:50%;transform:translateX(-50%);width:min(94vw,430px);max-height:70vh;display:flex;flex-direction:column;background:#0b1222;color:#f8fafc;border:1.5px solid #38bdf8;border-radius:14px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:12px;box-shadow:0 14px 40px rgba(0,0,0,0.85);overflow:hidden;";
  document.body.appendChild(hud);

  function render() {
    const all = Array.from(streamMap.values()).sort((a, b) => b.score - a.score);
    const cleanArr = all.filter((x) => !x.isAd);
    const adCount = all.length - cleanArr.length;
    const list = showAds || !cleanArr.length ? all : cleanArr;

    let html =
      `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#0f172a;border-bottom:1px solid #1e2e4f;">` +
      `<div style="font-weight:800;font-size:13px;color:#fff;">Stream<span style="color:#38bdf8;">Sink</span> Radar <span style="font-size:10px;color:#94a3b8;font-weight:600;">(${cleanArr.length} video${adCount ? `, ${adCount} ad` : ""})</span></div>` +
      `<button id="ss-x" style="background:#1e293b;color:#cbd5e1;border:none;border-radius:6px;padding:3px 8px;cursor:pointer;font-size:12px;">✕</button></div>` +
      `<div style="display:flex;gap:5px;padding:7px 10px;background:#0d1629;border-bottom:1px solid #1e2e4f;flex-wrap:wrap;">` +
      `<button id="ss-hk" style="flex:1;background:${hooked ? "#059669" : "#1e293b"};color:#fff;border:1px solid ${hooked ? "#10b981" : "#334155"};padding:5px 7px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;">${hooked ? "📡 Live Hook ON" : "📡 Live Hook"}</button>` +
      `<button id="ss-re" style="background:#1e293b;color:#e2e8f0;border:1px solid #334155;padding:5px 8px;border-radius:7px;font-size:11px;cursor:pointer;">🔄 Rescan</button>` +
      (adCount ? `<button id="ss-ad" style="background:#1e293b;color:${showAds ? "#fbbf24" : "#94a3b8"};border:1px solid #334155;padding:5px 8px;border-radius:7px;font-size:11px;cursor:pointer;">${showAds ? "Hide" : "Show"} Ads (${adCount})</button>` : "") +
      (cleanArr.length > 1 ? `<button id="ss-all" style="background:#2563eb;color:#fff;border:none;padding:5px 8px;border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;">📦 All</button>` : "") +
      `</div><div style="overflow-y:auto;max-height:46vh;padding:8px;display:flex;flex-direction:column;gap:6px;">`;

    if (!list.length) {
      html += `<div style="text-align:center;padding:16px 8px;color:#94a3b8;line-height:1.5;">No main video found yet.<br><b style="color:#38bdf8;">Live Hook is ON</b> — skip any ad &amp; play the video for 2s.</div>`;
    } else {
      list.forEach((it, i) => {
        let host = "";
        try { host = new URL(it.url).hostname; } catch {}
        const fn = it.url.split("?")[0].split("/").pop() || it.url;
        const bg = it.isAd ? "#7f1d1d" : it.type === "MASTER" || it.type === "HLS" ? "#1d4ed8" : it.type === "DASH" ? "#6d28d9" : "#047857";
        const metaTxt = [fmtSize(it.size), it.dur ? Math.round(it.dur) + "s" : "", it.live ? "LIVE" : ""].filter(Boolean).join(" • ");
        const openUrl = `${APP_URL}?url=${encodeURIComponent(it.url)}&ref=${encodeURIComponent(location.href)}&title=${encodeURIComponent(document.title.slice(0, 80))}`;
        html +=
          `<div style="background:#131f38;border:1px solid ${i === 0 && !it.isAd ? "#10b981" : "#1e2e4f"};border-radius:9px;padding:8px;display:flex;flex-direction:column;gap:5px;">` +
          `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">` +
          `<div style="display:flex;align-items:center;gap:5px;min-width:0;"><span style="background:${bg};color:#fff;padding:1px 5px;border-radius:4px;font-size:10px;font-weight:700;flex-shrink:0;">${it.isAd ? "AD? " : i === 0 ? "★ " : ""}${it.type}</span>` +
          `<span style="color:#94a3b8;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(host)}</span></div>` +
          (metaTxt ? `<span style="color:#38bdf8;font-size:10px;font-family:monospace;flex-shrink:0;">${esc(metaTxt)}</span>` : "") +
          `</div><div style="color:#e2e8f0;font-size:11px;font-family:monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(it.url)}">${esc(fn)}</div>` +
          `<div style="display:flex;gap:6px;">` +
          `<a target="_blank" rel="noopener" href="${esc(openUrl)}" style="flex:1;text-align:center;text-decoration:none;background:#2563eb;color:#fff;padding:5px 8px;border-radius:6px;font-size:11px;font-weight:700;">⬇ StreamSink</a>` +
          `<button data-c="${i}" style="background:#334155;color:#fff;border:none;padding:5px 9px;border-radius:6px;font-size:11px;cursor:pointer;">📋 Copy</button>` +
          `</div></div>`;
      });
    }
    html += `</div>`;
    hud.innerHTML = html;

    hud.querySelector("#ss-x").onclick = () => { if (perfObs) try { perfObs.disconnect(); } catch {} hud.remove(); };
    hud.querySelector("#ss-hk").onclick = enableLiveHook;
    hud.querySelector("#ss-re").onclick = scanPage;
    const ab = hud.querySelector("#ss-ad");
    if (ab) ab.onclick = () => { showAds = !showAds; render(); };
    const lb = hud.querySelector("#ss-all");
    if (lb) lb.onclick = () => {
      window.open(`${APP_URL}?sniff_import=${encodeURIComponent(cleanArr.slice(0, 15).map((x) => x.url).join("\n"))}&ref=${encodeURIComponent(location.href)}&title=${encodeURIComponent(document.title.slice(0, 80))}`, "_blank");
    };
    hud.querySelectorAll("[data-c]").forEach((b) => {
      b.onclick = () => {
        const u = list[+b.getAttribute("data-c")].url;
        if (navigator.clipboard) navigator.clipboard.writeText(u);
        b.textContent = "✔ Copied";
        setTimeout(() => { b.textContent = "📋 Copy"; }, 1400);
      };
    });
  }

  enableLiveHook();
  scanPage();
})();
