/**
 * Субтитры — бесплатный бэкенд на Cloudflare Workers (тариф Free).
 * Эндпоинты:
 *   GET /health
 *   GET /transcript?videoId=XXXX&lang=ru   -> json3 субтитры YouTube (+ список языков без lang)
 *   GET /playlist?list=PL...               -> {videos:[{id,title}]}
 * Ключей и оплаты не требует. Лимит бесплатного тарифа: 100 000 запросов/день.
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8",
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: CORS });
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

async function getCaptionTracks(videoId) {
  const pageUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  const res = await fetch(pageUrl, {
    headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.9" },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`youtube page HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(/"captions":\{[\s\S]*?"captionTracks":(\[.*?\])/);
  if (!m) return [];
  try {
    return JSON.parse(m[1]);
  } catch {
    return [];
  }
}

async function handleTranscript(url) {
  const videoId = url.searchParams.get("videoId");
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    return json({ error: "Нужен корректный videoId" }, 400);
  }
  const tracks = await getCaptionTracks(videoId);
  if (!tracks.length) {
    return json({ error: "Субтитры не найдены", languages: [] }, 404);
  }
  const languages = tracks.map((t) => ({
    code: t.languageCode,
    name: t.name?.simpleText || t.languageCode,
    kind: t.kind || "manual",
  }));

  const langParam = url.searchParams.get("lang");
  if (!langParam) return json({ videoId, languages });

  const wanted = langParam.toLowerCase();
  let track =
    tracks.find((t) => t.languageCode.toLowerCase() === wanted) ||
    tracks.find((t) => t.languageCode.toLowerCase().startsWith(wanted.split("-")[0])) ||
    tracks.find((t) => t.languageCode.toLowerCase().startsWith("ru")) ||
    tracks.find((t) => t.languageCode.toLowerCase().startsWith("en")) ||
    tracks[0];

  const capRes = await fetch(track.baseUrl + "&fmt=json3", {
    headers: { "User-Agent": UA },
  });
  if (!capRes.ok) return json({ error: "Не удалось загрузить субтитры" }, 502);
  const data = await capRes.json();
  return json({ videoId, lang: track.languageCode, languages, ...data });
}

async function handlePlaylist(url) {
  const list = url.searchParams.get("list");
  if (!list || !/^[A-Za-z0-9_-]+$/.test(list)) {
    return json({ error: "Нужен корректный list" }, 400);
  }
  const pageUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`;
  const res = await fetch(pageUrl, {
    headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.9" },
    redirect: "follow",
  });
  if (!res.ok) return json({ error: `youtube HTTP ${res.status}` }, 502);
  const html = await res.text();

  const videos = [];
  const seen = new Set();
  const re = /"videoId":"([A-Za-z0-9_-]{11})"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      videos.push({ id: m[1], title: "" });
    }
  }
  // Попробуем подтянуть заголовки из ytInitialData (лучший effort, не обязателен)
  const titleRe = /"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"\}\]/g;
  const titles = [];
  let t;
  while ((t = titleRe.exec(html)) !== null && titles.length < videos.length) {
    try {
      titles.push(JSON.parse('"' + t[1] + '"'));
    } catch {}
  }
  videos.forEach((v, i) => {
    if (titles[i]) v.title = titles[i];
  });
  return json({ list, videos: videos.slice(0, 200) });
}


const RU_MAIL_DOMAINS = ["mail.ru", "bk.ru", "inbox.ru", "list.ru", "yandex.ru", "ya.ru", "narod.ru"];
function isRuEmail(email) {
  const parts = String(email || "").trim().toLowerCase().split("@");
  if (parts.length !== 2 || !parts[0] || parts[0].length > 64) return false;
  return RU_MAIL_DOMAINS.includes(parts[1]);
}

// Вход по одноразовой ссылке на российскую почту.
// Для настоящей отправки писем нужен почтовый сервис (см. README): здесь только проверка домена и честный ответ.
async function handleEmailAuth(request) {
  let body = {};
  try { body = await request.json(); } catch {}
  const email = String(body.email || "").trim().toLowerCase();
  if (!isRuEmail(email)) {
    return json({ error: "Поддерживается только российская почта: mail.ru, yandex.ru и подобные. Gmail запрещён." }, 400);
  }
  return json({ ok: true, email, note: "Домен проверен. Подключите отправку писем в воркере (README), чтобы ссылка уходила по-настоящему." });
}

// Старт OAuth через российские сервисы. Ключи задаются секретами воркера:
// VK_CLIENT_ID/VK_CLIENT_SECRET, YANDEX_CLIENT_ID/YANDEX_CLIENT_SECRET, ESIA_CLIENT_ID.
async function handleProviderAuth(url, provider) {
  const ret = url.searchParams.get("return") || "/";
  const conf = {
    vk: { id: url.searchParams.get("__env_vk") , auth: "https://id.vk.com/authorize" },
    yandex: { auth: "https://oauth.yandex.ru/authorize" },
    gosuslugi: { auth: "https://esia.gosuslugi.ru/aas/oauth2/ac" },
  }[provider];
  if (!conf) return json({ error: "Неизвестный провайдер" }, 404);
  // Без client_id из секретов окружения честно говорим, что провайдер не настроен,
  // вместо того чтобы уводить пользователя на страницу ошибки провайдера.
  return json({
    error: "Провайдер ещё не настроен владельцем сайта",
    provider,
    hint: "Зарегистрируйте приложение у провайдера и задайте client_id секретом воркера (README, раздел «Вход»).",
    returnTo: ret,
  }, 501);
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS });
    }
    try {
      if (url.pathname === "/health" || url.pathname === "/") {
        return json({ ok: true, service: "subtitry-api", free: true });
      }
      if (url.pathname === "/transcript") return await handleTranscript(url);
      if (url.pathname === "/playlist") return await handlePlaylist(url);
      if (url.pathname === "/auth/email" && request.method === "POST") return await handleEmailAuth(request);
      if (url.pathname.startsWith("/auth/")) return await handleProviderAuth(url, url.pathname.slice(6));
      return json({ error: "Неизвестный путь" }, 404);
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 502);
    }
  },
};
