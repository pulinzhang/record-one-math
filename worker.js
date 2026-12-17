/**
 * Workers + 静态资源入口：记 IP/城市到 D1，再交给 ASSETS。
 * 查看页：https://math.shpubing.com/admin/visits （输入密钥，不进 Cloudflare）
 * 白名单 + 200 + text/html；解码路径入库；浏览器刷新不记；扫站 IP 直接 403；同 IP+路径 60s 去重。
 * 黑名单/策略存 D1（blocked_ips、block_policy）；默认 30s 内超 30 次自动拉黑。
 */

const ADMIN_LIMIT = 100;
const COOKIE_NAME = "visits_key";
const DEDUP_MS = 60_000;
const BLOCK_CACHE_TTL_MS = 10_000;
const DEFAULT_POLICY = {
  window_seconds: 30,
  max_requests: 30,
  auto_enabled: 1
};

/** 迁移前兜底；建表后以 D1 为准 */
const SEED_BLOCKED_IPS = ["103.218.240.222", "152.32.135.105"];

/** isolate 内短时去重：(ip, path) → 过期时间戳 */
const recentLogs = new Map();

/** isolate 缓存：黑名单 / 策略；滑窗计数 ip → 时间戳[] */
const blockedCache = {
  set: new Set(SEED_BLOCKED_IPS),
  loadedAt: 0
};
const policyCache = {
  policy: { ...DEFAULT_POLICY },
  loadedAt: 0
};
const ipHitTimes = new Map();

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

/** 浏览器刷新：F5 / Ctrl+R 会带 Cache-Control: max-age=0；强制刷新常带 no-cache / Pragma */
function isBrowserRefresh(request) {
  const cacheControl = (request.headers.get("Cache-Control") || "").toLowerCase();
  if (
    cacheControl.includes("max-age=0") ||
    cacheControl.includes("no-cache")
  ) {
    return true;
  }
  const pragma = (request.headers.get("Pragma") || "").toLowerCase();
  return pragma.includes("no-cache");
}

function logVisit(env, request, path) {
  if (!env.DB) return Promise.resolve();
  if (isBrowserRefresh(request)) return Promise.resolve();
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

function nowIso() {
  return new Date().toISOString();
}

/** 静态资源不计入扫站频率（一页讲义可轻松 >30 个 js/css） */
function isStaticAssetPath(pathname) {
  return /\.(js|mjs|cjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|eot|wasm|json|txt|xml|mp[34]|webm|pdf)$/i.test(
    pathname || ""
  );
}

function shouldCountForRateLimit(pathname) {
  const path = normalizePath(pathname) || pathname || "";
  if (!path || path.startsWith("/admin")) return false;
  if (isStaticAssetPath(path)) return false;
  return true;
}

/** 已知搜索引擎爬虫：不计入扫站限流，避免误杀 */
function isSearchCrawler(request) {
  const ua = request.headers.get("User-Agent") || "";
  return /googlebot|bingbot|baiduspider|yandex|duckduckbot|slurp|applebot/i.test(
    ua
  );
}

function normalizePolicy(row) {
  const windowSeconds = Math.max(
    1,
    Math.min(3600, Number(row?.window_seconds) || DEFAULT_POLICY.window_seconds)
  );
  const maxRequests = Math.max(
    1,
    Math.min(10_000, Number(row?.max_requests) || DEFAULT_POLICY.max_requests)
  );
  const autoEnabled = Number(row?.auto_enabled) ? 1 : 0;
  return {
    window_seconds: windowSeconds,
    max_requests: maxRequests,
    auto_enabled: autoEnabled,
    updated_at: row?.updated_at || ""
  };
}

async function refreshPolicyCache(env, force = false) {
  const now = Date.now();
  if (!force && now - policyCache.loadedAt < BLOCK_CACHE_TTL_MS) {
    return policyCache.policy;
  }
  if (!env.DB) {
    policyCache.policy = { ...DEFAULT_POLICY };
    policyCache.loadedAt = now;
    return policyCache.policy;
  }
  try {
    const row = await env.DB.prepare(
      `SELECT window_seconds, max_requests, auto_enabled, updated_at
       FROM block_policy WHERE id = 1`
    ).first();
    policyCache.policy = normalizePolicy(row || DEFAULT_POLICY);
  } catch {
    policyCache.policy = { ...DEFAULT_POLICY };
  }
  policyCache.loadedAt = now;
  return policyCache.policy;
}

async function refreshBlockedCache(env, force = false) {
  const now = Date.now();
  if (!force && now - blockedCache.loadedAt < BLOCK_CACHE_TTL_MS) {
    return blockedCache.set;
  }
  if (!env.DB) {
    blockedCache.set = new Set(SEED_BLOCKED_IPS);
    blockedCache.loadedAt = now;
    return blockedCache.set;
  }
  try {
    const { results } = await env.DB.prepare(
      `SELECT ip FROM blocked_ips WHERE enabled = 1`
    ).all();
    // 表已存在则以 D1 为准（含解除）；SEED 仅在查表失败时兜底
    blockedCache.set = new Set(
      (results || []).map((r) => r.ip).filter(Boolean)
    );
  } catch {
    blockedCache.set = new Set(SEED_BLOCKED_IPS);
  }
  blockedCache.loadedAt = now;
  return blockedCache.set;
}

async function ensureBlockCaches(env) {
  await Promise.all([
    refreshPolicyCache(env),
    refreshBlockedCache(env)
  ]);
}

function upsertBlockedIp(env, { ip, reason, source, hitCount, city, country }) {
  if (!env.DB || !ip) return Promise.resolve();
  const at = nowIso();
  return env.DB.prepare(
    `INSERT INTO blocked_ips
      (ip, reason, source, hit_count, city, country, created_at, updated_at, enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(ip) DO UPDATE SET
       reason = excluded.reason,
       source = excluded.source,
       hit_count = excluded.hit_count,
       city = CASE WHEN excluded.city != '' THEN excluded.city ELSE blocked_ips.city END,
       country = CASE WHEN excluded.country != '' THEN excluded.country ELSE blocked_ips.country END,
       updated_at = excluded.updated_at,
       enabled = 1`
  )
    .bind(
      ip,
      reason || "",
      source || "manual",
      hitCount ?? null,
      city || "",
      country || "",
      at,
      at
    )
    .run()
    .catch(() => {});
}

/**
 * 滑窗计数；超阈值则立刻写入内存黑名单，并返回需 waitUntil 的 D1 Promise。
 * @returns {{ blockedNow: boolean, persist: Promise<void>|null }}
 */
function noteRateHit(env, ip, cf, pathname, request) {
  if (!ip || !shouldCountForRateLimit(pathname)) {
    return { blockedNow: false, persist: null };
  }
  if (request && isSearchCrawler(request)) {
    return { blockedNow: false, persist: null };
  }
  const policy = policyCache.policy || DEFAULT_POLICY;
  if (!policy.auto_enabled) {
    return { blockedNow: false, persist: null };
  }
  if (blockedCache.set.has(ip)) {
    return { blockedNow: true, persist: null };
  }

  const now = Date.now();
  const windowMs = policy.window_seconds * 1000;
  let hits = ipHitTimes.get(ip) || [];
  hits = hits.filter((t) => t > now - windowMs);
  hits.push(now);
  ipHitTimes.set(ip, hits);

  if (ipHitTimes.size > 5000) {
    for (const [k, arr] of ipHitTimes) {
      const kept = arr.filter((t) => t > now - windowMs);
      if (!kept.length) ipHitTimes.delete(k);
      else ipHitTimes.set(k, kept);
    }
  }

  if (hits.length <= policy.max_requests) {
    return { blockedNow: false, persist: null };
  }

  blockedCache.set.add(ip);
  const reason = `${policy.window_seconds}s 内 ${hits.length} 次访问（阈值 ${policy.max_requests}）`;
  const persist = upsertBlockedIp(env, {
    ip,
    reason,
    source: "auto",
    hitCount: hits.length,
    city: cf?.city || "",
    country: cf?.country || ""
  });
  return { blockedNow: true, persist };
}

async function listBlockedIps(env) {
  if (!env.DB) return [];
  try {
    const { results } = await env.DB.prepare(
      `SELECT ip, reason, source, hit_count, city, country, created_at, updated_at, enabled
       FROM blocked_ips
       ORDER BY updated_at DESC
       LIMIT 200`
    ).all();
    return results || [];
  } catch {
    return [];
  }
}

async function updateBlockPolicy(env, form) {
  const policy = normalizePolicy({
    window_seconds: form.get("window_seconds"),
    max_requests: form.get("max_requests"),
    auto_enabled: form.get("auto_enabled") === "1" ? 1 : 0
  });
  const at = nowIso();
  await env.DB.prepare(
    `INSERT INTO block_policy (id, window_seconds, max_requests, auto_enabled, updated_at)
     VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       window_seconds = excluded.window_seconds,
       max_requests = excluded.max_requests,
       auto_enabled = excluded.auto_enabled,
       updated_at = excluded.updated_at`
  )
    .bind(
      policy.window_seconds,
      policy.max_requests,
      policy.auto_enabled,
      at
    )
    .run();
  policyCache.policy = { ...policy, updated_at: at };
  policyCache.loadedAt = Date.now();
  return policy;
}

async function setBlockedEnabled(env, ip, enabled) {
  const at = nowIso();
  await env.DB.prepare(
    `UPDATE blocked_ips SET enabled = ?, updated_at = ? WHERE ip = ?`
  )
    .bind(enabled ? 1 : 0, at, ip)
    .run();
  if (enabled) blockedCache.set.add(ip);
  else blockedCache.set.delete(ip);
  blockedCache.loadedAt = Date.now();
}

async function manualBlockIp(env, form) {
  const ip = String(form.get("ip") || "").trim();
  if (!/^[0-9a-fA-F:.]+$/.test(ip) || ip.length > 45) {
    throw new Error("IP 格式不对");
  }
  const reason = String(form.get("reason") || "手动拉黑").trim().slice(0, 200);
  await upsertBlockedIp(env, {
    ip,
    reason: reason || "手动拉黑",
    source: "manual",
    hitCount: null,
    city: "",
    country: ""
  });
  blockedCache.set.add(ip);
  blockedCache.loadedAt = Date.now();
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

/** Date → 北京日历日 YYYY-MM-DD */
function formatBeijingYmd(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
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

/** 默认：近一个月至今天 23:59（北京时间；查询按 23:59:59） */
function defaultTimeRange() {
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  return {
    from: formatBeijingDateTimeLocal(start),
    to: `${formatBeijingYmd(end)}T23:59`
  };
}

/** 把北京时间的 datetime-local 转成 Date；结束时刻缺秒时用 :59 */
function parseBeijingDateTimeLocal(s, { endOfMinute = false } = {}) {
  const raw = String(s || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return null;
  const sec = endOfMinute ? "59" : "00";
  const normalized = raw.length === 16 ? `${raw}:${sec}` : raw.slice(0, 19);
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
  const toAt = parseBeijingDateTimeLocal(filters.to, { endOfMinute: true });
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

function normalizeAdminTab(raw) {
  const t = String(raw || "").trim();
  if (t === "policy" || t === "blocked") return t;
  return "visits";
}

function adminTabHref(tab) {
  if (tab === "policy") return "/admin/visits?tab=policy";
  if (tab === "blocked") return "/admin/visits?tab=blocked";
  return "/admin/visits?tab=visits";
}

function renderHtml(rows, filters, policy, blockedRows, tab) {
  const f = filters || {};
  const p = policy || DEFAULT_POLICY;
  const active = normalizeAdminTab(tab);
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

  const blockedTr = (blockedRows || [])
    .map((r) => {
      const on = Number(r.enabled) === 1;
      return `<tr class="${on ? "" : "off"}">
      <td>${escapeHtml(r.ip)}</td>
      <td>${escapeHtml(r.source)}</td>
      <td>${escapeHtml(r.reason)}</td>
      <td>${r.hit_count == null ? "—" : escapeHtml(r.hit_count)}</td>
      <td>${escapeHtml(r.city || "")} ${escapeHtml(r.country || "")}</td>
      <td>${escapeHtml(formatBeijingTime(r.updated_at))}</td>
      <td>${on ? "生效" : "已解除"}</td>
      <td>
        <form method="post" action="/admin/visits" style="display:inline">
          <input type="hidden" name="action" value="${on ? "unblock_ip" : "reblock_ip"}">
          <input type="hidden" name="tab" value="blocked">
          <input type="hidden" name="ip" value="${escapeHtml(r.ip)}">
          <button type="submit">${on ? "解除" : "重新拉黑"}</button>
        </form>
      </td>
    </tr>`;
    })
    .join("\n");

  const title =
    active === "policy"
      ? "拉黑策略"
      : active === "blocked"
        ? "黑名单"
        : "访问记录";

  const meta =
    active === "visits"
      ? `显示 ${rows.length} 条（最多 ${ADMIN_LIMIT}） · 默认近一个月 · <a class="out" href="/admin/visits?logout=1">退出</a>`
      : active === "policy"
        ? `当前 ${escapeHtml(p.window_seconds)} 秒 / ${escapeHtml(p.max_requests)} 次 · 自动拉黑 ${p.auto_enabled ? "开" : "关"} · <a class="out" href="/admin/visits?logout=1">退出</a>`
        : `共 ${(blockedRows || []).length} 条 · <a class="out" href="/admin/visits?logout=1">退出</a>`;

  let panel = "";
  if (active === "policy") {
    panel = `
  <p class="hint">非静态资源路径计入；同 IP 在窗口内超过阈值则立即 403 并写入 D1。静态 js/css/图等不计。</p>
  <form class="panel" method="post" action="/admin/visits">
    <input type="hidden" name="action" value="update_policy">
    <input type="hidden" name="tab" value="policy">
    <label>窗口（秒）
      <input name="window_seconds" type="number" min="1" max="3600" value="${escapeHtml(p.window_seconds)}">
    </label>
    <label>阈值（次）
      <input name="max_requests" type="number" min="1" max="10000" value="${escapeHtml(p.max_requests)}">
    </label>
    <label class="check">
      <input name="auto_enabled" type="checkbox" value="1"${p.auto_enabled ? " checked" : ""}>
      开启自动拉黑
    </label>
    <div class="actions">
      <button type="submit">保存策略</button>
    </div>
  </form>`;
  } else if (active === "blocked") {
    panel = `
  <form class="panel" method="post" action="/admin/visits">
    <input type="hidden" name="action" value="block_ip">
    <input type="hidden" name="tab" value="blocked">
    <label>IP
      <input name="ip" type="text" required placeholder="如 1.2.3.4" autocomplete="off">
    </label>
    <label>原因
      <input name="reason" type="text" placeholder="手动拉黑" maxlength="200">
    </label>
    <div class="actions">
      <button type="submit">手动拉黑</button>
    </div>
  </form>
  <table>
    <thead>
      <tr>
        <th>IP</th><th>来源</th><th>原因</th><th>次数</th><th>地区</th><th>更新（北京）</th><th>状态</th><th>操作</th>
      </tr>
    </thead>
    <tbody>
      ${blockedTr || "<tr><td colspan=\"8\">暂无黑名单（请先执行 d1-block.sql）</td></tr>"}
    </tbody>
  </table>`;
  } else {
    panel = `
  <form class="filters" method="get" action="/admin/visits">
    <input type="hidden" name="tab" value="visits">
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
      <a class="out" href="/admin/visits?tab=visits">近一个月</a>
    </div>
  </form>
  <form class="purge" method="post" action="/admin/visits">
    <input type="hidden" name="action" value="purge_noise">
    <input type="hidden" name="tab" value="visits">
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
  </table>`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · 管理</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 1.5rem; color: #1a1a1a; }
    h1 { font-size: 1.25rem; margin: 0 0 0.75rem; }
    table { border-collapse: collapse; width: 100%; font-size: 0.875rem; }
    th, td { border: 1px solid #ccc; padding: 0.4rem 0.55rem; text-align: left; vertical-align: top; word-break: break-all; }
    th { background: #1e3a5f; color: #fff; }
    tr:nth-child(even) { background: #f6f8fa; }
    tr.off { opacity: 0.55; }
    .meta { color: #555; margin-bottom: 1rem; }
    a.out { color: #555; font-size: 0.875rem; }
    button { padding: 0.45rem 0.8rem; cursor: pointer; }
    .tabs { display: flex; gap: 0.35rem; flex-wrap: wrap; margin: 0 0 1rem; border-bottom: 1px solid #dbe2ea; padding-bottom: 0.55rem; }
    .tabs a { display: inline-block; padding: 0.45rem 0.85rem; border-radius: 6px 6px 0 0; text-decoration: none; color: #334; background: #eef2f6; border: 1px solid transparent; }
    .tabs a.on { background: #1e3a5f; color: #fff; border-color: #1e3a5f; }
    .filters, .panel { display: flex; flex-wrap: wrap; gap: 0.55rem 0.75rem; align-items: end; margin: 0 0 1rem; padding: 0.85rem; background: #f6f8fa; border: 1px solid #dbe2ea; border-radius: 8px; }
    .filters label, .panel label { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.8rem; color: #445; }
    .filters input, .panel input[type="search"], .panel input[type="number"], .panel input[type="text"] { min-width: 8rem; padding: 0.35rem 0.5rem; font-size: 0.875rem; }
    .filters input[type="datetime-local"] { min-width: 12.5rem; }
    .filters .actions, .panel .actions { display: flex; gap: 0.5rem; align-items: center; }
    .panel .check { flex-direction: row; align-items: center; gap: 0.4rem; margin-bottom: 0.15rem; }
    .hint { color: #555; font-size: 0.8rem; margin: 0 0 1rem; }
    .purge { margin-bottom: 1rem; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <nav class="tabs" aria-label="管理页签">
    <a href="${adminTabHref("visits")}" class="${active === "visits" ? "on" : ""}">访问记录</a>
    <a href="${adminTabHref("policy")}" class="${active === "policy" ? "on" : ""}">拉黑策略</a>
    <a href="${adminTabHref("blocked")}" class="${active === "blocked" ? "on" : ""}">黑名单</a>
  </nav>
  <p class="meta">${meta}</p>
  ${panel}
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

    if (!env.DB && action) {
      return new Response("D1 binding DB missing", { status: 500 });
    }

    let redirectTab = "visits";
    try {
      if (action === "purge_noise") {
        await purgeNoise(env).catch(() => {});
        redirectTab = "visits";
      } else if (action === "update_policy") {
        await updateBlockPolicy(env, form);
        redirectTab = "policy";
      } else if (action === "block_ip") {
        await manualBlockIp(env, form);
        redirectTab = "blocked";
      } else if (action === "unblock_ip") {
        const ip = String(form.get("ip") || "").trim();
        if (ip) await setBlockedEnabled(env, ip, false);
        redirectTab = "blocked";
      } else if (action === "reblock_ip") {
        const ip = String(form.get("ip") || "").trim();
        if (ip) await setBlockedEnabled(env, ip, true);
        redirectTab = "blocked";
      }
      const formTab = normalizeAdminTab(form.get("tab"));
      if (form.get("tab")) redirectTab = formTab;
    } catch (err) {
      return new Response(String(err?.message || err), { status: 400 });
    }

    const headers = { Location: adminTabHref(redirectTab) };
    if (!action) headers["Set-Cookie"] = cookieHeader(key);
    return new Response(null, { status: 302, headers });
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
  const tab = normalizeAdminTab(url.searchParams.get("tab"));

  try {
    const { sql, binds } = buildVisitQuery(filters);
    const [visitResult, policy, blockedRows] = await Promise.all([
      env.DB.prepare(sql).bind(...binds).all(),
      refreshPolicyCache(env, true),
      listBlockedIps(env)
    ]);

    const blockedSet = new Set(
      (blockedRows || [])
        .filter((r) => Number(r.enabled) === 1)
        .map((r) => r.ip)
        .filter(Boolean)
    );
    const rows = (visitResult.results || []).filter(
      (r) => !blockedSet.has(r.ip)
    );
    if (wantJson) {
      return Response.json({
        ok: true,
        tab,
        filters,
        policy,
        blocked: blockedRows,
        rows
      });
    }

    const headers = { "Content-Type": "text/html; charset=utf-8" };
    const qKey = url.searchParams.get("key");
    if (qKey && keysMatch(qKey, env.VISITS_ADMIN_KEY)) {
      headers["Set-Cookie"] = cookieHeader(qKey);
    }

    return new Response(
      renderHtml(rows, filters, policy, blockedRows, tab),
      { headers }
    );
  } catch (err) {
    return new Response(String(err?.message || err), { status: 500 });
  }
}

export default {
  async fetch(request, env, ctx) {
    const ip = request.headers.get("CF-Connecting-IP") || "";
    const url = new URL(request.url);
    const path = url.pathname;

    await ensureBlockCaches(env);

    const isAdminPath =
      path === "/admin/visits" || path === "/admin/visits/";

    // 管理页放行，避免误拉黑后无法自救
    if (!isAdminPath && blockedCache.set.has(ip)) {
      return new Response("Forbidden", { status: 403 });
    }

    const { blockedNow, persist } = noteRateHit(
      env,
      ip,
      request.cf || {},
      path,
      request
    );
    if (persist) ctx.waitUntil(persist);
    if (!isAdminPath && blockedNow) {
      return new Response("Forbidden", { status: 403 });
    }

    if (isAdminPath) {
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
