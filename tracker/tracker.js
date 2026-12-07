// Fitness and diet tracker. Data live in Supabase (schema.sql); row-level security keeps every row private to its owner.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const $ = (id) => document.getElementById(id);
const show = (el, on) => { el.hidden = !on; };
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };
const todayIso = () => iso(new Date());
const num = (v) => (v === "" || v == null ? null : Number(v));
const fmt = (v, dp = 0) => (v == null || Number.isNaN(Number(v)) ? "–"
  : Number(v).toLocaleString("en-GB", { minimumFractionDigits: dp, maximumFractionDigits: dp }));
const longDate = (s) => parseDay(s).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const shortDate = (s) => parseDay(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// Build DOM nodes without innerHTML, so typed text (meal names, notes) is never interpreted as markup.
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : String(k));
  return n;
}
const SVG = "http://www.w3.org/2000/svg";
function sv(tag, attrs = {}, text) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = $("toast"); t.textContent = msg; t.className = "toast show" + (isError ? " error" : "");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = "toast"; }, isError ? 6000 : 2200);
}

// ---------------------------------------------------------------- connection and sign-in
if (!SUPABASE_URL || !SUPABASE_KEY) { show($("setup"), true); throw new Error("tracker/config.js is not filled in"); }
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: "pkce" } });
let user = null, day = todayIso(), settings = {}, dayData = {}, recentMeals = new Map();

async function q(request) {
  const { data, error } = await request;
  if (error) { toast(error.message, true); throw error; }
  return data;
}

// One of: login, lock, app. The account line (email, sign out) shows on the lock screen and in the app.
function view(name) {
  for (const v of ["login", "lock", "app"]) show($(v), v === name);
  show($("who"), name !== "login");
}

// Signed in is not enough: the account must also be on the allowlist (schema.sql), which the database enforces too.
async function setUser(u) {
  const changed = (u && u.id) !== (user && user.id);
  user = u;
  if (!u) { view("login"); return; }
  if (!changed) return;
  const allowed = await q(sb.from("allowed_users").select("user_id").maybeSingle());
  if (!allowed) {
    const who = u.email || "This account"; await sb.auth.signOut();
    $("login-msg").textContent = `${who} is not allowed to use this tracker.`; return;
  }
  $("who-email").textContent = u.email || "";
  await loadSettings();
  if (settings.pin_hash && !unlockedRecently()) { view("lock"); $("lock-pin").focus(); } else { view("app"); refreshAll(); }
}

$("google").addEventListener("click", async () => {
  $("login-msg").textContent = "";
  const { error } = await sb.auth.signInWithOAuth({ provider: "google",
    options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: "select_account" } } });
  if (error) $("login-msg").textContent = error.message;
});
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault(); $("login-msg").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("login-email").value.trim(), password: $("login-password").value });
  if (error) $("login-msg").textContent = error.message; else $("login-password").value = "";
});
$("signout").addEventListener("click", () => { try { sessionStorage.removeItem(UNLOCK_KEY); } catch (e) {} sb.auth.signOut(); });

// ---------------------------------------------------------------- screen-lock PIN
// A convenience lock for a device that is already signed in: the data are protected by sign-in and row-level
// security, not by the PIN. The PIN is stored as SHA-256(user id : PIN) in your settings row, so one PIN works on every
// device. It is asked for when the page is opened and after 10 minutes in the background; 5 wrong PINs sign you out.
const UNLOCK_KEY = "tracker-unlocked-at", LOCK_AFTER_MS = 10 * 60 * 1000;
let wrongPins = 0, hiddenAt = 0;
async function pinHash(pin) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${user.id}:${pin}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function unlockedRecently() { try { return Date.now() - Number(sessionStorage.getItem(UNLOCK_KEY) || 0) < LOCK_AFTER_MS; } catch (e) { return false; } }
function markUnlocked() { try { sessionStorage.setItem(UNLOCK_KEY, String(Date.now())); } catch (e) {} }
function showPinState() { $("pin-state").textContent = settings.pin_hash ? "A PIN is set: the tracker locks when opened and after 10 minutes away." : "No PIN set."; }

$("lock-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ((await pinHash($("lock-pin").value)) === settings.pin_hash) {
    wrongPins = 0; $("lock-pin").value = ""; $("lock-msg").textContent = ""; markUnlocked(); view("app"); refreshAll();
  } else {
    wrongPins += 1; $("lock-pin").value = "";
    if (wrongPins >= 5) { $("lock-msg").textContent = ""; sb.auth.signOut(); $("login-msg").textContent = "Signed out after 5 wrong PINs."; }
    else $("lock-msg").textContent = `Wrong PIN (${5 - wrongPins} tries left).`;
  }
});
for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, () => { if (!$("app").hidden) markUnlocked(); }, { passive: true });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (user && settings.pin_hash && !$("app").hidden && hiddenAt && Date.now() - hiddenAt >= LOCK_AFTER_MS) {
    try { sessionStorage.removeItem(UNLOCK_KEY); } catch (e) {} view("lock"); $("lock-pin").focus();
  }
});

$("pin-form").addEventListener("submit", (e) => { e.preventDefault(); busy(e.target, async () => {
  const pin = $("pin-new").value;
  if (!/^\d{4,8}$/.test(pin)) { toast("The PIN must be 4 to 8 digits", true); return; }
  await q(sb.from("settings").upsert({ user_id: user.id, pin_hash: await pinHash(pin), updated_at: new Date().toISOString() }, { onConflict: "user_id" }));
  $("pin-new").value = ""; await loadSettings(); markUnlocked(); toast("PIN set");
}); });
$("pin-remove").addEventListener("click", async () => {
  if (!settings.pin_hash || !confirm("Remove the screen-lock PIN?")) return;
  await q(sb.from("settings").upsert({ user_id: user.id, pin_hash: null, updated_at: new Date().toISOString() }, { onConflict: "user_id" }));
  await loadSettings(); toast("PIN removed");
});

// ---------------------------------------------------------------- loading
async function refreshAll() { await loadSettings(); await Promise.all([loadDay(), loadTrends(), loadRecentMeals()]); }
async function refreshDay() { await Promise.all([loadDay(), loadTrends()]); }

async function loadSettings() {
  settings = (await q(sb.from("settings").select("*").maybeSingle())) || {};
  const map = { "s-kcal": "kcal_target", "s-protein": "protein_target",
    "s-goal": "goal_kg", "s-water": "water_target_ml", "s-steps": "steps_target", "s-sleep": "sleep_target_h" };
  for (const [id, key] of Object.entries(map)) $(id).value = settings[key] ?? "";
  showPinState();
}

async function loadDay() {
  $("day").value = day; $("day-label").textContent = longDate(day) + (day === todayIso() ? " (today)" : "");
  const [weight, meals, workouts, habits] = await Promise.all([
    q(sb.from("weights").select("*").eq("day", day).maybeSingle()),
    q(sb.from("meals").select("*").eq("day", day).order("created_at")),
    q(sb.from("workouts").select("*").eq("day", day).order("created_at")),
    q(sb.from("habits").select("*").eq("day", day).maybeSingle()),
  ]);
  dayData = { weight, meals: meals || [], workouts: workouts || [], habits };
  renderDay();
}

async function loadRecentMeals() {
  const rows = await q(sb.from("meals").select("name,kcal,protein_g").order("created_at", { ascending: false }).limit(300));
  recentMeals = new Map();
  for (const r of rows || []) if (!recentMeals.has(r.name)) recentMeals.set(r.name, r);
  $("recent-meals").replaceChildren(...[...recentMeals.keys()].map((n) => el("option", { value: n })));
}

let trend = {};
async function loadTrends() {
  const from90 = addDays(day, -89), from14 = addDays(day, -13);
  const [weights, latest, meals, workouts, habits] = await Promise.all([
    q(sb.from("weights").select("day,kg").gte("day", from90).lte("day", day).order("day")),
    q(sb.from("weights").select("day,kg").lte("day", day).order("day", { ascending: false }).limit(1)),
    q(sb.from("meals").select("day,kcal,protein_g").gte("day", from14).lte("day", day)),
    q(sb.from("workouts").select("day,minutes").gte("day", from14).lte("day", day)),
    q(sb.from("habits").select("day,water_ml,steps,sleep_h").gte("day", from14).lte("day", day)),
  ]);
  trend = { weights: weights || [], latest: (latest || [])[0], meals: meals || [], workouts: workouts || [], habits: habits || [] };
  renderTrends();
  renderTiles();
}

// ---------------------------------------------------------------- rendering
function tile(label, value, unit, target, dp = 0) {
  const pct = target ? Math.min(100, (100 * (value || 0)) / target) : null;
  return el("div", { class: "tile" },
    el("div", { class: "label" }, label),
    el("div", { class: "value" }, fmt(value, dp), " ", el("small", {}, target ? `/ ${fmt(target, dp)} ${unit}` : unit)),
    pct == null ? null : el("div", { class: "bar" + ((value || 0) > target ? " over" : "") }, el("i", { style: `width:${pct}%` })));
}

function renderTiles() {
  const m = dayData.meals || [], h = dayData.habits || {};
  const sum = (k) => m.reduce((a, r) => a + Number(r[k] || 0), 0);
  const w = dayData.weight ? dayData.weight.kg : (trend.latest ? trend.latest.kg : null);
  const wLabel = dayData.weight ? "Weight" : (trend.latest ? `Weight (${shortDate(trend.latest.day)})` : "Weight");
  const mins = (dayData.workouts || []).reduce((a, r) => a + Number(r.minutes || 0), 0);
  $("tiles").replaceChildren(
    tile("Calories", sum("kcal"), "kcal", settings.kcal_target),
    tile("Protein", sum("protein_g"), "g", settings.protein_target),
    tile(wLabel, w, "kg", null, 1),
    tile("Exercise", mins, "min", null),
    tile("Water", h.water_ml, "ml", settings.water_target_ml),
    tile("Steps", h.steps, "", settings.steps_target),
    tile("Sleep", h.sleep_h, "h", settings.sleep_target_h, 1));
}

function delButton(table, id, what) {
  return el("button", { class: "btn ghost small", type: "button", "aria-label": `Delete ${what}`, onclick: async () => {
    if (!confirm(`Delete ${what}?`)) return;
    await q(sb.from(table).delete().eq("id", id)); toast("Deleted"); refreshDay();
  } }, "×");
}

function renderDay() {
  const { weight, meals, workouts, habits } = dayData;
  // weight
  $("w-kg").value = weight ? weight.kg : ""; $("w-note").value = weight && weight.note ? weight.note : "";
  show($("w-del"), !!weight);
  // meals, grouped in the order of the day
  const groups = ["breakfast", "lunch", "dinner", "snack"].map((type) => {
    const rows = meals.filter((r) => r.meal === type);
    if (!rows.length) return null;
    const kcal = rows.reduce((a, r) => a + r.kcal, 0);
    return el("div", { class: "meal-group" }, el("h3", {}, `${type[0].toUpperCase() + type.slice(1)} · ${fmt(kcal)} kcal`),
      el("ul", { class: "list" }, rows.map((r) => el("li", {},
        el("span", { class: "grow" }, r.name),
        el("span", { class: "nums" }, `${fmt(r.kcal)} kcal · ${fmt(r.protein_g)} g protein`),
        delButton("meals", r.id, r.name)))));
  }).filter(Boolean);
  $("meals-list").replaceChildren(...(groups.length ? groups : [el("p", { class: "empty" }, "No meals logged for this day.")]));
  // workouts
  $("workouts-list").replaceChildren(...(workouts.length ? workouts.map((r) => el("li", {},
    el("span", { class: "grow" }, r.kind, r.details ? el("span", { class: "details" }, r.details) : null),
    el("span", { class: "nums" }, [r.minutes != null ? `${fmt(r.minutes)} min` : null, r.distance_km != null ? `${fmt(r.distance_km, 2)} km` : null].filter(Boolean).join(" · ")),
    delButton("workouts", r.id, r.kind))) : [el("li", { class: "empty" }, "No workouts logged for this day.")]));
  // habits
  $("h-water").value = habits && habits.water_ml != null ? habits.water_ml : "";
  $("h-steps").value = habits && habits.steps != null ? habits.steps : "";
  $("h-sleep").value = habits && habits.sleep_h != null ? habits.sleep_h : "";
  renderTiles();
}

function renderWeightChart() {
  const svg = $("weight-chart"); svg.replaceChildren();
  const W = 600, H = 200, L = 40, R = 10, T = 10, B = 24;
  const pts = trend.weights.map((r) => ({ t: parseDay(r.day).getTime(), kg: Number(r.kg), day: r.day }));
  const goal = settings.goal_kg != null ? Number(settings.goal_kg) : null;
  const t1 = parseDay(day).getTime(), t0 = parseDay(addDays(day, -89)).getTime();
  if (!pts.length) {
    svg.append(sv("text", { x: W / 2, y: H / 2, "text-anchor": "middle" }, "No weigh-ins in the last 90 days"));
    $("weight-now").textContent = trend.latest ? `Latest: ${fmt(trend.latest.kg, 1)} kg on ${shortDate(trend.latest.day)}` : "";
    return;
  }
  let lo = Math.min(...pts.map((p) => p.kg)), hi = Math.max(...pts.map((p) => p.kg));
  if (goal != null) { lo = Math.min(lo, goal); hi = Math.max(hi, goal); }
  const padKg = Math.max(0.5, (hi - lo) * 0.1); lo -= padKg; hi += padKg;
  const x = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R), y = (kg) => T + ((hi - kg) / (hi - lo)) * (H - T - B);
  for (const kg of [lo + padKg, (lo + hi) / 2, hi - padKg]) {
    svg.append(sv("line", { class: "grid-line", x1: L, x2: W - R, y1: y(kg), y2: y(kg) }),
      sv("text", { x: L - 6, y: y(kg) + 4, "text-anchor": "end" }, fmt(kg, 1)));
  }
  svg.append(sv("text", { x: L, y: H - 6 }, shortDate(addDays(day, -89))), sv("text", { x: W - R, y: H - 6, "text-anchor": "end" }, shortDate(day)));
  if (goal != null) svg.append(sv("line", { class: "goal", x1: L, x2: W - R, y1: y(goal), y2: y(goal) }));
  // 7-day moving average: mean of weigh-ins in the 7 days ending at each weigh-in
  const avg = pts.map((p) => { const w = pts.filter((q2) => q2.t > p.t - 7 * 864e5 && q2.t <= p.t); return { t: p.t, kg: w.reduce((a, q2) => a + q2.kg, 0) / w.length }; });
  if (avg.length > 1) svg.append(sv("polyline", { class: "avg", points: avg.map((p) => `${x(p.t).toFixed(1)},${y(p.kg).toFixed(1)}`).join(" ") }));
  for (const p of pts) { const c = sv("circle", { class: "dot", cx: x(p.t), cy: y(p.kg), r: 3 }); c.append(sv("title", {}, `${shortDate(p.day)}: ${fmt(p.kg, 1)} kg`)); svg.append(c); }
  const last = avg[avg.length - 1], first = avg.find((p) => p.t >= last.t - 28 * 864e5) || avg[0];
  const change = last.kg - first.kg, weeks = (last.t - first.t) / (7 * 864e5);
  $("weight-now").textContent = `7-day average ${fmt(last.kg, 1)} kg` + (weeks >= 1 ? `, ${change >= 0 ? "+" : ""}${fmt(change / weeks, 2)} kg a week over the last ${Math.round(weeks)} weeks` : "")
    + (goal != null ? `; goal ${fmt(goal, 1)} kg` : "");
}

function renderTrends() {
  renderWeightChart();
  const days = Array.from({ length: 14 }, (_, i) => addDays(day, i - 13));
  const by = (rows, key) => { const m = new Map(); for (const r of rows) m.set(r.day, (m.get(r.day) || 0) + Number(r[key] || 0)); return m; };
  const kcal = by(trend.meals, "kcal"), protein = by(trend.meals, "protein_g"), mins = by(trend.workouts, "minutes");
  const nWo = new Map(); for (const r of trend.workouts) nWo.set(r.day, (nWo.get(r.day) || 0) + 1);
  const hab = new Map(trend.habits.map((r) => [r.day, r])), wt = new Map(trend.weights.map((r) => [r.day, r.kg]));
  // calories chart
  const svg = $("kcal-chart"); svg.replaceChildren();
  const vb = svg.viewBox.baseVal, W = vb.width, H = vb.height, L = 44, R = 10, T = 10, B = 22, target = settings.kcal_target ? Number(settings.kcal_target) : null;
  const top = Math.max(500, ...days.map((d) => kcal.get(d) || 0), target || 0), step = top > 3000 ? 1000 : 500, hi = Math.ceil((top * 1.05) / step) * step;
  const bw = (W - L - R) / days.length, y = (v) => T + (1 - v / hi) * (H - T - B);
  for (let v = 0; v <= hi; v += step) svg.append(sv("line", { class: "grid-line", x1: L, x2: W - R, y1: y(v), y2: y(v) }), sv("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, fmt(v)));
  days.forEach((d, i) => {
    const v = kcal.get(d) || 0, cls = "kbar" + (target && v > target ? " over" : "") + (d === day ? " sel" : " dim");
    const r = sv("rect", { class: cls, x: L + i * bw + bw * 0.15, y: y(v), width: bw * 0.7, height: Math.max(0, y(0) - y(v)), rx: 2 });
    r.append(sv("title", {}, `${shortDate(d)}: ${fmt(v)} kcal`)); svg.append(r);
    if (i % 2 === 1 || days.length <= 7) svg.append(sv("text", { x: L + i * bw + bw / 2, y: H - 6, "text-anchor": "middle" }, parseDay(d).getDate()));
  });
  if (target) svg.append(sv("line", { class: "goal", x1: L, x2: W - R, y1: y(target), y2: y(target) }));
  // history table, newest first
  const head = el("tr", {}, ...["Day", "Weight", "kcal", "Protein", "Workouts", "Water", "Steps", "Sleep"].map((h) => el("th", {}, h)));
  const rows = [...days].reverse().map((d) => { const h = hab.get(d) || {};
    return el("tr", { class: d === day ? "sel" : null },
      el("td", {}, parseDay(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })),
      el("td", {}, wt.has(d) ? fmt(wt.get(d), 1) : "–"), el("td", {}, kcal.has(d) ? fmt(kcal.get(d)) : "–"),
      el("td", {}, protein.has(d) ? fmt(protein.get(d)) : "–"),
      el("td", {}, nWo.has(d) ? `${nWo.get(d)} (${fmt(mins.get(d))} min)` : "–"),
      el("td", {}, h.water_ml != null ? fmt(h.water_ml) : "–"), el("td", {}, h.steps != null ? fmt(h.steps) : "–"),
      el("td", {}, h.sleep_h != null ? fmt(h.sleep_h, 1) : "–")); });
  $("history").replaceChildren(el("thead", {}, head), el("tbody", {}, rows));
}

// ---------------------------------------------------------------- saving
const busy = async (form, fn) => { const b = form.querySelector('button[type="submit"]'); if (b) b.disabled = true; try { await fn(); } finally { if (b) b.disabled = false; } };

$("weight-form").addEventListener("submit", (e) => { e.preventDefault(); busy(e.target, async () => {
  await q(sb.from("weights").upsert({ user_id: user.id, day, kg: num($("w-kg").value), note: $("w-note").value.trim() || null }, { onConflict: "user_id,day" }));
  toast("Weight saved"); refreshDay();
}); });
$("w-del").addEventListener("click", async () => {
  if (!dayData.weight || !confirm("Delete this weigh-in?")) return;
  await q(sb.from("weights").delete().eq("id", dayData.weight.id)); toast("Deleted"); refreshDay();
});

$("meal-name").addEventListener("change", () => {   // pick a food eaten before to fill in its numbers
  const r = recentMeals.get($("meal-name").value.trim());
  if (r && $("meal-kcal").value === "") { $("meal-kcal").value = r.kcal; $("meal-p").value = r.protein_g; }
});
$("meal-form").addEventListener("submit", (e) => { e.preventDefault(); busy(e.target, async () => {
  await q(sb.from("meals").insert({ user_id: user.id, day, meal: $("meal-type").value, name: $("meal-name").value.trim(),
    kcal: num($("meal-kcal").value) || 0, protein_g: num($("meal-p").value) || 0 }));
  for (const id of ["meal-name", "meal-kcal", "meal-p"]) $(id).value = "";
  toast("Meal added"); await refreshDay(); loadRecentMeals(); $("meal-name").focus();
}); });

$("workout-form").addEventListener("submit", (e) => { e.preventDefault(); busy(e.target, async () => {
  await q(sb.from("workouts").insert({ user_id: user.id, day, kind: $("wo-kind").value.trim(), minutes: num($("wo-min").value),
    distance_km: num($("wo-km").value), details: $("wo-details").value.trim() || null }));
  for (const id of ["wo-kind", "wo-min", "wo-km", "wo-details"]) $(id).value = "";
  toast("Workout added"); refreshDay();
}); });

async function saveHabits() {
  await q(sb.from("habits").upsert({ user_id: user.id, day, water_ml: num($("h-water").value), steps: num($("h-steps").value), sleep_h: num($("h-sleep").value) }, { onConflict: "user_id,day" }));
  toast("Habits saved"); refreshDay();
}
$("habit-form").addEventListener("submit", (e) => { e.preventDefault(); busy(e.target, saveHabits); });
$("h-water-add").addEventListener("click", () => { $("h-water").value = (num($("h-water").value) || 0) + 250; saveHabits(); });

$("settings-form").addEventListener("submit", (e) => { e.preventDefault(); busy(e.target, async () => {
  await q(sb.from("settings").upsert({ user_id: user.id, kcal_target: num($("s-kcal").value), protein_target: num($("s-protein").value),
    goal_kg: num($("s-goal").value),
    water_target_ml: num($("s-water").value), steps_target: num($("s-steps").value), sleep_target_h: num($("s-sleep").value),
    updated_at: new Date().toISOString() }, { onConflict: "user_id" }));
  toast("Targets saved"); await loadSettings(); renderTrends(); renderTiles();
}); });

// ---------------------------------------------------------------- day navigation and export
function goTo(d) { if (!d) return; day = d; refreshDay(); }
$("prev").addEventListener("click", () => goTo(addDays(day, -1)));
$("next").addEventListener("click", () => goTo(addDays(day, 1)));
$("today").addEventListener("click", () => goTo(todayIso()));
$("day").addEventListener("change", (e) => goTo(e.target.value));

$("export").addEventListener("click", async () => {
  const out = { exported_at: new Date().toISOString() };
  for (const table of ["weights", "meals", "workouts", "habits", "settings"]) {
    const rows = [];
    for (let from = 0; ; from += 1000) {   // the API returns at most 1000 rows per request
      const page = await q(sb.from(table).select("*").order(table === "settings" ? "user_id" : "id").range(from, from + 999));
      rows.push(...page); if (page.length < 1000) break;
    }
    out[table] = rows;
  }
  const a = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" })), download: `tracker-export-${todayIso()}.json` });
  document.body.append(a); a.click(); a.remove();
});

// ---------------------------------------------------------------- start (last, so every function and constant above exists)
sb.auth.onAuthStateChange((_event, session) => { setTimeout(() => setUser(session ? session.user : null), 0); });
{ const { data } = await sb.auth.getSession(); await setUser(data.session ? data.session.user : null); }
if (/[?&]code=|access_token=|error=/.test(location.search + location.hash)) history.replaceState(null, "", location.pathname);
