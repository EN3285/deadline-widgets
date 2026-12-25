// 純粋関数のみ。画面・保存・現在時刻に依存しない(現在は引数で受け取る)。
import { HOLIDAYS, HOLIDAY_FIRST, HOLIDAY_LAST } from "./holidays.js";

const DAY_MS = 86400000;
const holidaySet = new Set(HOLIDAYS);

export const toDay = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};
export const fromDay = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const weekday = (s) => (toDay(s) + 4) % 7; // 0=日
export const daysBetween = (from, to) => toDay(to) - toDay(from);

export function isValidDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return s >= "2000-01-01" && s <= "2099-12-31" && fromDay(toDay(s)) === s;
}

export function isBusinessDay(s) {
  const w = weekday(s);
  return w !== 0 && w !== 6 && !holidaySet.has(s);
}

// [from, to] の営業日数(両端含む)
export function businessDays(from, to) {
  let count = 0;
  for (let n = toDay(from), end = toDay(to); n <= end; n++) {
    const w = (n + 4) % 7;
    if (w !== 0 && w !== 6 && !holidaySet.has(fromDay(n))) count++;
  }
  return count;
}

const tenths = (x) => Math.round(x * 10);
const round1 = (x) => tenths(x) / 10;
const oneDecimal = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && Math.abs(x * 10 - tenths(x)) < 1e-6;

export function parseNumber(text) {
  const s = String(text).normalize("NFKC").trim();
  return /^\d+(\.\d)?$/.test(s) ? Number(s) : NaN;
}

// ---- 検証 ----
const isObj = (o) => o !== null && typeof o === "object" && !Array.isArray(o);
const length = (s) => [...s].length;

function checkCommon(item) {
  if (!isObj(item)) return "データの形式が不正です";
  if (typeof item.id !== "string" || item.id === "") return "idがありません";
  if (typeof item.title !== "string" || item.title.trim() === "") return "タイトルを入力してください";
  if (length(item.title.trim()) > 100) return "タイトルは100文字以内にしてください";
  return null;
}
const badDate = (label) => `${label}は2000-01-01〜2099-12-31の実在する日付にしてください`;

export function validateEvent(e) {
  const err = checkCommon(e);
  if (err) return err;
  if (!isValidDate(e.date)) return badDate("日付");
  if (typeof e.time !== "string" || !(e.time === "" || /^([01]\d|2[0-3]):[0-5]\d$/.test(e.time))) return "時刻が不正です";
  return null;
}

export function validateTodo(t) {
  const err = checkCommon(t);
  if (err) return err;
  if (!isValidDate(t.date)) return badDate("日付");
  if (typeof t.done !== "boolean") return "完了状態が不正です";
  if (!(t.doneOn === "" || isValidDate(t.doneOn))) return "完了日が不正です";
  return null;
}

export function validateDeadline(d) {
  const err = checkCommon(d);
  if (err) return err;
  if (!isValidDate(d.due)) return badDate("期限");
  if (!isValidDate(d.start)) return badDate("開始日");
  if (d.start > d.due) return "開始日は期限以前にしてください";
  if (!oneDecimal(d.total) || d.total <= 0 || d.total > 1000000) return "全体量は0より大きく1000000以下の数値(小数1桁まで)にしてください";
  if (!oneDecimal(d.done) || d.done > d.total) return "完了量は0以上・全体量以下の数値(小数1桁まで)にしてください";
  if (typeof d.unit !== "string" || length(d.unit) > 10) return "単位は10文字以内にしてください";
  if (d.base !== null) {
    if (!isObj(d.base) || !isValidDate(d.base.date) || !oneDecimal(d.base.done) || d.base.done > d.total) return "基準値が不正です";
  }
  return null;
}

export const emptyData = () => ({ version: 1, events: [], todos: [], deadlines: [] });

const SHAPES = {
  events: [validateEvent, ({ id, title, date, time }) => ({ id, title, date, time })],
  todos: [validateTodo, ({ id, title, date, done, doneOn }) => ({ id, title, date, done, doneOn })],
  deadlines: [validateDeadline, ({ id, title, due, start, total, done, unit, base }) =>
    ({ id, title, due, start, total, done, unit, base: base === null ? null : { date: base.date, done: base.done } })],
};

export function validateData(obj) {
  const fail = (error) => ({ ok: false, error });
  if (!isObj(obj)) return fail("データの形式が不正です");
  if (obj.version !== 1) return fail("対応していないバージョンです");
  const data = { version: 1 };
  const ids = new Set();
  for (const [key, [validate, pick]] of Object.entries(SHAPES)) {
    if (!Array.isArray(obj[key])) return fail(`${key}がありません`);
    data[key] = [];
    for (const item of obj[key]) {
      const err = validate(item);
      if (err) return fail(`${key}: ${err}`);
      if (ids.has(item.id)) return fail("idが重複しています");
      ids.add(item.id);
      data[key].push(pick(item));
    }
  }
  return { ok: true, data };
}

// ---- 予定 ----
const eventSec = (e) => {
  const [h, m] = e.time.split(":").map(Number);
  return h * 3600 + m * 60;
};

export function countdownLabel(event, now) {
  const days = daysBetween(now.date, event.date);
  if (days > 0) return `あと${days}日`;
  if (event.time === "") return "今日";
  const left = eventSec(event) - now.sec;
  if (left <= 0) return "いま";
  const min = Math.ceil(left / 60);
  return min < 60 ? `あと${min}分` : `あと${Math.floor(min / 60)}時間${min % 60}分`;
}

// now = {date:"YYYY-MM-DD", sec: 0時からの秒}
export function nextEvent(events, now) {
  const alive = events.filter((e) => e.date > now.date ||
    (e.date === now.date && (e.time === "" || now.sec < eventSec(e) + 60)));
  // 日付順、同じ日は時刻あり(時刻順)→終日
  const key = (e) => `${e.date} ${e.time || "99:99"}`;
  alive.sort((a, b) => key(a).localeCompare(key(b)));
  const first = alive[0];
  return {
    next: first ? { event: first, label: countdownLabel(first, now) } : null,
    allDayToday: alive.filter((e) => e !== first && e.date === now.date && e.time === ""),
  };
}

// ---- ToDo ----
export const visibleTodos = (todos, today) => todos
  .filter((t) => (t.done ? t.doneOn === today : t.date <= today))
  .sort((a, b) => Number(a.done) - Number(b.done) || a.date.localeCompare(b.date));

export const toggleTodo = (t, today) => (t.done ? { ...t, done: false, doneOn: "" } : { ...t, done: true, doneOn: today });

// ---- 締切 ----
const baseOf = (d, today) => Math.min(d.base && d.base.date === today ? d.base.done : d.done, d.done);

export function updateProgress(d, newDone, today) {
  const base = d.base && d.base.date === today ? d.base.done : d.done;
  return { ...d, done: newDone, base: { date: today, done: Math.min(base, newDone) } };
}

export const stepDone = (d, delta) => Math.min(d.total, Math.max(0, round1(d.done + delta)));

export function plan(d, today) {
  const base = baseOf(d, today);
  const left = tenths(d.total) - tenths(base);
  const from = today > d.start ? today : d.start;
  const integers = [d.total, d.done, base].every(Number.isInteger);

  let quota; // 今日こなす量
  if (d.done >= d.total) quota = left / 10;
  else if (today < d.start) quota = 0;
  else {
    const w = today > d.due ? 0 : businessDays(from, d.due);
    if (w === 0) quota = left / 10;
    else if (!isBusinessDay(today)) quota = 0;
    else quota = integers ? Math.ceil(left / 10 / w) : Math.ceil(left / w) / 10;
  }
  const target = Math.min(d.total, round1(base + quota));
  const remaining = Math.max(0, round1(target - d.done));

  const calendarDays = daysBetween(today, d.due);
  const remainingBD = today > d.due ? 0 : businessDays(today, d.due);

  let status = "ontrack";
  if (d.done >= d.total) status = "done";
  else if (d.due < today) status = "overdue";
  else {
    const all = businessDays(d.start, d.due);
    const passed = businessDays(d.start, fromDay(toDay(today) - 1));
    if (all > 0 && tenths(d.done) * all < tenths(d.total) * passed) status = "behind";
  }

  let level = "green";
  if (status === "done") level = "done";
  else if (status === "overdue" || remainingBD <= 3) level = "red";
  else if (remainingBD <= 7) level = "yellow";

  const first = today < d.start ? today : d.start;
  const last = today > d.due ? today : d.due;
  const uncovered = first < HOLIDAY_FIRST || last > HOLIDAY_LAST;

  return { base, quota, target, remaining, status, level, calendarDays, remainingBD, uncovered };
}

export const sortDeadlines = (list, isDone = (d) => d.done >= d.total) =>
  [...list].sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || a.due.localeCompare(b.due));
