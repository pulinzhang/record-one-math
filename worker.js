/**
 * Workers + 静态资源入口：记 IP/城市到 D1，再交给 ASSETS。
 * 查看页：https://math.shpubing.com/admin/visits （输入密钥，不进 Cloudflare）
 * 白名单 + 200 + text/html；解码路径入库；扫站 IP 直接 403；同 IP+路径 60s 去重。
 */

const ADMIN_LIMIT = 100;
const COOKIE_NAME = "visits_key";
const DEDUP_MS = 60_000;

/** 已知扫站 IP：进 Worker 即 403，不 fetch 静态资源 */
const BLOCKED_IPS = new Set([
  "103.218.240.222",
  "152.32.135.105"
]);

/** isolate 内短时去重：(ip, path) → 过期时间戳 */
const recentLogs = new Map();

function normalizePath(pathname) {
  if (!pathname) return "";
  const raw = String(pathname);
  const lowerRaw = raw.toLowerCase();
  if (
    raw.includes("..") ||
    lowerRaw.includes("%2e%2e") ||
    lowerRaw.includes("%252e")
  ) {
    return "";
  }
  let path = raw;
  // 反复解码，避免 %E7%AB%8B 这类编码进库
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(path);
      if (next === path) break;
      path = next;
    } catch {
      return "";
    }
  }
  if (path.includes("..")) return "";
  // 去掉多余斜杠，保留开头单个 /
  path = path.replace(/\/{2,}/g, "/");
  if (path.length > 1 && path.endsWith("/")) {
    path = path.slice(0, -1);
  }
  return path;
}

function isContentDir(path) {
  return (
    path.startsWith("/lectures/") ||
    path.startsWith("/方法/") ||
    path.startsWith("/exercises/")
  );
}

/** 讲义等常省略 .html：规范成带后缀的 URL 路径（解码后的中文） */
function canonicalLogPath(pathname) {
  const path = normalizePath(pathname);
  if (!path) return "";
  if (path === "/" || path === "/index.html" || path === "/assistant.html") {
    return path === "/index.html" ? "/" : path;
  }
  if (!isContentDir(path)) return "";
  const lower = path.toLowerCase();
  if (lower.endsWith(".html")) return path;
  // 无扩展名 → 视为 .html 页面（与静态资源 html_handling 一致）
  if (!/\.[a-z0-9]+$/i.test(path)) return `${path}.html`;
  return "";
}

/**
 * 入库给人看的中文标题，例如：
 * 讲义 · 立体几何与向量 · 底面先出直角
 */
function friendlyPath(pathname) {
  const path = canonicalLogPath(pathname);
  if (!path) return "";
  if (path === "/") return "首页";
  if (path === "/assistant.html") return "助手";

  let kind = "";
  let rest = path;
  if (rest.startsWith("/lectures/")) {
    kind = "讲义";
    rest = rest.slice("/lectures/".length);
  } else if (rest.startsWith("/方法/")) {
    kind = "方法";
    rest = rest.slice("/方法/".length);
  } else if (rest.startsWith("/exercises/")) {
    kind = "练习";
    rest = rest.slice("/exercises/".length);
  } else {
    return path;
  }
  if (rest.toLowerCase().endsWith(".html")) {
    rest = rest.slice(0, -5);
  }
  const parts = rest.split("/").filter(Boolean);
  return [kind, ...parts].join(" · ");
}

/** 只记本站真实页面；扫站乱撞的路径一律不记 */
function shouldLog(pathname) {
  return Boolean(canonicalLogPath(pathname));
}

function isHtmlResponse(response) {
  const ct = (response.headers.get("content-type") || "").toLowerCase();
  return ct.includes("text/html");
}

function shouldSkipDedup(ip, path) {
  const key = `${ip}\0${path}`;
  const now = Date.now();
  const exp = recentLogs.get(key);
  if (exp && exp > now) return true;
  recentLogs.set(key, now + DEDUP_MS);
  if (recentLogs.size > 2000) {
    for (const [k, v] of recentLogs) {
      if (v <= now) recentLogs.delete(k);
    }
  }
  return false;
}

function logVisit(env, request, path) {
  if (!env.DB) return Promise.resolve();
  const ip = request.headers.get("CF-Connecting-IP") || "";
  if (shouldSkipDedup(ip, path)) return Promise.resolve();
  const cf = request.cf || {};
  return env.DB.prepare(
    `INSERT INTO visits (visited_at, path, ip, city, country, region, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      new Date().toISOString(),
      path,
      ip,
      cf.city || "",
      cf.country || "",
      cf.region || "",
      request.headers.get("User-Agent") || ""
    )
    .run()
    .catch(() => {});
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function submittedKey(request, url) {
  const q = url.searchParams.get("key") || "";
  if (q) return q;
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7);
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  return cookies[COOKIE_NAME] || "";
}

/** 恒定时间比较，避免简单 !== 的时序差异 */
function keysMatch(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const aa = enc.encode(a);
  const bb = enc.encode(b);
  if (aa.byteLength !== bb.byteLength) {
    // 仍做一次等长比较，削弱长度泄漏
    crypto.subtle.timingSafeEqual(aa, aa);
    return false;
  }
  return crypto.subtle.timingSafeEqual(aa, bb);
}

function authorized(request, env, url) {
  const expected = env.VISITS_ADMIN_KEY;
  if (!expected) return false;
  return keysMatch(submittedKey(request, url), expected);
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 入库仍是 UTC；前端显示北京时间（东八区） */
function formatBeijingTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? "");
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

function renderLogin(error) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>访问日志</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 2rem; color: #1a1a1a; max-width: 24rem; }
    h1 { font-size: 1.25rem; }
    label { display: block; margin: 1rem 0 0.35rem; }
    input { width: 100%; padding: 0.5rem 0.6rem; font-size: 1rem; box-sizing: border-box; }
    button { margin-top: 1rem; padding: 0.5rem 1rem; font-size: 1rem; cursor: pointer; }
    .err { color: #b00020; margin-top: 0.75rem; }
    .hint { color: #555; font-size: 0.875rem; margin-top: 1rem; }
  </style>
</head>
<body>
  <h1>访问日志</h1>
  <form method="post" action="/admin/visits">
    <label for="key">密钥</label>
    <input id="key" name="key" type="password" autocomplete="current-password" required>
    <button type="submit">查看</button>
  </form>
  ${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
  <p class="hint">不链到目录。只统计本站讲义等真实页面。</p>
</body>
</html>`;
}

function likeContains(s) {
  return `%${String(s).replace(/[%_\\]/g, "")}%`;
}

/** Date → datetime-local 用的北京时间字符串 YYYY-MM-DDTHH:mm */
function formatBeijingDateTimeLocal(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

/** 默认：当前起近一个月（北京时间填进表单） */
function defaultTimeRange() {
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  return {
    from: formatBeijingDateTimeLocal(start),
    to: formatBeijingDateTimeLocal(end)
  };
}

/** 把北京时间的 datetime-local 转成 Date */
function parseBeijingDateTimeLocal(s) {
  const raw = String(s || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return null;
  const normalized = raw.length === 16 ? `${raw}:00` : raw.slice(0, 19);
  const d = new Date(`${normalized}+08:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function readFilters(url) {
  const defaults = defaultTimeRange();
  const hasRange =
    url.searchParams.has("from") || url.searchParams.has("to");
  let from = (url.searchParams.get("from") || "").trim();
  let to = (url.searchParams.get("to") || "").trim();
  if (!hasRange) {
    from = defaults.from;
    to = defaults.to;
  }
  return {
    page: (url.searchParams.get("page") || "").trim(),
    ip: (url.searchParams.get("ip") || "").trim(),
    city: (url.searchParams.get("city") || "").trim(),
    country: (url.searchParams.get("country") || "").trim(),
    from,
    to
  };
}

function buildVisitQuery(filters) {
  const where = [];
  const binds = [];
  if (filters.page) {
    where.push("path LIKE ?");
    binds.push(likeContains(filters.page));
  }
  if (filters.ip) {
    where.push("ip LIKE ?");
    binds.push(likeContains(filters.ip));
  }
  if (filters.city) {
    where.push("city LIKE ?");
    binds.push(likeContains(filters.city));
  }
  if (filters.country) {
    where.push("country LIKE ?");
    binds.push(likeContains(filters.country));
  }
  const fromAt = parseBeijingDateTimeLocal(filters.from);
  const toAt = parseBeijingDateTimeLocal(filters.to);
  if (fromAt) {
    where.push("visited_at >= ?");
    binds.push(fromAt.toISOString());
  }
  if (toAt) {
    where.push("visited_at <= ?");
    binds.push(toAt.toISOString());
  }
  const sql = `SELECT visited_at, ip, city, country, region, path
    FROM visits
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY id DESC
    LIMIT ?`;
  binds.push(ADMIN_LIMIT);
  return { sql, binds };
}

function renderHtml(rows, filters) {
  const f = filters || {};
  const tr = rows
    .map(
      (r) => `<tr>
      <td>${escapeHtml(formatBeijingTime(r.visited_at))}</td>
      <td>${escapeHtml(r.ip)}</td>
      <td>${escapeHtml(r.city)}</td>
      <td>${escapeHtml(r.country)}</td>
      <td>${escapeHtml(r.region)}</td>
      <td>${escapeHtml(r.path)}</td>
    </tr>`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>访问日志</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 1.5rem; color: #1a1a1a; }
    h1 { font-size: 1.25rem; }
    table { border-collapse: collapse; width: 100%; font-size: 0.875rem; }
    th, td { border: 1px solid #ccc; padding: 0.4rem 0.55rem; text-align: left; vertical-align: top; word-break: break-all; }
    th { background: #1e3a5f; color: #fff; }
    tr:nth-child(even) { background: #f6f8fa; }
    .meta { color: #555; margin-bottom: 1rem; }
    a.out { color: #555; font-size: 0.875rem; }
    button { padding: 0.45rem 0.8rem; cursor: pointer; }
    .filters { display: flex; flex-wrap: wrap; gap: 0.55rem 0.75rem; align-items: end; margin: 0 0 1rem; padding: 0.85rem; background: #f6f8fa; border: 1px solid #dbe2ea; border-radius: 8px; }
    .filters label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.8rem; color: #445; }
    .filters input { min-width: 8rem; padding: 0.35rem 0.5rem; font-size: 0.875rem; }
    .filters input[type="datetime-local"] { min-width: 12.5rem; }
    .filters .actions { display: flex; gap: 0.5rem; align-items: center; }
    .purge { margin-bottom: 1rem; }
  </style>
</head>
<body>
  <h1>访问日志</h1>
  <p class="meta">显示 ${rows.length} 条（最多 ${ADMIN_LIMIT}） · 默认近一个月 · <a class="out" href="/admin/visits?logout=1">退出</a></p>
  <form class="filters" method="get" action="/admin/visits">
    <label>页面
      <input name="page" type="search" value="${escapeHtml(f.page || "")}" placeholder="如 讲义、等体积">
    </label>
    <label>IP
      <input name="ip" type="search" value="${escapeHtml(f.ip || "")}" placeholder="如 117.143">
    </label>
    <label>城市
      <input name="city" type="search" value="${escapeHtml(f.city || "")}" placeholder="如 Shanghai">
    </label>
    <label>国家
      <input name="country" type="search" value="${escapeHtml(f.country || "")}" placeholder="如 CN">
    </label>
    <label>开始（北京）
      <input name="from" type="datetime-local" value="${escapeHtml(f.from || "")}">
    </label>
    <label>结束（北京）
      <input name="to" type="datetime-local" value="${escapeHtml(f.to || "")}">
    </label>
    <div class="actions">
      <button type="submit">筛选</button>
      <a class="out" href="/admin/visits">近一个月</a>
    </div>
  </form>
  <form class="purge" method="post" action="/admin/visits">
    <input type="hidden" name="action" value="purge_noise">
    <button type="submit">清理扫站垃圾（只留首页/讲义/方法/练习）</button>
  </form>
  <table>
    <thead>
      <tr>
        <th>时间（北京）</th><th>IP</th><th>城市</th><th>国家</th><th>地区</th><th>页面</th>
      </tr>
    </thead>
    <tbody>
      ${tr || "<tr><td colspan=\"6\">没有符合条件的记录</td></tr>"}
    </tbody>
  </table>
</body>
</html>`;
}

function cookieHeader(key) {
  return `${COOKIE_NAME}=${encodeURIComponent(key)}; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
}

function clearCookieHeader() {
  return `${COOKIE_NAME}=; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

async function purgeNoise(env) {
  // 保留中文友好标题，以及旧版 URL 路径；清掉扫站乱撞
  return env.DB.prepare(
    `DELETE FROM visits
     WHERE path NOT IN ('/', '首页', '/index.html', '/assistant.html', '助手')
       AND path NOT LIKE '/lectures/%'
       AND path NOT LIKE '/方法/%'
       AND path NOT LIKE '/%E6%96%B9%E6%B3%95/%'
       AND path NOT LIKE '/exercises/%'
       AND path NOT LIKE '讲义 · %'
       AND path NOT LIKE '方法 · %'
       AND path NOT LIKE '练习 · %'`
  ).run();
}

async function handleAdmin(request, env) {
  const url = new URL(request.url);

  if (url.searchParams.get("logout") === "1") {
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/admin/visits",
        "Set-Cookie": clearCookieHeader()
      }
    });
  }

  if (request.method === "POST") {
    const ct = request.headers.get("Content-Type") || "";
    let form = new URLSearchParams();
    if (ct.includes("application/x-www-form-urlencoded")) {
      form = new URLSearchParams(await request.text());
    }
    const expected = env.VISITS_ADMIN_KEY;
    const key = form.get("key") || submittedKey(request, url);
    const action = form.get("action") || "";

    if (!expected || !keysMatch(key, expected)) {
      return new Response(renderLogin("密钥不对"), {
        status: 401,
        headers: { "Content-Type": "text/html; charset=utf-8" }
      });
    }

    if (action === "purge_noise") {
      if (!env.DB) {
        return new Response("D1 binding DB missing", { status: 500 });
      }
      await purgeNoise(env).catch(() => {});
      return new Response(null, {
        status: 302,
        headers: { Location: "/admin/visits" }
      });
    }

    return new Response(null, {
      status: 302,
      headers: {
        Location: "/admin/visits",
        "Set-Cookie": cookieHeader(key)
      }
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  if (!env.VISITS_ADMIN_KEY) {
    return new Response(renderLogin("尚未配置 VISITS_ADMIN_KEY"), {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }

  if (!authorized(request, env, url)) {
    return new Response(renderLogin(""), {
      status: 401,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }

  if (!env.DB) {
    return new Response("D1 binding DB missing", { status: 500 });
  }

  const wantJson =
    url.searchParams.get("format") === "json" ||
    (request.headers.get("Accept") || "").includes("application/json");
  const filters = readFilters(url);

  try {
    const { sql, binds } = buildVisitQuery(filters);
    const { results } = await env.DB.prepare(sql).bind(...binds).all();

    const rows = results || [];
    if (wantJson) {
      return Response.json({ ok: true, filters, rows });
    }

    const headers = { "Content-Type": "text/html; charset=utf-8" };
    const qKey = url.searchParams.get("key");
    if (qKey && keysMatch(qKey, env.VISITS_ADMIN_KEY)) {
      headers["Set-Cookie"] = cookieHeader(qKey);
    }

    return new Response(renderHtml(rows, filters), { headers });
  } catch (err) {
    return new Response(String(err?.message || err), { status: 500 });
  }
}

export default {
  async fetch(request, env, ctx) {
    const ip = request.headers.get("CF-Connecting-IP") || "";
    if (BLOCKED_IPS.has(ip)) {
      return new Response("Forbidden", { status: 403 });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/admin/visits" || path === "/admin/visits/") {
      return handleAdmin(request, env);
    }

    // 省略 .html：内部改拉真实文件。配合 assets.html_handling=none，避免
    // .html ↔ 无后缀互跳造成浏览器「重定向次数过多」。
    // 首页：html_handling=none 时 / 不会自动落到 index.html；若跟跳转会被下面拦成 404。
    const logPath = canonicalLogPath(path);
    const normalized = normalizePath(path);
    let assetRequest = request;
    let assetPath = "";
    if (normalized === "/" || normalized === "") {
      assetPath = "/index.html";
    } else if (logPath && logPath !== normalized && logPath.endsWith(".html")) {
      assetPath = logPath;
    }
    if (assetPath) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = assetPath
        .split("/")
        .map((seg) => (seg ? encodeURIComponent(seg) : ""))
        .join("/");
      assetRequest = new Request(assetUrl.toString(), request);
    }

    let response = await env.ASSETS.fetch(assetRequest);

    // 只拦真正的跳转（301/302/…）。304 Not Modified 也是 3xx，
    // 若当成重定向改成 404，刷新时 CSS/JS 会隔一次挂掉。
    const isRedirect = [301, 302, 303, 307, 308].includes(response.status);
    if (isRedirect) {
      if (assetRequest !== request) {
        response = await env.ASSETS.fetch(request);
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        return new Response("Not Found", { status: 404 });
      }
    }

    const title = friendlyPath(path);
    if (
      title &&
      shouldLog(path) &&
      response.ok &&
      isHtmlResponse(response)
    ) {
      ctx.waitUntil(logVisit(env, request, title));
    }

    return response;
  }
};
