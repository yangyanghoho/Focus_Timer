// 本地存储 + 日期工具 + 统计聚合
const KEY = "fanqie.v1";
const DEFAULT_TAGS = [
  { id: "work", name: "工作", color: "#f97316" },
  { id: "study", name: "学习", color: "#6366f1" },
  { id: "read", name: "阅读", color: "#10b981" },
  { id: "code", name: "编程", color: "#0ea5e9" },
  { id: "write", name: "写作", color: "#ec4899" },
  { id: "other", name: "其他", color: "#94a3b8" },
];
const DEFAULTS = {
  theme: "system", focus: 25, short: 5, long: 15, interval: 4,
  autoBreak: true, autoFocus: false, goal: 8,
  sound: true, vibrate: true, notify: false, wake: true, weekStart: 1,
  iosTimer: false, iosName: "番茄计时", iosScope: "focus",
};

function loadDB() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && Array.isArray(d.sessions)) {
      const settings = { ...DEFAULTS, ...(d.settings || {}) };
      if (!Array.isArray(settings.tags) || !settings.tags.length) settings.tags = DEFAULT_TAGS.map((t) => ({ ...t }));
      return { sessions: d.sessions, settings, timer: d.timer || null };
    }
  } catch {}
  return { sessions: [], settings: { ...DEFAULTS, tags: DEFAULT_TAGS.map((t) => ({ ...t })) }, timer: null };
}
const db = loadDB();
function saveDB() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { console.warn("保存失败", e); }
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- 日期 ---------- */
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const hhmm = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function weekStartOf(s) {
  const d = parseYmd(s);
  d.setDate(d.getDate() - ((d.getDay() - db.settings.weekStart + 7) % 7));
  return ymd(d);
}

const tagOf = (id) => db.settings.tags.find((t) => t.id === id) || { id, name: "未分类", color: "#94a3b8" };
const segsOf = (s) => (Array.isArray(s.segs) && s.segs.length ? s.segs : [[s.end - s.dur * 1000, s.end]]);

/** 把时间段按「小时」切开：cb(日期key, 星期几0-6, 小时, 分钟数)。跨午夜、跨小时都能正确分摊 */
function eachHour(segs, cb) {
  for (const [a, b] of segs) {
    let t = a;
    while (t < b) {
      const d = new Date(t);
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
      const e = Math.min(b, next);
      cb(ymd(d), d.getDay(), d.getHours(), (e - t) / 60000);
      t = e;
    }
  }
}

/** 每天的专注分钟数和完整番茄数：Map<日期, {min, n}> */
function dayStats(list = db.sessions) {
  const m = new Map();
  const get = (k) => { let x = m.get(k); if (!x) m.set(k, (x = { min: 0, n: 0 })); return x; };
  for (const s of list) {
    eachHour(segsOf(s), (k, _w, _h, min) => (get(k).min += min));
    if (s.full) get(ymd(new Date(s.end))).n++;
  }
  return m;
}

/** 星期 × 小时 的分钟矩阵（7×24），行顺序按「每周起始日」排列 */
function hourGrid(since = 0) {
  const g = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const s of db.sessions) {
    if (s.end < since) continue;
    eachHour(segsOf(s), (_k, wd, hr, min) => (g[(wd - db.settings.weekStart + 7) % 7][hr] += min));
  }
  return g;
}

function streaks(dm) {
  let cur = 0, d = today();
  if (!(dm.get(d)?.min >= 1)) d = addDays(d, -1);
  while (dm.get(d)?.min >= 1) { cur++; d = addDays(d, -1); }
  let best = 0, run = 0, prev = null;
  for (const k of [...dm.keys()].filter((k) => dm.get(k).min >= 1).sort()) {
    run = prev && addDays(prev, 1) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = k;
  }
  return { cur, best };
}

function addSession(s) {
  const rec = { id: uid(), ...s };
  db.sessions.push(rec);
  saveDB();
  return rec;
}
function removeSession(id) {
  const i = db.sessions.findIndex((s) => s.id === id);
  if (i < 0) return null;
  const [r] = db.sessions.splice(i, 1);
  saveDB();
  return r;
}

/* ---------- 导入导出 ---------- */
function exportJSON() {
  return JSON.stringify({ app: "fanqie", v: 1, at: new Date().toISOString(), sessions: db.sessions, settings: db.settings }, null, 2);
}
function importJSON(text) {
  const d = JSON.parse(text);
  if (!d || !Array.isArray(d.sessions)) throw new Error("文件格式不正确");
  const ids = new Set(db.sessions.map((s) => s.id));
  let n = 0;
  for (const s of d.sessions) {
    if (!s || !Number.isFinite(s.end) || !Number.isFinite(s.dur) || s.dur <= 0 || ids.has(s.id)) continue;
    db.sessions.push({ id: s.id || uid(), start: s.start ?? s.end - s.dur * 1000, end: s.end, dur: s.dur, tag: String(s.tag || "other"), task: String(s.task || "").slice(0, 60), segs: Array.isArray(s.segs) ? s.segs : undefined, full: !!s.full });
    n++;
  }
  if (Array.isArray(d.settings?.tags)) for (const t of d.settings.tags) if (t?.id && !db.settings.tags.some((x) => x.id === t.id)) db.settings.tags.push({ id: t.id, name: String(t.name).slice(0, 10), color: t.color || "#94a3b8" });
  saveDB();
  return n;
}
function exportCSV() {
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const rows = [["日期", "开始", "结束", "专注分钟", "标签", "任务", "完整番茄"]];
  for (const s of [...db.sessions].sort((a, b) => b.end - a.end))
    rows.push([ymd(new Date(s.end)), hhmm(s.start), hhmm(s.end), (s.dur / 60).toFixed(1), tagOf(s.tag).name, s.task, s.full ? "是" : "否"]);
  return "\ufeff" + rows.map((r) => r.map(q).join(",")).join("\r\n");
}
