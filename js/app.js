import * as L from "./logic.js";
import { createStore, KEY } from "./store.js";

const $ = (id) => document.getElementById(id);
const WEEK = "日月火水木金土";
const TABS = { today: "今日", radar: "締切レーダー", plan: "逆算プラン" };

// localStorage への参照自体が例外になる環境も、読込エラーとして表示する
const store = createStore({
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => window.localStorage.setItem(k, v),
});

function now() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    sec: d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(),
  };
}
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// ---- DOM 補助(文字は必ずテキストノードになる) ----
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.filter((c) => c !== null && c !== false && c !== ""));
  return el;
}
// 大きい数字と単位語は1組にして、組の途中で折り返さない
const group = (number, unit) => h("span", { class: "group" }, h("span", { class: "big", text: String(number) }), unit);
const figure = (...parts) => h("p", { class: "figure" }, ...parts);
// 予定の残り時間の文言(利用者の入力は含まない)を組に分ける
const countdown = (label) => {
  const [head, ...rest] = label.split(/(\d+[^\d]*)/).filter(Boolean);
  return figure(head, ...rest.map((part) => group(...part.match(/^(\d+)(.*)$/).slice(1))));
};
const empty = (text) => h("p", { class: "empty", text });
const uncoveredNote = () => h("p", { class: "warn", text: "祝日未対応の期間を含む（2026〜2028年以外は土日のみ除外）" });
const button = (text, action, id, cls = "") => h("button", { type: "button", "data-action": action, "data-id": id, class: cls, text });

// 内容が変わった時だけ作り直す
function update(el, signature, build) {
  const s = JSON.stringify(signature);
  if (el.dataset.sig === s) return;
  el.dataset.sig = s;
  el.replaceChildren(...build().filter(Boolean));
}

function fmtDate(date, today) {
  const [y, m, d] = date.split("-").map(Number);
  const year = date.slice(0, 4) === today.slice(0, 4) ? "" : `${y}/`;
  return `${year}${m}/${d}（${WEEK[L.weekday(date)]}）`;
}
const unitText = (d) => (d.unit ? ` ${d.unit}` : "");

// ---- メッセージ ----
let msgTimer;
function message(text, error = false) {
  clearTimeout(msgTimer);
  $("msg-text").textContent = text;
  $("msg").className = error ? "error" : "";
  $("msg").hidden = false;
  // 通知の下に隠れたボタンまでスクロールできるよう、下に余白を足す
  document.body.style.setProperty("--msg-space", `${$("msg").offsetHeight + 8}px`);
  if (!error) msgTimer = setTimeout(clearMessage, 2500);
}
function clearMessage() {
  clearTimeout(msgTimer);
  $("msg").hidden = true;
  document.body.style.removeProperty("--msg-space");
}

// ---- 表示 ----
function renderToday(data, n) {
  const today = n.date;
  const { next, allDayToday } = L.nextEvent(data.events, n);
  update($("next"), [next, today], () => [
    h("h2", { text: "次の予定" }),
    ...(next ? [
      countdown(next.label),
      h("p", { class: "title", text: next.event.title }),
      h("p", { class: "sub", text: `${fmtDate(next.event.date, today)} ${next.event.time || "終日"}` }),
    ] : [empty("これからの予定はありません")]),
  ]);

  $("allday").hidden = allDayToday.length === 0;
  update($("allday"), allDayToday, () => allDayToday.map((e) => h("p", { text: `終日: ${e.title}` })));

  const norma = L.sortDeadlines(data.deadlines)
    .map((d) => [d, L.plan(d, today)])
    .filter(([, p]) => p.target > p.base);
  update($("norma"), [norma, today], () => (norma.length ? norma.map(([d, p]) =>
    h("article", { class: `card toned ${p.status}` },
      h("div", { class: "head" }, h("h3", { text: d.title }), statusBadge(p.status)),
      p.remaining > 0 ? figure("あと ", group(p.remaining, unitText(d))) : figure("達成"),
      p.uncovered && uncoveredNote())) : [empty("今日のノルマはありません")]));

  const todos = L.visibleTodos(data.todos, today);
  update($("todos"), [todos, today], () => (todos.length ? todos.map((t) =>
    h("button", { type: "button", class: "todo", "data-action": "toggle", "data-id": t.id, "aria-pressed": String(t.done) },
      h("span", { class: "mark", "aria-hidden": "true", text: t.done ? "✓" : "" }),
      h("span", { class: "text", text: t.title }),
      t.date < today && h("span", { class: "sub", text: `繰越 ${fmtDate(t.date, today)}` }))) : [empty("今日やることはありません")]));

  const events = L.listEvents(data.events, today);
  const all = L.listTodos(data.todos);
  const row = (title, sub, kind, id) => h("div", { class: "item" },
    h("h3", { text: title }),
    h("p", { class: "sub", text: sub }),
    h("div", { class: "actions" }, button("編集", `edit-${kind}`, id), button("削除", `delete-${kind}`, id, "danger")));
  update($("all"), [events, all, today], () => [
    h("h2", { text: "予定" }),
    ...(events.length ? events.map((e) => row(e.title, `${fmtDate(e.date, today)} ${e.time || "終日"}`, "events", e.id)) : [empty("予定はありません")]),
    h("h2", { text: "ToDo" }),
    ...(all.length ? all.map((t) => row(t.title, `${fmtDate(t.date, today)}${t.done ? " 完了" : ""}`, "todos", t.id)) : [empty("ToDoはありません")]),
  ]);
}

const STATUS = { done: "完了", overdue: "超過", behind: "遅れ", ontrack: "順調" };
const LEVEL = { red: "至急", yellow: "注意", green: "余裕", done: "完了" };
const statusBadge = (status) => h("span", { class: "badge", text: STATUS[status] });

function renderRadar(data, today) {
  const list = L.sortDeadlines(data.deadlines).map((d) => [d, L.plan(d, today)]);
  update($("radar"), [list, today], () => (list.length ? list.map(([d, p]) => {
    const overdue = p.status === "overdue";
    const calendar = p.calendarDays === 0 ? "今日が期限" : p.calendarDays > 0 ? `暦日あと${p.calendarDays}日` : "期限を過ぎています";
    return h("article", { class: `card toned ${p.level}` },
      h("div", { class: "head" }, h("h3", { text: d.title }), h("span", { class: "badge", text: overdue ? "超過" : LEVEL[p.level] })),
      p.status === "done" ? figure("完了") : overdue ? figure(group(-p.calendarDays, "日超過")) : figure("残り ", group(p.remainingBD, "営業日")),
      h("p", { class: "sub", text: `期限 ${fmtDate(d.due, today)}${p.status === "done" ? "" : `・${calendar}`}・${d.done} / ${d.total}${unitText(d)}` }),
      p.uncovered && uncoveredNote(),
      h("div", { class: "actions" }, button("編集", "edit-deadlines", d.id), button("削除", "delete-deadlines", d.id, "danger")));
  }) : [empty("締切はまだありません。下の「締切を追加」から登録してください。")]));
}

// 逆算のカードは入力欄を持つので、作り直さず中身だけ更新する
const cards = new Map();
function createCard(id) {
  const input = h("input", { type: "text", inputmode: "decimal", "aria-label": "完了量", autocomplete: "off" });
  const info = h("div", {});
  const err = h("p", { class: "err", role: "alert" });
  const minus = button("−", "minus", id);
  const plus = button("＋", "plus", id);
  minus.setAttribute("aria-label", "1減らす");
  plus.setAttribute("aria-label", "1増やす");
  const form = h("form", { class: "stepper", "data-id": id, novalidate: "" }, minus, input, plus, h("button", { type: "submit", class: "primary", text: "更新" }));
  const el = h("article", { class: "card" }, info, form, err);
  input.addEventListener("input", () => { input.dataset.dirty = "1"; });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = L.parseNumber(input.value);
    if (Number.isNaN(value)) { err.textContent = "0以上の数値（小数1桁まで）を入力してください"; return; }
    setProgress(id, () => value, err, input);
  });
  return { el, info, input, err, shownDone: undefined };
}

function setProgress(id, compute, err, input) {
  const today = now().date;
  const r = store.mutate((data) => {
    const i = data.deadlines.findIndex((d) => d.id === id);
    if (i < 0) throw new Error("この締切は削除されています");
    const value = compute(data.deadlines[i]);
    if (value > data.deadlines[i].total) throw new Error("全体量を超えています");
    data.deadlines[i] = L.updateProgress(data.deadlines[i], value, today);
  });
  if (!r.ok) { err.textContent = r.error; return; }
  err.textContent = "";
  clearMessage();
  delete input.dataset.dirty;
  render();
}

function renderPlan(data, today) {
  const box = $("plan");
  const list = L.sortDeadlines(data.deadlines, () => false); // 期限順のみ(完了しても動かさない)
  for (const [id, card] of cards) {
    if (!list.some((d) => d.id === id)) { card.el.remove(); cards.delete(id); }
  }
  if (!list.length) {
    update(box, ["empty"], () => [empty("②レーダーで締切を追加すると、ここに毎日の目安が出ます。")]);
    return;
  }
  if (box.dataset.sig) { box.replaceChildren(); delete box.dataset.sig; }
  const focused = document.activeElement;
  list.forEach((d, i) => {
    if (!cards.has(d.id)) cards.set(d.id, createCard(d.id));
    const card = cards.get(d.id);
    if (box.children[i] !== card.el) box.insertBefore(card.el, box.children[i] || null);
    const p = L.plan(d, today);
    card.el.className = `card toned ${p.status}`;
    const headline = () => (p.status === "done" ? figure("完了しました")
      : p.remaining > 0 ? figure("今日あと ", group(p.remaining, unitText(d)))
      : p.target > p.base ? figure("今日の分は達成")
      : today < d.start ? figure(`${fmtDate(d.start, today)}から開始`)
      : figure("今日のノルマはありません"));
    update(card.info, [d, p, today], () => [
      h("div", { class: "head" }, h("h3", { text: d.title }), statusBadge(p.status)),
      headline(),
      h("p", { text: `今日の目標累計 ${p.target} / 全体 ${d.total}${unitText(d)}` }),
      h("p", { class: "sub", text: `現在 ${d.done}${unitText(d)}・期限 ${fmtDate(d.due, today)}` }),
      (() => {
        const bar = h("div", { class: "bar", role: "progressbar", "aria-label": "進捗", "aria-valuemin": "0", "aria-valuemax": String(d.total), "aria-valuenow": String(d.done) }, h("div", {}));
        bar.firstChild.style.width = `${Math.min(100, (d.done / d.total) * 100)}%`;
        return bar;
      })(),
      p.uncovered && uncoveredNote(),
    ]);
    // 保存値が変わったら下書きを捨てる。空にしたまま離れた欄も現在値に戻す
    const changed = card.shownDone !== undefined && card.shownDone !== d.done;
    const abandoned = card.input.value.trim() === "" && card.input !== document.activeElement;
    if (changed || abandoned) delete card.input.dataset.dirty;
    if (changed) card.err.textContent = "";
    card.shownDone = d.done;
    if (!card.input.dataset.dirty && card.input.value !== String(d.done)) card.input.value = String(d.done);
  });
  if (focused && focused !== document.activeElement && box.contains(focused)) focused.focus({ preventScroll: true });
}

function render() {
  const n = now();
  const [, m, d] = n.date.split("-").map(Number);
  $("today-label").textContent = `${m}月${d}日（${WEEK[L.weekday(n.date)]}）`;
  const r = store.load();
  $("broken").hidden = r.ok;
  $("main").hidden = !r.ok;
  $("tabs").hidden = !r.ok;
  if (!r.ok) {
    $("broken-error").textContent = r.error;
    if ($("broken-raw").value !== r.raw) $("broken-raw").value = r.raw;
    return;
  }
  renderToday(r.data, n);
  renderRadar(r.data, n.date);
  renderPlan(r.data, n.date);
}
function paint() {
  render();
  $("boot").hidden = true; // 初回描画まで成功したら起動案内を消す
}

// ---- 追加・編集フォーム ----
const formError = (form, text) => { form.querySelector(".err").textContent = text; };

const FORMS = {
  events: {
    form: $("event-form"), box: $("event-box"), tab: "today", name: "予定", validate: L.validateEvent,
    defaults: (today) => ({ title: "", date: today, time: "", allday: false }),
    values: (e) => ({ title: e.title, date: e.date, time: e.time, allday: e.time === "" }),
    read(f, { id }) {
      if (!f.allday.checked && f.time.value === "") throw new Error("時刻を入力するか「終日」にチェックしてください");
      return { id, title: f.title.value.trim(), date: f.date.value, time: f.allday.checked ? "" : f.time.value };
    },
  },
  todos: {
    form: $("todo-form"), box: $("todo-box"), tab: "today", name: "ToDo", validate: L.validateTodo,
    defaults: (today) => ({ title: "", date: today }),
    values: (t) => ({ title: t.title, date: t.date }),
    read: (f, { id, latest }) => ({ id, title: f.title.value.trim(), date: f.date.value, done: latest?.done ?? false, doneOn: latest?.doneOn ?? "" }),
  },
  deadlines: {
    form: $("deadline-form"), box: $("deadline-box"), tab: "radar", name: "締切", validate: L.validateDeadline,
    defaults: (today) => ({ title: "", due: today, start: today, total: "", done: "0", unit: "" }),
    values: (d) => ({ title: d.title, due: d.due, start: d.start, total: String(d.total), done: String(d.done), unit: d.unit }),
    read(f, { id, latest, original, today }) {
      const due = f.due.value;
      const item = {
        ...(latest ?? { done: 0, base: null }),
        id, title: f.title.value.trim(), due,
        start: f.start.value || (due && due < today ? due : today),
        total: L.parseNumber(f.total.value),
        unit: f.unit.value.trim(),
      };
      const done = L.parseNumber(f.done.value);
      if (!latest) return { ...item, done };
      // 完了量を触っていなければ、最新の進捗を残す
      if (f.done.value === String(original.done) || done === latest.done) return item;
      return Number.isNaN(done) ? { ...item, done } : L.updateProgress(item, done, today);
    },
  },
};
const editing = {}; // kind -> 編集を開始した時点の項目
const dateFields = (form) => [...form.querySelectorAll('input[type="date"]')];

function fill(form, values) {
  for (const [name, value] of Object.entries(values)) {
    const field = form.elements[name];
    if (field.type === "checkbox") field.checked = value;
    else field.value = value;
  }
  if (form.elements.allday) form.elements.time.disabled = form.elements.allday.checked;
}

function setMode(kind, item) {
  const { form, box, name } = FORMS[kind];
  if (item) editing[kind] = item; else delete editing[kind];
  for (const field of dateFields(form)) {
    if (item) field.dataset.touched = "1"; else delete field.dataset.touched;
  }
  fill(form, item ? FORMS[kind].values(item) : FORMS[kind].defaults(now().date));
  formError(form, "");
  form.querySelector("[type=submit]").textContent = item ? "保存" : "追加";
  form.querySelector("[data-action=cancel]").hidden = !item;
  box.querySelector("summary").textContent = item ? `${name}を編集` : `＋ ${name}を追加`;
}

function submitForm(kind) {
  refreshForms(); // タイマーより先に押されても、触っていない日付は今日にする
  const { form, box, validate, read } = FORMS[kind];
  const today = now().date;
  const original = editing[kind];
  const id = original ? original.id : newId();
  let problem = "";
  const r = store.mutate((data) => {
    const i = data[kind].findIndex((x) => x.id === id);
    if (original && i < 0) throw new Error("編集中の項目は削除されています");
    const item = read(form.elements, { id, latest: data[kind][i], original, today });
    problem = validate(item);
    if (problem) throw new Error(problem);
    if (i < 0) data[kind].push(item); else data[kind][i] = item;
  });
  if (!r.ok) { formError(form, r.error); return; }
  setMode(kind, null);
  box.open = false;
  message("保存しました");
  render();
}

for (const [kind, { form, box }] of Object.entries(FORMS)) {
  form.addEventListener("submit", (event) => { event.preventDefault(); submitForm(kind); });
  form.addEventListener("input", (event) => {
    const f = form.elements;
    if (event.target.type === "date") event.target.dataset.touched = "1";
    if (event.target.name === "allday") f.time.disabled = f.allday.checked;
    if (event.target.name === "due" && !f.start.dataset.touched && f.due.value) {
      const today = now().date;
      f.start.value = f.due.value < today ? f.due.value : today;
    }
  });
  form.querySelector("[data-action=cancel]").addEventListener("click", () => { setMode(kind, null); box.open = false; });
  box.addEventListener("toggle", () => formError(form, "")); // 閉じたらエラー文は残さない
  setMode(kind, null);
}

// 日付が変わったら、追加フォームの触っていない日付欄だけ今日基準にする
let formDay = now().date;
function refreshForms() {
  const today = now().date;
  if (today === formDay) return;
  formDay = today;
  for (const [kind, { form, defaults }] of Object.entries(FORMS)) {
    if (editing[kind]) continue;
    const values = defaults(today);
    const f = form.elements;
    // 開始日の初期値は min(今日, 期限)
    if (f.start && f.due.dataset.touched && f.due.value && f.due.value < today) values.start = f.due.value;
    for (const field of dateFields(form)) {
      if (!field.dataset.touched) field.value = values[field.name];
    }
  }
}

// ---- 操作 ----
function copy(textarea) {
  const select = () => {
    textarea.focus();
    textarea.setSelectionRange(0, textarea.value.length);
    message("自動コピーできませんでした。選択された文字をコピーしてください", true);
  };
  if (!navigator.clipboard?.writeText) { select(); return; }
  navigator.clipboard.writeText(textarea.value).then(() => message("コピーしました"), select);
}

function restore(source) {
  const text = $(source).value;
  const checked = store.parseBackup(text);
  if (!checked.ok) { message(`復元できません: ${checked.error}`, true); return; }
  if (!confirm("現在のデータをすべて置き換えます。よろしいですか？")) return;
  const r = store.restore(text);
  if (!r.ok) { message(r.error, true); return; }
  $(source).value = "";
  for (const kind of Object.keys(FORMS)) setMode(kind, null);
  for (const card of cards.values()) delete card.input.dataset.dirty;
  message("復元しました");
  render();
}

function commit(change) {
  const r = store.mutate(change);
  if (!r.ok) { message(r.error, true); return false; }
  clearMessage();
  render();
  return true;
}

document.addEventListener("click", (event) => {
  const el = event.target.closest("button[data-action]");
  if (!el) return;
  const { action, id, source } = el.dataset;
  if (action === "export") {
    const r = store.exportText();
    if (!r.ok) { message(r.error, true); return; }
    $("export-text").value = r.text;
    copy($("export-text"));
  } else if (action === "copy-raw") {
    copy($("broken-raw"));
  } else if (action === "restore") {
    restore(source);
  } else if (action === "toggle") {
    const today = now().date;
    commit((data) => {
      const i = data.todos.findIndex((t) => t.id === id);
      if (i < 0) throw new Error("このToDoは削除されています");
      data.todos[i] = L.toggleTodo(data.todos[i], today);
    });
  } else if (action === "plus" || action === "minus") {
    const card = cards.get(id);
    setProgress(id, (d) => L.stepDone(d, action === "plus" ? 1 : -1), card.err, card.input);
  } else if (action.startsWith("edit-") || action.startsWith("delete-")) {
    const [verb, kind] = action.split("-");
    const r = store.load();
    const item = r.ok && r.data[kind].find((x) => x.id === id);
    if (!item) { render(); return; }
    if (verb === "edit") {
      setMode(kind, item);
      FORMS[kind].box.open = true;
      FORMS[kind].box.scrollIntoView({ block: "start" });
    } else if (confirm(`「${item.title}」を削除しますか？`)) {
      if (commit((data) => { data[kind] = data[kind].filter((x) => x.id !== id); }) && editing[kind]?.id === id) setMode(kind, null);
    }
  }
});
$("msg-close").addEventListener("click", clearMessage);

// ---- 画面切替・定期更新 ----
function route() {
  let tab = location.hash.slice(1);
  if (!Object.prototype.hasOwnProperty.call(TABS, tab)) {
    if (location.hash) history.replaceState(null, "", "#today");
    tab = "today";
  }
  for (const name of Object.keys(TABS)) $(`view-${name}`).hidden = name !== tab;
  for (const a of document.querySelectorAll("#tabs a")) {
    if (a.dataset.tab === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  $("page-title").textContent = TABS[tab];
  window.scrollTo(0, 0);
}

function refresh() {
  refreshForms();
  paint();
}

window.addEventListener("hashchange", () => { route(); refresh(); });
window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) refresh(); });
window.addEventListener("pageshow", refresh);
window.addEventListener("focus", refresh);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(refresh, 10000);

route();
paint();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
