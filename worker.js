/**
 * Workers + 静态资源入口：记 IP/城市到 D1，再交给 ASSETS。
 * 管理页：/admin/visits?key=…（环境变量 VISITS_ADMIN_KEY）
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

function authorized(request, env) {
  const expected = env.VISITS_ADMIN_KEY;
  if (!expected) return false;
  const url = new URL(request.url);
  const q = url.searchParams.get("key") || "";
  const auth = request.headers.get("Authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  return q === expected || bearer === expected;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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
    th, td { border: 1px solid #ccc; padding: 0.4rem 0.55rem; text-align: left; vertical-align: top; }
    th { background: #1e3a5f; color: #fff; }
    tr:nth-child(even) { background: #f6f8fa; }
    .meta { color: #555; margin-bottom: 1rem; }
  </style>
</head>
<body>
  <h1>访问日志</h1>
  <p class="meta">最近 ${rows.length} 条（最多 ${ADMIN_LIMIT}）</p>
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

async function handleAdmin(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  if (!authorized(request, env)) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!env.DB) {
    return new Response("D1 binding DB missing", { status: 500 });
  }

  const url = new URL(request.url);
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
    return new Response(renderHtml(rows), {
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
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
