(function () {
  "use strict";
  var API = (window.SUBTITRY_API || "").replace(/\/$/, "");
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad(n) { return String(n).padStart(2, "0"); }
  function fmtTime(sec, srt) {
    sec = Math.max(0, Number(sec) || 0);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var si = Math.floor(s), ms = Math.round((s - si) * 1000);
    if (ms === 1000) { ms = 0; si++; }
    return pad(h) + ":" + pad(m) + ":" + pad(si) + (srt ? "," : ".") + String(ms).padStart(3, "0");
  }
  function cleanText(t) {
    return String(t || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
  }
  function toTxt(snips) {
    var seen = {}, out = [];
    snips.forEach(function (s) {
      var t = cleanText(s.text);
      if (t && !seen[t]) { seen[t] = 1; out.push(t); }
    });
    return out.join("\n");
  }
  function toSrt(snips) {
    var out = [], last = "";
    snips.forEach(function (s) {
      var t = cleanText(s.text);
      if (!t || t === last) return;
      last = t;
      var start = s.start || 0, dur = s.duration || 2;
      out.push((out.length + 1) + "\n" + fmtTime(start, true) + " --> " + fmtTime(start + dur, true) + "\n" + t + "\n");
    });
    return out.join("\n");
  }
  function toVtt(snips) {
    var out = ["WEBVTT", ""], last = "";
    snips.forEach(function (s) {
      var t = cleanText(s.text);
      if (!t || t === last) return;
      last = t;
      var start = s.start || 0, dur = s.duration || 2;
      out.push(fmtTime(start, false) + " --> " + fmtTime(start + dur, false) + "\n" + t + "\n");
    });
    return out.join("\n");
  }
  function download(filename, content, mime) {
    var blob = new Blob(["\ufeff" + content], { type: (mime || "text/plain") + ";charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function safeName(s) {
    return String(s || "video").replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "video";
  }
  function setStatus(html, cls) {
    var box = $("statusBox");
    box.hidden = false;
    box.className = "status-box" + (cls ? " " + cls : "");
    box.innerHTML = html;
  }

  function parseYouTubeUrl(raw) {
    var url = String(raw || "").trim();
    if (!url) return null;
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    var u;
    try { u = new URL(url); } catch (e) { return null; }
    var host = u.hostname.replace(/^www\./, "").replace(/^m\./, "");
    if (host === "youtu.be") {
      var id = u.pathname.split("/").filter(Boolean)[0];
      return id ? { type: "video", id: id } : null;
    }
    if (host.endsWith("youtube.com")) {
      if (u.pathname === "/watch") {
        var v = u.searchParams.get("v");
        if (v) return { type: "video", id: v, list: u.searchParams.get("list") || "" };
      }
      if (u.pathname === "/playlist") {
        var list = u.searchParams.get("list");
        return list ? { type: "playlist", id: list } : null;
      }
      var parts = u.pathname.split("/").filter(Boolean);
      if ((parts[0] === "shorts" || parts[0] === "live" || parts[0] === "embed") && parts[1]) return { type: "video", id: parts[1] };
    }
    return null;
  }

  // Резервные публичные прокси (без ключа). Основной надёжный путь — ваш Worker (SUBTITRY_API):
  // бесплатные прокси периодически недоступны, поэтому при пустом API получение субтитров
  // может не сработать — сайт честно сообщает об ошибке, а не показывает пустой результат.
  var PROXIES = [
    function (u) { return "https://api.allorigins.win/raw?url=" + encodeURIComponent(u); },
    function (u) { return "https://api.codetabs.com/v1/proxy/?quest=" + encodeURIComponent(u); },
    function (u) { return "https://corsproxy.io/?url=" + encodeURIComponent(u); }
  ];
  function fetchWithTimeout(url, ms) {
    var c = new AbortController();
    var t = setTimeout(function () { c.abort(); }, ms || 20000);
    return fetch(url, { signal: c.signal }).then(function (r) {
      clearTimeout(t);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r;
    });
  }
  function parseJson3(data) {
    var out = [];
    ((data && data.events) || []).forEach(function (ev) {
      if (!ev.segs) return;
      out.push({ start: (ev.tStartMs || 0) / 1000, duration: (ev.dDurationMs || 2000) / 1000, text: ev.segs.map(function (s) { return s.utf8 || ""; }).join("") });
    });
    return out;
  }
  function tryTimedText(videoId, lang) {
    if (API) {
      return fetchWithTimeout(API + "/transcript?videoId=" + encodeURIComponent(videoId) + "&lang=" + encodeURIComponent(lang))
        .then(function (r) { return r.json(); }).then(function (j) { return parseJson3(j); });
    }
    var base = "https://www.youtube.com/api/timedtext?v=" + encodeURIComponent(videoId) + "&lang=" + encodeURIComponent(lang) + "&fmt=json3";
    var chain = Promise.reject(new Error("start"));
    PROXIES.forEach(function (px) {
      chain = chain.catch(function () {
        return fetchWithTimeout(px(base)).then(function (r) { return r.text(); }).then(function (txt) {
          var s = parseJson3(JSON.parse(txt));
          if (!s.length) throw new Error("empty");
          return s;
        });
      });
    });
    return chain;
  }

  var current = null;
  var playlistVideos = [];
  var playlistCache = {}; // videoId -> {title, snips}

  function renderResult(title, videoId, langs, byLang) {
    current = { title: title, videoId: videoId, langs: langs, byLang: byLang };
    $("resultSection").hidden = false;
    $("resultTitle").textContent = title || "Видео " + videoId;
    var thumb = $("resultThumb");
    thumb.src = "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg";
    thumb.alt = "";
    thumb.hidden = false;
    var sel = $("langSelect");
    sel.innerHTML = "";
    langs.forEach(function (l) {
      var o = document.createElement("option");
      o.value = l.code;
      o.textContent = l.label || l.code;
      sel.appendChild(o);
    });
    sel.onchange = showPreview;
    showPreview();
    $("resultMeta").textContent = "Видео: " + videoId + " · доступно языков: " + langs.length;
    $("resultSection").scrollIntoView({ behavior: "smooth", block: "start" });
    saveHistory({ title: title || videoId, videoId: videoId, at: Date.now() });
  }
  function currentSnips() { return (current && current.byLang[$("langSelect").value]) || []; }
  function showPreview() {
    var txt = toTxt(currentSnips());
    $("transcriptPreview").textContent = txt.length > 20000 ? txt.slice(0, 20000) + "\n\n… (превью усечено, полный текст — в скачанном файле)" : txt;
  }
  function baseFile() { return safeName(current ? current.title : "transcript"); }
  $("dlTxt").addEventListener("click", function () { if (current) download(baseFile() + ".txt", toTxt(currentSnips())); });
  $("dlSrt").addEventListener("click", function () { if (current) download(baseFile() + ".srt", toSrt(currentSnips())); });
  $("dlVtt").addEventListener("click", function () { if (current) download(baseFile() + ".vtt", toVtt(currentSnips()), "text/vtt"); });
  $("copyBtn").addEventListener("click", function () {
    if (!current) return;
    if (navigator.clipboard) navigator.clipboard.writeText(toTxt(currentSnips())).then(function () { setStatus("Текст скопирован в буфер обмена.", "ok"); });
  });

  function saveHistory(item) {
    try {
      var raw = localStorage.getItem("subtitry-history");
      var arr = raw ? JSON.parse(raw) : [];
      arr = arr.filter(function (x) { return x.videoId !== item.videoId; });
      arr.unshift(item);
      localStorage.setItem("subtitry-history", JSON.stringify(arr.slice(0, 30)));
    } catch (e) {}
  }

  function fetchPlaylist(listId) {
    setStatus('<span class="spinner" aria-hidden="true"></span>Загружаем список видео плейлиста…');
    var done = function (videos) {
      playlistVideos = videos;
      if (!videos.length) {
        setStatus("Не удалось прочитать плейлист: YouTube мог ограничить автоматический доступ. Попробуйте ссылку на отдельное видео из этого плейлиста.", "error");
        return;
      }
      setStatus("В плейлисте " + videos.length + " видео. Нажмите «Субтитры» у нужного видео — или скачайте весь плейлист одним TXT ниже.", "ok");
      $("resultSection").hidden = false;
      $("resultTitle").textContent = "Плейлист";
      $("resultMeta").textContent = "ID плейлиста: " + listId + " · видео: " + videos.length;
      $("resultThumb").hidden = true;
      $("transcriptPreview").textContent = "";
      $("playlistBar").hidden = false;
      $("playlistInfo").textContent = "Весь плейлист одним чистым TXT — только текст каждого видео с заголовками, без служебных файлов.";
      renderPlaylistList();
      $("resultSection").scrollIntoView({ behavior: "smooth" });
    };
    if (API) {
      fetchWithTimeout(API + "/playlist?list=" + encodeURIComponent(listId))
        .then(function (r) { return r.json(); }).then(function (j) { done(j.videos || []); })
        .catch(function () { fetchPlaylistViaProxy(listId).then(done); });
    } else fetchPlaylistViaProxy(listId).then(done);
  }
  function fetchPlaylistViaProxy(listId) {
    var page = "https://www.youtube.com/playlist?list=" + encodeURIComponent(listId);
    var chain = Promise.reject(new Error("start"));
    PROXIES.forEach(function (px) {
      chain = chain.catch(function () {
        return fetchWithTimeout(px(page), 25000).then(function (r) { return r.text(); }).then(function (html) {
          var ids = [], seen = {};
          var re = /"videoId":"([A-Za-z0-9_-]{11})"/g, m;
          while ((m = re.exec(html)) !== null) if (!seen[m[1]]) { seen[m[1]] = 1; ids.push({ id: m[1], title: "" }); }
          if (!ids.length) throw new Error("empty");
          return ids.slice(0, 200);
        });
      });
    });
    return chain.catch(function () { return []; });
  }
  function renderPlaylistList() {
    var wrap = $("playlistList");
    wrap.innerHTML = "";
    wrap.hidden = !playlistVideos.length;
    playlistVideos.forEach(function (v, i) {
      var row = document.createElement("div");
      row.className = "playlist-item";
      row.innerHTML = '<img loading="lazy" alt="" src="https://i.ytimg.com/vi/' + esc(v.id) + '/hqdefault.jpg">' +
        '<span class="pi-title">' + (i + 1) + ". " + esc(v.title || v.id) + '</span><span class="pi-status" data-status></span>';
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-secondary btn-sm";
      b.textContent = "Субтитры";
      b.addEventListener("click", function () { fetchVideo(v.id, v.title, row); });
      row.appendChild(b);
      wrap.appendChild(row);
    });
  }

  $("dlPlaylistTxt").addEventListener("click", function () {
    if (!playlistVideos.length) return;
    var btn = $("dlPlaylistTxt");
    btn.disabled = true;
    setStatus('<span class="spinner" aria-hidden="true"></span>Собираем плейлист в один TXT — это может занять минуту…');
    var parts = [], idx = 0, missing = 0;
    function next() {
      if (idx >= playlistVideos.length) {
        btn.disabled = false;
        var missingNote = missing ? "\n\n" + missing + " видео без доступных субтитров пропущено." : "";
        download("Плейлист — все субтитры.txt", parts.join("\n\n\n") + missingNote);
        setStatus("Готово: один TXT со всеми доступными видео плейлиста" + (missing ? " (пропущено без субтитров: " + missing + ")" : "") + ".", "ok");
        return;
      }
      var v = playlistVideos[idx++];
      if (playlistCache[v.id]) {
        parts.push("=== " + idx + ". " + (v.title || v.id) + " ===\n\n" + toTxt(playlistCache[v.id]));
        next();
        return;
      }
      tryTimedText(v.id, "ru").catch(function () { return tryTimedText(v.id, "en"); }).then(function (snips) {
        if (snips && snips.length) {
          playlistCache[v.id] = snips;
          parts.push("=== " + idx + ". " + (v.title || v.id) + " ===\n\n" + toTxt(snips));
        } else missing++;
        next();
      }).catch(function () { missing++; next(); });
    }
    next();
  });

  function fetchVideo(videoId, knownTitle, rowEl) {
    $("fetchBtn").disabled = true;
    setStatus('<span class="spinner" aria-hidden="true"></span>Проверяем доступные субтитры для видео ' + esc(videoId) + "…");
    if (rowEl) { var st = rowEl.querySelector("[data-status]"); if (st) st.textContent = "загружаем…"; }
    var prefer = ["ru", "en"];
    function attempt(i) {
      if (i >= prefer.length) {
        setStatus("Субтитры не нашлись или YouTube ограничил автоматический запрос. Если у видео точно есть субтитры, попробуйте ещё раз чуть позже.", "error");
        $("fetchBtn").disabled = false;
        if (rowEl) { var s2 = rowEl.querySelector("[data-status]"); if (s2) s2.textContent = "нет субтитров"; }
        return;
      }
      tryTimedText(videoId, prefer[i]).then(function (snips) {
        if (!snips.length) { attempt(i + 1); return; }
        var langs = [{ code: prefer[i], label: prefer[i] === "ru" ? "Русский (ru)" : "Английский (en)" }];
        var byLang = {}; byLang[prefer[i]] = snips;
        var other = prefer[i] === "ru" ? "en" : "ru";
        tryTimedText(videoId, other).then(function (sn2) {
          if (sn2.length) { langs.push({ code: other, label: other === "ru" ? "Русский (ru)" : "Английский (en)" }); byLang[other] = sn2; }
          finish(langs, byLang);
        }).catch(function () { finish(langs, byLang); });
        function finish(l, b) {
          setStatus("Субтитры получены. Выберите язык и формат — скачается только файл с текстом.", "ok");
          $("fetchBtn").disabled = false;
          renderResult(knownTitle || ("Видео " + videoId), videoId, l, b);
        }
      }).catch(function () { attempt(i + 1); });
    }
    attempt(0);
  }

  $("fetchForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var parsed = parseYouTubeUrl($("urlInput").value);
    if (!parsed) {
      setStatus("Не похожа на ссылку YouTube. Вставьте ссылку вида https://www.youtube.com/watch?v=… или на плейлист.", "error");
      return;
    }
    $("playlistList").hidden = true;
    $("playlistBar").hidden = true;
    playlistVideos = [];
    if (parsed.type === "playlist") fetchPlaylist(parsed.id);
    else fetchVideo(parsed.id);
  });

  // Меню (паттерн simaklaw)
  var menuBtn = document.querySelector(".menu-btn");
  var navPanel = document.querySelector(".nav-panel");
  if (menuBtn && navPanel) {
    menuBtn.addEventListener("click", function () {
      var open = navPanel.classList.toggle("open");
      menuBtn.setAttribute("aria-expanded", String(open));
    });
    navPanel.addEventListener("click", function () { navPanel.classList.remove("open"); });
  }

  // Анимированные счётчики (паттерн simaklaw)
  document.querySelectorAll("[data-count]").forEach(function (el) {
    var target = parseInt(el.getAttribute("data-count") || "0", 10);
    var finalLabel = el.textContent.trim();
    el.textContent = finalLabel; // финальное значение видно сразу, анимация — усиление
    var suffix = el.textContent.indexOf("₽") >= 0 ? " ₽" : "";
    var prefix = el.textContent.indexOf("%") >= 0 ? "" : "";
    var started = false;
    function run() {
      if (started) return;
      started = true;
      var t0 = performance.now();
      function tick(now) {
        var p = Math.min(1, (now - t0) / 900);
        var val = Math.round(target * (1 - Math.pow(1 - p, 3)));
        el.textContent = val + (p === 1 ? suffix : "");
        if (p < 1) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (en) { en.forEach(function (x) { if (x.isIntersecting) run(); }); }, { threshold: 0.4 }).observe(el);
    } else run();
    void prefix;
  });

  // PWA install
  var deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredPrompt = e;
    $("installBtn").hidden = false;
  });
  $("installBtn").addEventListener("click", function () {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    deferredPrompt.userChoice.then(function () { deferredPrompt = null; $("installBtn").hidden = true; });
  });

  // HLS-фон CTA (Mux, паттерн из задания). Без hls.js: Safari играет HLS нативно;
  // для остальных браузеров лениво подгружаем hls.js с CDN только когда блок виден.
  (function initCtaVideo() {
    var video = $("ctaVideo");
    if (!video) return;
    // Основной поток из задания (Mux) может быть закрыт политикой владельца для чужих доменов.
    // Поэтому пробуем его первым, а при ошибке манифеста — открытый тестовый HLS-поток.
    var SOURCES = [
      "https://stream.mux.com/8wrHPCX2dC3msyYU9ObwqNdm00u3ViXvOSHUMRYSEe5Q.m3u8",
      "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8"
    ];
    var started = false;
    function playSource(i) {
      if (i >= SOURCES.length) return; // фон останется тёмным градиентом — сайт не ломается
      var src = SOURCES[i];
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.onerror = function () { playSource(i + 1); };
        video.src = src;
        var pr = video.play();
        if (pr && pr.catch) pr.catch(function () { /* автоплей мог быть запрещён — ок */ });
        return;
      }
      if (window.Hls && window.Hls.isSupported()) {
        var hls = new window.Hls({ enableWorker: true });
        hls.loadSource(src);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, function () { video.play().catch(function () {}); });
        hls.on(window.Hls.Events.ERROR, function (_e, data) {
          if (data && data.fatal) { try { hls.destroy(); } catch (e) {} playSource(i + 1); }
        });
        return;
      }
      playSource(i + 1);
    }
    function start() {
      if (started) return;
      started = true;
      if (window.Hls || !window.Hls) {
        var s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.13/dist/hls.min.js";
        s.onload = function () { playSource(0); };
        s.onerror = function () { playSource(0); };
        document.head.appendChild(s);
        // если canPlayType нативный — не ждём CDN
        if (video.canPlayType("application/vnd.apple.mpegurl")) playSource(0);
      }
    }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (en) {
        en.forEach(function (x) { if (x.isIntersecting) start(); });
      }, { rootMargin: "300px" }).observe(video);
    } else start();
  })();
})();
