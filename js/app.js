// 番茄钟 · 计时与界面
const APP_VERSION = "1.1.0";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const main = $("#main");
const S = db.settings;
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MODE_NAME = { focus: "专注", short: "短休息", long: "长休息" };
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const R = 130, C = 2 * Math.PI * R;
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const IC = {
  play: svg('<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>'),
  pause: svg('<rect x="6.5" y="5" width="4" height="14" rx="1.3" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1.3" fill="currentColor" stroke="none"/>'),
  reset: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4"/>'),
  skip: svg('<path d="M6 6l9 6-9 6zM18 6v12"/>'),
  zen: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
};
const PALETTE = ["#f97316", "#6366f1", "#10b981", "#0ea5e9", "#ec4899", "#eab308", "#8b5cf6", "#14b8a6", "#ef4444", "#94a3b8"];

const fmtClock = (sec) => {
  sec = Math.max(0, sec);
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  return hh ? `${hh}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`;
};
const fmtMin = (min) => (min < 60 ? `${Math.round(min)} 分钟` : `${(min / 60).toFixed(1).replace(/\.0$/, "")} 小时`);
const fmtShort = (min) => (min < 60 ? `${Math.round(min)}m` : `${(min / 60).toFixed(1).replace(/\.0$/, "")}h`);
const dayTitle = (k) => {
  const t = today();
  if (k === t) return "今天";
  if (k === addDays(t, -1)) return "昨天";
  const d = parseYmd(k);
  return `${k.slice(0, 4) === t.slice(0, 4) ? "" : d.getFullYear() + "年"}${d.getMonth() + 1}月${d.getDate()}日 周${WEEK[d.getDay()]}`;
};

/* ============ 主题 ============ */
const mq = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const t = S.theme === "system" ? (mq.matches ? "dark" : "light") : S.theme;
  document.documentElement.dataset.theme = t;
  $('meta[name="theme-color"]').content = t === "dark" ? "#0d0e15" : "#fbf6f4";
}
mq.addEventListener?.("change", () => S.theme === "system" && applyTheme());
$("#themeBtn").addEventListener("click", () => {
  S.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  saveDB(); applyTheme();
  if (view === "settings") renderSettings();
});
applyTheme();

/* ============ Toast ============ */
let toastTimer;
function toast(msg, action) {
  const el = $("#toast");
  el.innerHTML = `<span>${h(msg)}</span>${action ? `<button type="button">${h(action.label)}</button>` : ""}`;
  if (action) el.querySelector("button").onclick = () => { action.fn(); el.classList.remove("show"); };
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), action ? 5000 : 2600);
}

/* ============ 提醒：声音 / 振动 / 通知 / 常亮 ============ */
let ac = null;
function ensureAudio() {
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === "suspended") ac.resume();
  } catch {}
}
function chime() {
  if (!S.sound) return;
  ensureAudio();
  if (!ac) return;
  const t0 = ac.currentTime + 0.02;
  [659.25, 783.99, 1046.5].forEach((f, i) => {
    const o = ac.createOscillator(), g = ac.createGain(), t = t0 + i * 0.2;
    o.type = "sine"; o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    o.connect(g).connect(ac.destination);
    o.start(t); o.stop(t + 1.2);
  });
}
async function notify(title, body) {
  if (!S.notify || !document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification(title, { body, icon: "icons/icon-192.png", badge: "icons/icon-192.png", tag: "fanqie" });
    else new Notification(title, { body, icon: "icons/icon-192.png" });
  } catch {}
}
let wake = null;
async function acquireWake() {
  if (!S.wake || T.status !== "running" || wake || document.hidden || !("wakeLock" in navigator)) return;
  try { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => (wake = null)); } catch {}
}
function releaseWake() { wake?.release().catch(() => {}); wake = null; }

/* ============ iPhone 系统计时器（通过「快捷指令」） ============ */
// 网页在锁屏 / 后台会被系统冻结，无法准时响铃；交给系统计时器，锁屏也会响并显示倒计时
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function runShortcut(seconds) {
  const name = (S.iosName || "番茄计时").trim();
  location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${Math.max(1, Math.round(seconds))}`;
}
function sysTimerStart() {
  if (!S.iosTimer || !isIOS) return;
  if (S.iosScope !== "all" && T.mode !== "focus") return;
  T.sysTimer = true;
  runShortcut(T.remain / 1000);
}
/** 暂停 / 重置 / 跳过时，网页无法取消系统计时器，只能提醒 */
function sysTimerWarn() {
  if (!T.sysTimer) return;
  T.sysTimer = false;
  setTimeout(() => toast("系统计时器还在走，记得在「时钟」里取消"), 2700);
}

/* ============ 计时器状态（持久化，刷新或关掉再开都能恢复） ============ */
const durOf = (m) => S[m] * 60000;
let T = db.timer && MODE_NAME[db.timer.mode] ? db.timer : null;
function toIdle(mode) {
  T.mode = mode; T.status = "idle"; T.total = durOf(mode); T.remain = T.total; T.segs = []; T.endAt = 0; T.segStart = 0;
}
if (!T) { T = { cycle: 0, task: "", tag: S.tags[0]?.id || "other" }; toIdle("focus"); }
const saveT = () => { db.timer = T; saveDB(); };
const remaining = () => (T.status === "running" ? Math.max(0, T.endAt - Date.now()) : T.remain);
const focusedMs = (now = Date.now()) => T.segs.reduce((s, [a, b]) => s + b - a, 0) + (T.status === "running" ? now - T.segStart : 0);

function start() {
  ensureAudio();
  if (T.status === "running") return;
  const now = Date.now();
  if (T.status === "idle") { T.total = durOf(T.mode); T.remain = T.total; T.segs = []; }
  T.endAt = now + T.remain; T.segStart = now; T.status = "running";
  saveT(); onState();
  sysTimerStart();
}
function pause() {
  if (T.status !== "running") return;
  const now = Date.now();
  T.remain = Math.max(0, T.endAt - now);
  T.segs.push([T.segStart, now]);
  T.status = "paused";
  sysTimerWarn();
  saveT(); onState();
}
const toggle = () => (T.status === "running" ? pause() : start());

function recordFocus(full, endTs) {
  const dur = Math.round(T.segs.reduce((s, [a, b]) => s + b - a, 0) / 1000);
  if (dur < 60) return null; // 不足 1 分钟不记录
  return addSession({ start: T.segs[0]?.[0] ?? endTs - dur * 1000, end: endTs, dur, tag: T.tag, task: T.task.trim(), segs: T.segs.map((x) => [...x]), full });
}
const nextBreak = () => (T.cycle > 0 && T.cycle % S.interval === 0 ? "long" : "short");

/** 倒计时结束。at 为实际结束时刻（离开页面期间结束的也按真实时间记录） */
function complete(at = T.endAt) {
  if (T.status === "running") T.segs.push([T.segStart, at]);
  T.sysTimer = false; // 正常到点，系统计时器也同时结束了
  const was = T.mode;
  const late = Date.now() - at > 60000;
  if (was === "focus") { recordFocus(true, at); T.cycle++; toIdle(nextBreak()); }
  else { if (was === "long") T.cycle = 0; toIdle("focus"); }
  saveT();
  if (!late) {
    chime();
    if (S.vibrate) navigator.vibrate?.([220, 120, 220]);
  }
  const msg = was === "focus" ? (late ? "离开期间完成了一个番茄，已记录 🍅" : "完成一个番茄 🍅 休息一下吧") : "休息结束，开始专注吧 💪";
  notify(was === "focus" ? "🍅 专注完成" : "☕ 休息结束", was === "focus" ? `休息 ${S[T.mode]} 分钟吧` : "开始下一个番茄");
  toast(msg);
  const auto = was === "focus" ? S.autoBreak : S.autoFocus;
  if (auto && !late) start(); else onState();
  const rw = $("#ringWrap");
  if (rw) { rw.classList.remove("flash"); void rw.offsetWidth; rw.classList.add("flash"); }
  if (view === "stats") renderStats();
}

/** 专注：提前完成（满 1 分钟才记录）；休息：跳过 */
function skip() {
  if (T.status !== "idle") sysTimerWarn();
  if (T.mode === "focus") {
    const now = Date.now();
    if (T.status === "running") { T.segs.push([T.segStart, now]); T.status = "paused"; }
    const rec = recordFocus(false, now);
    if (rec) T.cycle++;
    toIdle(nextBreak());
    saveT(); onState();
    toast(rec ? `已记录 ${Math.round(rec.dur / 60)} 分钟专注` : "不足 1 分钟，未记录", rec ? { label: "撤销", fn: () => { removeSession(rec.id); T.cycle = Math.max(0, T.cycle - 1); saveT(); onState(); } } : null);
  } else {
    if (T.mode === "long") T.cycle = 0;
    toIdle("focus"); saveT(); onState();
  }
}
function reset() {
  if (T.status === "idle") return;
  if (T.mode === "focus" && focusedMs() >= 5 * 60000 && !confirm("放弃这次专注？已专注的时间不会记录。\n想保留的话请点「提前完成」。")) return;
  sysTimerWarn();
  toIdle(T.mode); saveT(); onState();
}
function setMode(m) {
  if (m === T.mode && T.status === "idle") return;
  if (T.mode === "focus" && T.status !== "idle" && focusedMs() >= 60000 && !confirm("当前专注还没结束，切换会放弃这次进度，确定吗？")) return onState();
  sysTimerWarn();
  toIdle(m); saveT(); onState();
}

/* ---------- 渲染循环 ---------- */
let raf = 0, doneTimer = 0, lastSec = -1;
function draw() {
  const rem = remaining();
  const p = T.total ? Math.min(1, rem / T.total) : 1;
  const sec = Math.ceil(rem / 1000);
  if (sec !== lastSec) {
    lastSec = sec;
    const txt = fmtClock(sec);
    document.title = T.status === "idle" ? "番茄钟" : `${txt} ${T.status === "paused" ? "已暂停" : MODE_NAME[T.mode]} · 番茄钟`;
    const el = $("#time");
    if (el) el.textContent = txt;
  }
  const arc = $("#arc");
  if (arc) {
    arc.style.strokeDashoffset = (C * (1 - p)).toFixed(2);
    $("#head").setAttribute("transform", `rotate(${(360 * p).toFixed(2)} 150 150)`);
  }
}
function loop() {
  cancelAnimationFrame(raf);
  clearTimeout(doneTimer);
  if (T.status !== "running") return draw();
  const rem = T.endAt - Date.now();
  if (rem <= 0) return complete();
  doneTimer = setTimeout(checkDone, rem + 30); // 页面在后台时 rAF 停止，靠它兜底
  const f = () => {
    if (T.status !== "running") return;
    if (T.endAt <= Date.now()) return complete();
    draw();
    raf = requestAnimationFrame(f);
  };
  f();
}
function checkDone() { if (T.status === "running" && T.endAt <= Date.now()) complete(); }
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  checkDone();
  loop();
  acquireWake();
});

function onState() {
  document.documentElement.dataset.mode = T.mode;
  const run = T.status === "running";
  if (run) acquireWake(); else releaseWake();
  const mb = $("#mainBtn");
  if (mb) {
    mb.innerHTML = run ? IC.pause : IC.play;
    mb.setAttribute("aria-label", run ? "暂停" : T.status === "paused" ? "继续" : "开始");
    $("#modeLbl").textContent = T.status === "idle" ? `准备${MODE_NAME[T.mode]}` : run ? `${MODE_NAME[T.mode]}中` : "已暂停";
    $("#subLbl").textContent = T.mode === "focus" ? T.task.trim() || tagOf(T.tag).name : T.mode === "long" ? "好好放松一下 ☕" : "起来走走，喝口水";
    $("#ringWrap").classList.remove("idle", "running", "paused");
    $("#ringWrap").classList.add(T.status);
    const sk = $("#skipBtn");
    sk.setAttribute("aria-label", T.mode === "focus" ? "提前完成" : "跳过休息");
    sk.title = T.mode === "focus" ? "提前完成并记录 (S)" : "跳过休息 (S)";
    $("#resetBtn").disabled = T.status === "idle";
    $$("[data-mode]", main).forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === T.mode));
    const done = T.cycle % S.interval;
    $("#dots").innerHTML = Array.from({ length: S.interval }, (_, i) => `<i class="${i < done ? "done" : ""}${i === done && T.mode === "focus" ? " cur" : ""}"></i>`).join("");
    drawToday();
  }
  lastSec = -1;
  loop();
}

/* ============ 路由 ============ */
let view = "timer";
const VIEWS = { timer: renderTimer, stats: renderStats, settings: renderSettings };
function go(v) { location.hash = v; }
function route() {
  const v = location.hash.slice(1);
  view = VIEWS[v] ? v : "timer";
  if (view !== "timer") toggleZen(false);
  $$(".tab[data-view]").forEach((t) => (t.dataset.view === view ? t.setAttribute("aria-current", "page") : t.removeAttribute("aria-current")));
  VIEWS[view]();
  window.scrollTo({ top: 0 });
}
$$(".tab[data-view]").forEach((t) => t.addEventListener("click", () => go(t.dataset.view)));
addEventListener("hashchange", route);

function toggleZen(on = !document.body.classList.contains("zen")) {
  if (on === document.body.classList.contains("zen")) return;
  document.body.classList.toggle("zen", on);
  try {
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  } catch {}
}
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && document.body.classList.contains("zen")) document.body.classList.remove("zen"); });

/* ============ 专注页 ============ */
function renderTimer() {
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const a = (i / 60) * 2 * Math.PI, r1 = i % 5 ? 143 : 139, r2 = 147;
    const p = (r) => `${(150 + r * Math.sin(a)).toFixed(1)}" `;
    return `<line x1="${p(r1)}y1="${(150 - r1 * Math.cos(a)).toFixed(1)}" x2="${p(r2)}y2="${(150 - r2 * Math.cos(a)).toFixed(1)}"${i % 5 ? "" : ' class="major"'}/>`;
  }).join("");
  const recent = [...new Set([...db.sessions].sort((a, b) => b.end - a.end).map((s) => s.task).filter(Boolean))].slice(0, 8);

  main.innerHTML = `
  <section class="view timer-view">
    <div class="timer-top">
      <div class="seg" role="group" aria-label="模式">${Object.entries(MODE_NAME).map(([k, v]) => `<button data-mode="${k}" aria-pressed="${T.mode === k}">${v}</button>`).join("")}</div>
      <button class="icon-btn" id="zenBtn" aria-label="沉浸模式" title="沉浸模式 (F)">${IC.zen}</button>
    </div>
    <div class="ring-wrap ${T.status}" id="ringWrap">
      <svg class="ring" viewBox="0 0 300 300" aria-hidden="true">
        <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="s1"/><stop offset="1" class="s2"/></linearGradient></defs>
        <g class="ticks">${ticks}</g>
        <circle class="track" cx="150" cy="150" r="${R}"/>
        <circle class="arc" id="arc" cx="150" cy="150" r="${R}" transform="rotate(-90 150 150)" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="0"/>
        <g id="head"><circle class="head" cx="150" cy="${150 - R}" r="9"/></g>
      </svg>
      <div class="ring-center">
        <div class="mode-lbl" id="modeLbl"></div>
        <div class="time num" id="time" role="timer">00:00</div>
        <div class="sub-lbl" id="subLbl"></div>
      </div>
    </div>
    <div class="dots" id="dots" aria-label="本轮已完成的番茄"></div>
    <div class="controls">
      <button class="ctl" id="resetBtn" aria-label="重置" title="重置 (R)">${IC.reset}</button>
      <button class="ctl main" id="mainBtn" aria-label="开始" title="开始 / 暂停 (空格)"></button>
      <button class="ctl" id="skipBtn" aria-label="跳过">${IC.skip}</button>
    </div>
    <div class="panel task-panel">
      <label class="task-in"><span class="sr-only">专注任务</span>
        <input id="task" maxlength="40" placeholder="这次专注要做什么？（可选）" value="${h(T.task)}" list="recentTasks" autocomplete="off" enterkeyhint="done" />
      </label>
      <datalist id="recentTasks">${recent.map((t) => `<option value="${h(t)}">`).join("")}</datalist>
      <div class="chips" role="group" aria-label="标签">${S.tags.map((t) => `<button class="chip" style="--c:${t.color}" data-tag="${h(t.id)}" aria-pressed="${T.tag === t.id}"><i></i>${h(t.name)}</button>`).join("")}</div>
    </div>
    <div class="panel today" id="todayCard"></div>
    <div class="kbd-hint">空格 开始/暂停 · R 重置 · S 提前完成/跳过 · F 沉浸模式</div>
    <button class="zen-exit" id="zenExit">退出沉浸模式</button>
  </section>`;

  $$("[data-mode]", main).forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  $("#mainBtn").onclick = toggle;
  $("#resetBtn").onclick = reset;
  $("#skipBtn").onclick = skip;
  $("#zenBtn").onclick = () => toggleZen(true);
  $("#zenExit").onclick = () => toggleZen(false);
  const ti = $("#task");
  ti.addEventListener("input", () => { T.task = ti.value; if (T.mode === "focus") $("#subLbl").textContent = T.task.trim() || tagOf(T.tag).name; });
  ti.addEventListener("change", saveT);
  ti.addEventListener("keydown", (e) => { if (e.key === "Enter") ti.blur(); });
  $$("[data-tag]", main).forEach((b) => (b.onclick = () => {
    T.tag = b.dataset.tag; saveT();
    $$("[data-tag]", main).forEach((x) => x.setAttribute("aria-pressed", x === b));
    if (T.mode === "focus" && !T.task.trim()) $("#subLbl").textContent = tagOf(T.tag).name;
  }));
  onState();
}

function drawToday() {
  const el = $("#todayCard");
  if (!el) return;
  const dm = dayStats();
  const t = dm.get(today()) || { min: 0, n: 0 };
  const pct = Math.min(100, (t.n / S.goal) * 100);
  el.innerHTML = `<div class="today-row">
      <div><div class="k">今日专注</div><div class="v num">${t.min < 60 ? Math.round(t.min) + "<small>分钟</small>" : (t.min / 60).toFixed(1) + "<small>小时</small>"}</div></div>
      <div><div class="k">番茄</div><div class="v num">${t.n}<small> / ${S.goal}</small></div></div>
      <div><div class="k">连续</div><div class="v num">${streaks(dm).cur}<small>天</small></div></div>
    </div>
    <div class="goal" aria-label="今日目标进度"><i style="width:${pct}%"></i></div>
    ${t.n >= S.goal ? '<div class="goal-ok">🎉 今日目标达成</div>' : ""}`;
}

/* ============ 统计页 ============ */
const st = { range: 30, histLimit: 15, tip: "" };

function renderStats() {
  const dm = dayStats();
  const t = today();
  const td = dm.get(t) || { min: 0, n: 0 };
  let wkMin = 0, wkN = 0;
  for (let d = weekStartOf(t); d <= t; d = addDays(d, 1)) { const x = dm.get(d); if (x) { wkMin += x.min; wkN += x.n; } }
  const totalMin = [...dm.values()].reduce((s, x) => s + x.min, 0);
  const totalN = db.sessions.filter((s) => s.full).length;
  const { cur, best } = streaks(dm);
  const activeDays = [...dm.values()].filter((x) => x.min >= 1).length;

  // —— 每日热力图（按周排列的日历）——
  const weeks = innerWidth < 560 ? 17 : 26;
  const first = parseYmd(weekStartOf(t));
  first.setDate(first.getDate() - (weeks - 1) * 7);
  const lv = (m) => (m < 1 ? 0 : m < 30 ? 1 : m < 90 ? 2 : m < 180 ? 3 : 4);
  let cells = "", months = "", lastMonth = -1;
  for (let w = 0; w < weeks; w++) {
    const ws = new Date(first); ws.setDate(first.getDate() + w * 7);
    if (ws.getMonth() !== lastMonth) {
      if (!(w === 0 && new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 14).getMonth() !== ws.getMonth()))
        months += `<span style="grid-column:${w + 1}">${ws.getMonth() + 1}月</span>`;
      lastMonth = ws.getMonth();
    }
    for (let d = 0; d < 7; d++) {
      const day = new Date(ws); day.setDate(ws.getDate() + d);
      const k = ymd(day);
      if (k > t) { cells += `<span class="cell future"></span>`; continue; }
      const x = dm.get(k) || { min: 0, n: 0 };
      cells += `<button class="cell${k === t ? " today" : ""}" data-l="${lv(x.min)}" data-day="${k}" title="${k}：${fmtMin(x.min)}，${x.n} 个番茄" aria-label="${k} ${fmtMin(x.min)}"></button>`;
    }
  }
  const wdLabels = Array.from({ length: 7 }, (_, i) => `<span>${i % 2 === 0 ? WEEK[(i + S.weekStart) % 7] : ""}</span>`).join("");

  // —— 每周热力图（星期 × 小时）——
  const since = st.range ? Date.now() - st.range * 864e5 : 0;
  const g = hourGrid(since);
  const gmax = Math.max(0, ...g.flat());
  const hl = (v) => (v <= 0 ? 0 : Math.max(1, Math.ceil((v / gmax) * 4)));
  let hgrid = `<span></span>${Array.from({ length: 24 }, (_, i) => `<span class="hh">${i % 6 === 0 ? i : ""}</span>`).join("")}`;
  g.forEach((row, r) => {
    hgrid += `<span class="hl">${WEEK[(r + S.weekStart) % 7]}</span>`;
    row.forEach((v, hr) => (hgrid += `<span class="cell" data-l="${hl(v)}" title="周${WEEK[(r + S.weekStart) % 7]} ${hr}:00–${hr + 1}:00：${fmtMin(v)}"></span>`));
  });
  let insight = "";
  if (gmax > 0) {
    const byHour = Array.from({ length: 24 }, (_, hr) => g.reduce((s, row) => s + row[hr], 0));
    const byDay = g.map((row) => row.reduce((s, v) => s + v, 0));
    const ph = byHour.indexOf(Math.max(...byHour));
    const pd = byDay.indexOf(Math.max(...byDay));
    const morning = byHour.slice(5, 12).reduce((a, b) => a + b, 0), night = byHour.slice(19, 24).reduce((a, b) => a + b, 0) + byHour.slice(0, 5).reduce((a, b) => a + b, 0);
    insight = `<div class="insight"><span>高峰时段 <b>${ph}:00–${ph + 1}:00</b></span><span>最专注的一天 <b>周${WEEK[(pd + S.weekStart) % 7]}</b></span><span>${morning >= night ? "🌅 你是早起型" : "🌙 你是夜猫子型"}</span></div>`;
  }

  // —— 最近 7 天 ——
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(t, i - 6)).map((k) => ({ k, ...(dm.get(k) || { min: 0, n: 0 }) }));
  const max7 = Math.max(1, ...last7.map((x) => x.min));

  // —— 标签分布 ——
  const tagMin = new Map();
  for (const s of db.sessions) if (s.end >= since) tagMin.set(s.tag, (tagMin.get(s.tag) || 0) + s.dur / 60);
  const tags = [...tagMin.entries()].sort((a, b) => b[1] - a[1]);
  const tagTotal = tags.reduce((s, [, v]) => s + v, 0);

  // —— 历史 ——
  const sorted = [...db.sessions].sort((a, b) => b.end - a.end);
  const shown = sorted.slice(0, st.histLimit);
  const byDay = new Map();
  for (const s of shown) { const k = ymd(new Date(s.end)); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(s); }
  const rangeSeg = (id) => `<div class="seg" role="group" aria-label="时间范围">${[[7, "7天"], [30, "30天"], [0, "全部"]].map(([v, l]) => `<button data-range="${v}" aria-pressed="${st.range === v}">${l}</button>`).join("")}</div>`;

  main.innerHTML = `
  <section class="view">
    <div class="grid">
      <div class="kpi"><div class="k">今日专注</div><div class="v num">${fmtMin(td.min)}</div><div class="d">🍅 ${td.n} 个 · 目标 ${S.goal}</div></div>
      <div class="kpi"><div class="k">本周专注</div><div class="v num">${fmtMin(wkMin)}</div><div class="d">🍅 ${wkN} 个</div></div>
      <div class="kpi"><div class="k">连续专注</div><div class="v num">${cur}<small>天</small></div><div class="d">最长 ${best} 天</div></div>
      <div class="kpi"><div class="k">累计专注</div><div class="v num">${fmtMin(totalMin)}</div><div class="d">🍅 ${totalN} 个 · ${activeDays} 天</div></div>
    </div>

    <div class="panel">
      <h2>每日热力图 <span class="sub">最近 ${weeks} 周</span></h2>
      <div class="cal">
        <div class="cal-months" style="grid-template-columns:repeat(${weeks},minmax(0,1fr))">${months}</div>
        <div class="cal-body"><div class="cal-wd">${wdLabels}</div><div class="cal-grid" style="grid-template-columns:repeat(${weeks},minmax(0,1fr))">${cells}</div></div>
      </div>
      <div class="heat-foot"><span id="dayTip">${st.tip || "点格子查看当天"}</span><span class="legend">少 ${[0, 1, 2, 3, 4].map((l) => `<span class="cell" data-l="${l}"></span>`).join("")} 多</span></div>
    </div>

    <div class="panel">
      <h2>每周热力图 <span class="muted" style="font-size:13px;font-weight:500">星期 × 时段</span>${rangeSeg()}</h2>
      ${gmax > 0 ? `<div class="hgrid">${hgrid}</div>${insight}` : `<div class="empty"><span class="emo">🕒</span>这段时间还没有专注记录</div>`}
    </div>

    <div class="cols">
      <div class="panel">
        <h2>最近 7 天 <span class="sub">共 ${fmtMin(last7.reduce((s, x) => s + x.min, 0))}</span></h2>
        <div class="wbars">${last7.map((x, i) => `<div class="wbar${x.k === t ? " now" : ""}${x.min < 1 ? " zero" : ""}" title="${x.k}：${fmtMin(x.min)}，${x.n} 个番茄"><span class="val num">${x.min >= 1 ? fmtShort(x.min) : ""}</span><i style="height:${(x.min / max7) * 78}%;--d:${i * 50}ms"></i><span class="lbl">${x.k === t ? "今天" : "周" + WEEK[parseYmd(x.k).getDay()]}</span></div>`).join("")}</div>
      </div>
      <div class="panel">
        <h2>标签分布 ${rangeSeg()}</h2>
        ${tags.length ? `<div class="tbars">${tags.map(([id, v]) => { const tg = tagOf(id); return `<div class="tbar" style="--c:${tg.color}"><div class="line"><b><i></i>${h(tg.name)}</b><span class="num">${fmtMin(v)} · ${((v / tagTotal) * 100).toFixed(0)}%</span></div><div class="p"><i style="width:${(v / tags[0][1]) * 100}%"></i></div></div>`; }).join("")}</div>` : `<div class="empty"><span class="emo">🏷️</span>暂无数据</div>`}
      </div>
    </div>

    <div class="panel">
      <h2>专注记录 <span class="sub">${sorted.length} 条</span><button class="btn sm ghost" id="addBtn">＋ 补记</button></h2>
      ${shown.length ? [...byDay.entries()].map(([k, list]) => `<div class="hist-day"><div class="dh"><span>${dayTitle(k)}</span><span class="num">${fmtMin((dm.get(k)?.min) || 0)}</span></div>${list.map((s) => { const tg = tagOf(s.tag); return `<div class="hist-row" style="--c:${tg.color}"><span class="bar"></span><div class="mid"><div class="t">${h(s.task || tg.name)}</div><div class="m">${hhmm(s.start)}–${hhmm(s.end)} · ${h(tg.name)}</div></div><span class="d num">${Math.round(s.dur / 60)} 分钟${s.full ? "" : '<span class="part">提前结束</span>'}</span><button class="del" data-del="${h(s.id)}" aria-label="删除这条记录">${IC.trash}</button></div>`; }).join("")}</div>`).join("")
        : `<div class="empty"><span class="emo">🍅</span>还没有专注记录，去完成第一个番茄吧</div>`}
      ${sorted.length > shown.length ? `<div class="more"><button class="btn sm ghost" id="moreBtn">显示更多</button></div>` : ""}
    </div>
  </section>`;

  $$("[data-day]", main).forEach((b) => (b.onclick = () => {
    const x = dm.get(b.dataset.day) || { min: 0, n: 0 };
    st.tip = `${dayTitle(b.dataset.day)}：专注 ${fmtMin(x.min)} · ${x.n} 个番茄`;
    $("#dayTip").textContent = st.tip;
  }));
  $$("[data-range]", main).forEach((b) => (b.onclick = () => { st.range = +b.dataset.range; renderStats(); }));
  $("#moreBtn")?.addEventListener("click", () => { st.histLimit += 30; renderStats(); });
  $("#addBtn").onclick = openAddSheet;
  $$("[data-del]", main).forEach((b) => (b.onclick = () => {
    const r = removeSession(b.dataset.del);
    renderStats();
    if (r) toast("已删除", { label: "撤销", fn: () => { db.sessions.push(r); saveDB(); renderStats(); } });
  }));
}

/* ============ 弹层：补记 ============ */
const sheet = $("#sheet"), sheetBg = $("#sheetBg");
function showSheet(html) { sheet.innerHTML = `<div class="grab"></div>${html}`; sheet.hidden = false; sheetBg.hidden = false; document.body.style.overflow = "hidden"; }
function closeSheet() { sheet.hidden = true; sheetBg.hidden = true; sheet.innerHTML = ""; document.body.style.overflow = ""; }
sheetBg.addEventListener("click", closeSheet);

function openAddSheet() {
  const now = new Date(Date.now() - S.focus * 60000);
  showSheet(`<div class="sheet-head"><h2 id="sheetTitle">补记一次专注</h2><button class="icon-btn" id="closeSheet" aria-label="关闭">${IC.close}</button></div>
    <form id="addForm" class="form-grid" autocomplete="off">
      <label class="field"><span>日期</span><input class="input" type="date" id="aDate" value="${today()}" max="${today()}" required /></label>
      <label class="field"><span>开始时间</span><input class="input" type="time" id="aTime" value="${pad(now.getHours())}:${pad(now.getMinutes())}" required /></label>
      <label class="field"><span>专注分钟</span><input class="input" type="number" id="aMin" min="1" max="600" value="${S.focus}" inputmode="numeric" required /></label>
      <label class="field"><span>标签</span><select class="input" id="aTag">${S.tags.map((t) => `<option value="${h(t.id)}" ${t.id === T.tag ? "selected" : ""}>${h(t.name)}</option>`).join("")}</select></label>
      <label class="field full"><span>任务（可选）</span><input class="input" id="aTask" maxlength="40" /></label>
      <div class="sheet-actions field full"><button type="button" class="btn ghost" id="cancelAdd">取消</button><button class="btn primary">保存</button></div>
    </form>`);
  $("#closeSheet").onclick = $("#cancelAdd").onclick = closeSheet;
  $("#addForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const min = Math.round(+$("#aMin").value);
    const [hh, mm] = $("#aTime").value.split(":").map(Number);
    const d = parseYmd($("#aDate").value);
    d.setHours(hh, mm, 0, 0);
    const startTs = d.getTime(), endTs = startTs + min * 60000;
    if (!(min >= 1 && min <= 600) || Number.isNaN(startTs)) return toast("请检查时间和分钟数");
    if (endTs > Date.now() + 60000) return toast("结束时间不能晚于现在");
    addSession({ start: startTs, end: endTs, dur: min * 60, tag: $("#aTag").value, task: $("#aTask").value.trim(), segs: [[startTs, endTs]], full: min >= S.focus });
    closeSheet();
    toast(`已补记 ${min} 分钟`);
    renderStats();
  });
}

/* ============ 设置页 ============ */
let installEvt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; if (view === "settings") renderSettings(); });
const LIMITS = { focus: [1, 180, "分钟"], short: [1, 60, "分钟"], long: [1, 90, "分钟"], interval: [2, 8, "个"], goal: [1, 24, "个"] };
const stepper = (k) => { const [lo, hi, u] = LIMITS[k]; return `<div class="stepper" data-k="${k}"><button type="button" data-d="-1" aria-label="减少" ${S[k] <= lo ? "disabled" : ""}>−</button><b>${S[k]}<small>${u}</small></b><button type="button" data-d="1" aria-label="增加" ${S[k] >= hi ? "disabled" : ""}>+</button></div>`; };
const sw = (k, label) => `<button class="switch" role="switch" data-sw="${k}" aria-checked="${!!S[k]}" aria-label="${label}"></button>`;
const row = (title, desc, ctrl) => `<div class="set-row"><div class="lbl"><b>${title}</b>${desc ? `<span>${desc}</span>` : ""}</div>${ctrl}</div>`;

function renderSettings() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const notifyOk = "Notification" in window;
  main.innerHTML = `
  <section class="view">
    <div class="panel"><h2>计时</h2>
      ${row("专注时长", "", stepper("focus"))}
      ${row("短休息", "", stepper("short"))}
      ${row("长休息", "", stepper("long"))}
      ${row("长休息间隔", "每完成几个番茄来一次长休息", stepper("interval"))}
      ${row("专注结束后自动开始休息", "", sw("autoBreak", "自动开始休息"))}
      ${row("休息结束后自动开始专注", "", sw("autoFocus", "自动开始专注"))}
      ${row("每日目标", "首页进度条和统计里会用到", stepper("goal"))}
    </div>
    <div class="panel"><h2>提醒</h2>
      ${row("提示音", "结束时播放三声轻柔的铃声", `<div class="btn-row"><button class="btn sm ghost" id="testSound">试听</button>${sw("sound", "提示音")}</div>`)}
      ${row("振动", "仅支持振动的安卓设备", sw("vibrate", "振动"))}
      ${row("系统通知", notifyOk ? "电脑上切到别的标签页时提醒。手机锁屏或切到后台时网页会被系统暂停，无法准时提醒（iPhone 请用下面的系统计时器）" : "当前浏览器不支持通知", notifyOk ? sw("notify", "系统通知") : "")}
      ${row("计时时屏幕常亮", "专注时防止手机自动锁屏", sw("wake", "屏幕常亮"))}
    </div>
    <div class="panel"><h2>📱 iPhone 锁屏提醒</h2>
      ${row("同步启动系统计时器", isIOS ? "点开始时通过「快捷指令」启动 iPhone 自带计时器：锁屏也会响铃，iOS 17+ 锁屏和灵动岛能看到倒计时" : "仅 iPhone / iPad 可用（当前设备不是 iOS）", sw("iosTimer", "同步启动系统计时器"))}
      ${S.iosTimer ? `
      ${row("快捷指令名称", "要和你在「快捷指令」App 里建的名字完全一致", `<input class="input" id="iosName" maxlength="30" value="${h(S.iosName)}" style="width:160px" />`)}
      ${row("哪些计时要同步", "选「专注和休息」时，自动开始休息也会跳一次快捷指令", `<div class="seg">${[["focus", "仅专注"], ["all", "专注和休息"]].map(([v, l]) => `<button data-scope="${v}" aria-pressed="${S.iosScope === v}">${l}</button>`).join("")}</div>`)}
      ${row("测试", "启动一个 10 秒的系统计时器", `<button class="btn sm ghost" id="testShortcut" ${isIOS ? "" : "disabled"}>运行测试</button>`)}
      <details class="help" style="margin-top:12px" open><summary style="cursor:pointer;font-weight:650">第一次使用：创建快捷指令（约 2 分钟）</summary>
        <ol>
          <li>打开 iPhone 自带的「快捷指令」App，点右上角 <b>＋</b> 新建</li>
          <li>点「添加操作」，搜索 <b>开始计时器</b>（英文系统是 Start Timer），添加</li>
          <li>点操作里的时长数字 → 选择变量 <b>快捷指令输入</b>；把单位从「分钟」改成 <b>秒</b></li>
          <li>点顶部名称，改成 <b>${h(S.iosName)}</b>，完成</li>
          <li>回到这里点「运行测试」，第一次会问是否允许打开快捷指令，选允许</li>
        </ol>
        <p class="muted" style="margin:6px 0 0">运行后会跳到「快捷指令」App，点屏幕左上角的「◀」返回番茄钟。<br>暂停、重置、提前完成时网页没法取消系统计时器，会提醒你去「时钟」里手动取消。</p>
      </details>` : ""}
    </div>
    <div class="panel"><h2>标签</h2>
      <div class="tag-list">${S.tags.map((t) => `<span style="--c:${t.color}"><i></i>${h(t.name)}<button data-deltag="${h(t.id)}" aria-label="删除标签 ${h(t.name)}" ${S.tags.length <= 1 ? "disabled" : ""}>×</button></span>`).join("")}</div>
      <form id="tagForm" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px">
        <input class="input" id="tagName" maxlength="8" placeholder="新标签名" style="flex:1;min-width:140px" required />
        <div class="colors" role="group" aria-label="颜色">${PALETTE.slice(0, 8).map((c, i) => `<button type="button" data-color="${c}" style="--c:${c}" aria-label="颜色 ${i + 1}" aria-pressed="${i === S.tags.length % 8}"></button>`).join("")}</div>
        <button class="btn sm primary">添加</button>
      </form>
    </div>
    <div class="panel"><h2>外观</h2>
      ${row("主题", "右上角按钮也能快速切换", `<div class="seg">${[["light", "浅色"], ["dark", "深色"], ["system", "跟随系统"]].map(([v, l]) => `<button data-th="${v}" aria-pressed="${S.theme === v}">${l}</button>`).join("")}</div>`)}
      ${row("每周从哪天开始", "影响本周统计和热力图", `<div class="seg">${[[1, "周一"], [0, "周日"]].map(([v, l]) => `<button data-ws="${v}" aria-pressed="${S.weekStart === v}">${l}</button>`).join("")}</div>`)}
    </div>
    <div class="panel"><h2>数据</h2>
      ${row("备份", `共 ${db.sessions.length} 条专注记录，只保存在这台设备的浏览器里`, `<div class="btn-row"><button class="btn sm ghost" id="expJson">导出备份</button><button class="btn sm ghost" id="expCsv">导出 CSV</button></div>`)}
      ${row("恢复", "导入备份，和现有记录合并（自动去重）", `<label class="btn sm ghost" for="impFile" tabindex="0">导入备份</label><input type="file" id="impFile" accept=".json,application/json" hidden />`)}
      ${row("清空所有记录", "不可恢复，建议先导出备份", `<button class="btn sm danger" id="clearAll">清空</button>`)}
    </div>
    <div class="panel"><h2>安装到桌面</h2><div class="help">${standalone ? "✓ 已经以应用模式运行，断网也能用。"
      : installEvt ? `安装后从桌面直接打开，离线也能用。<br><button class="btn primary sm" id="install" style="margin-top:8px">安装应用</button>`
      : "iPhone：Safari → 分享 →「添加到主屏幕」。<br>Android / 电脑：Chrome、Edge 地址栏右侧的安装图标，或菜单里的「安装应用」。"}</div></div>
    <div class="panel"><h2>关于</h2><div class="help">番茄钟 v${APP_VERSION} · 不需要登录，数据只在你的设备上。<br>快捷键：空格 开始/暂停，R 重置，S 提前完成/跳过，F 沉浸模式，Esc 退出。</div></div>
  </section>`;

  $$(".stepper", main).forEach((el) => $$("button", el).forEach((b) => (b.onclick = () => {
    const k = el.dataset.k, [lo, hi] = LIMITS[k];
    S[k] = Math.min(hi, Math.max(lo, S[k] + +b.dataset.d));
    if (T.status === "idle" && ["focus", "short", "long"].includes(k)) toIdle(T.mode);
    saveDB(); renderSettings();
  })));
  $$("[data-sw]", main).forEach((b) => (b.onclick = async () => {
    const k = b.dataset.sw;
    if (k === "notify" && !S.notify) {
      const p = await Notification.requestPermission().catch(() => "denied");
      if (p !== "granted") return toast("没有获得通知权限，请在浏览器设置里允许");
    }
    S[k] = !S[k];
    if (k === "wake") S.wake ? acquireWake() : releaseWake();
    saveDB(); renderSettings();
  }));
  $("#testSound").onclick = () => { const was = S.sound; S.sound = true; chime(); S.sound = was; };
  $("#testShortcut")?.addEventListener("click", () => runShortcut(10));
  $("#iosName")?.addEventListener("change", (e) => { S.iosName = e.target.value.trim() || "番茄计时"; saveDB(); renderSettings(); });
  $$("[data-scope]", main).forEach((b) => (b.onclick = () => { S.iosScope = b.dataset.scope; saveDB(); renderSettings(); }));
  let color = PALETTE[S.tags.length % 8];
  $$("[data-color]", main).forEach((b) => (b.onclick = () => { color = b.dataset.color; $$("[data-color]", main).forEach((x) => x.setAttribute("aria-pressed", x === b)); }));
  $("#tagForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("#tagName").value.trim();
    if (!name) return;
    if (S.tags.some((t) => t.name === name)) return toast("已经有这个标签了");
    S.tags.push({ id: "t_" + uid(), name, color });
    saveDB(); toast(`已添加标签「${name}」`); renderSettings();
  });
  $$("[data-deltag]", main).forEach((b) => (b.onclick = () => {
    const id = b.dataset.deltag;
    const used = db.sessions.filter((s) => s.tag === id).length;
    if (!confirm(used ? `有 ${used} 条记录使用这个标签，删除后它们会显示为「未分类」。确定删除？` : "确定删除这个标签？")) return;
    S.tags = S.tags.filter((t) => t.id !== id);
    if (T.tag === id) { T.tag = S.tags[0].id; saveT(); }
    saveDB(); renderSettings();
  }));
  $$("[data-th]", main).forEach((b) => (b.onclick = () => { S.theme = b.dataset.th; saveDB(); applyTheme(); renderSettings(); }));
  $$("[data-ws]", main).forEach((b) => (b.onclick = () => { S.weekStart = +b.dataset.ws; saveDB(); renderSettings(); }));
  const download = (text, name, type) => {
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $("#expJson").onclick = () => { download(exportJSON(), `番茄钟备份-${today()}.json`, "application/json"); toast("已导出备份"); };
  $("#expCsv").onclick = () => { download(exportCSV(), `番茄钟记录-${today()}.csv`, "text/csv;charset=utf-8"); toast("已导出 CSV"); };
  $('label[for="impFile"]').addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), $("#impFile").click()));
  $("#impFile").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    try { if (f.size > 10 * 1024 * 1024) throw new Error("文件太大"); const n = importJSON(await f.text()); toast(`已导入 ${n} 条新记录`); renderSettings(); }
    catch (err) { toast("导入失败：" + err.message); }
  });
  $("#clearAll").onclick = () => {
    if (!db.sessions.length) return toast("还没有记录");
    if (!confirm(`确定清空全部 ${db.sessions.length} 条专注记录吗？此操作无法撤销。`)) return;
    db.sessions = []; T.cycle = 0; saveT(); toast("已清空"); renderSettings();
  };
  $("#install")?.addEventListener("click", async () => { installEvt.prompt(); await installEvt.userChoice; installEvt = null; renderSettings(); });
}

/* ============ 键盘快捷键 ============ */
addEventListener("keydown", (e) => {
  if (!sheet.hidden) { if (e.key === "Escape") closeSheet(); return; }
  if (e.target instanceof HTMLElement && e.target.matches("input, textarea, select")) { if (e.key === "Escape") e.target.blur(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (view !== "timer") return;
  if (e.code === "Space") { e.preventDefault(); toggle(); }
  else if (e.key === "r" || e.key === "R") reset();
  else if (e.key === "s" || e.key === "S") skip();
  else if (e.key === "f" || e.key === "F") toggleZen();
  else if (e.key === "Escape") toggleZen(false);
});

/* ============ 启动 ============ */
route();
checkDone(); // 关闭期间倒计时已结束的，按真实结束时间补记
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").then((reg) => {
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        nw?.addEventListener("statechange", () => { if (nw.state === "installed" && navigator.serviceWorker.controller) toast("新版本已就绪，重新打开即可更新"); });
      });
    }).catch(() => {});
  });
}
