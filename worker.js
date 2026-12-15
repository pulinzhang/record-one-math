/**
 * Workers + 静态资源入口：记 IP/城市到 D1，再交给 ASSETS。
 * 查看页：https://math.shpubing.com/admin/visits （输入密钥，不进 Cloudflare）
 */

const SKIP_PREFIXES = [
  "/css/",
  "/js/",
  "/vendor/",
  "/icons/",
  "/admin/"
];

const SKIP_EXTS = [
  ".css",
  ".js",
  ".mjs",
  ".map",
  ".ico",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".woff",
  ".woff2",
  ".ttf",
  ".json",
  ".pdf",
  ".txt",
  ".xml"
];

const ADMIN_LIMIT = 100;
const COOKIE_NAME = "visits_key";

function shouldLog(pathname) {
  if (!pathname || pathname === "/favicon.ico") return false;
  const lower = pathname.toLowerCase();
  for (const p of SKIP_PREFIXES) {
    if (lower.startsWith(p)) return false;
  }
  for (const ext of SKIP_EXTS) {
    if (lower.endsWith(ext)) return false;
  }
  if (pathname === "/" || lower.endsWith(".html") || lower.endsWith("/")) {
    return true;
  }
  return false;
}

function logVisit(env, request, path) {
  if (!env.DB) return Promise.resolve();
  const cf = request.cf || {};
  return env.DB.prepare(
    `INSERT INTO visits (visited_at, path, ip, city, country, region, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      new Date().toISOString(),
      path,
      request.headers.get("CF-Connecting-IP") || "",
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
    out[k] = decodeURIComponent(v);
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

function authorized(request, env, url) {
  const expected = env.VISITS_ADMIN_KEY;
  if (!expected) return false;
  return submittedKey(request, url) === expected;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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
  <p class="hint">不链到目录。密钥在部署配置里的 VISITS_ADMIN_KEY。</p>
</body>
</html>`;
}

function renderHtml(rows) {
  const tr = rows
    .map(
      (r) => `<tr>
      <td>${escapeHtml(r.visited_at)}</td>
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
  </style>
</head>
<body>
  <h1>访问日志</h1>
  <p class="meta">最近 ${rows.length} 条（最多 ${ADMIN_LIMIT}） · <a class="out" href="/admin/visits?logout=1">退出</a></p>
  <table>
    <thead>
      <tr>
        <th>时间</th><th>IP</th><th>城市</th><th>国家</th><th>地区</th><th>路径</th>
      </tr>
    </thead>
    <tbody>
      ${tr || "<tr><td colspan=\"6\">暂无记录</td></tr>"}
    </tbody>
  </table>
</body>
</html>`;
}

async function readFormKey(request) {
  const ct = request.headers.get("Content-Type") || "";
  if (!ct.includes("application/x-www-form-urlencoded")) return "";
  const text = await request.text();
  return new URLSearchParams(text).get("key") || "";
}

function cookieHeader(key) {
  return `${COOKIE_NAME}=${encodeURIComponent(key)}; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
}

function clearCookieHeader() {
  return `${COOKIE_NAME}=; Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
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
    const key = await readFormKey(request);
    const expected = env.VISITS_ADMIN_KEY;
    if (!expected || key !== expected) {
      return new Response(renderLogin("密钥不对"), {
        status: 401,
        headers: { "Content-Type": "text/html; charset=utf-8" }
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

  try {
    const { results } = await env.DB.prepare(
      `SELECT visited_at, ip, city, country, region, path
       FROM visits
       ORDER BY id DESC
       LIMIT ?`
    )
      .bind(ADMIN_LIMIT)
      .all();

    const rows = results || [];
    if (wantJson) {
      return Response.json({ ok: true, rows });
    }

    const headers = { "Content-Type": "text/html; charset=utf-8" };
    const qKey = url.searchParams.get("key");
    if (qKey && qKey === env.VISITS_ADMIN_KEY) {
      headers["Set-Cookie"] = cookieHeader(qKey);
    }

    return new Response(renderHtml(rows), { headers });
  } catch (err) {
    return new Response(String(err?.message || err), { status: 500 });
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/admin/visits" || path === "/admin/visits/") {
      return handleAdmin(request, env);
    }

    if (shouldLog(path)) {
      ctx.waitUntil(logVisit(env, request, path));
    }

    return env.ASSETS.fetch(request);
  }
};
