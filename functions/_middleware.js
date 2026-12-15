/**
 * 静默记录页面访问：IP、城市、路径 → D1 visits。
 * 不改讲义页；写失败不影响正常打开。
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

function shouldLog(pathname) {
  if (!pathname || pathname === "/favicon.ico") return false;
  const lower = pathname.toLowerCase();
  for (const p of SKIP_PREFIXES) {
    if (lower.startsWith(p)) return false;
  }
  for (const ext of SKIP_EXTS) {
    if (lower.endsWith(ext)) return false;
  }
  // 首页、目录路径、.html 讲义 / 方法页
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

export async function onRequest(context) {
  const { request, env, next, waitUntil } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  if (shouldLog(path)) {
    waitUntil(logVisit(env, request, path));
  }

  return next();
}
