import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as L from "../js/logic.js";
import { HOLIDAYS } from "../js/holidays.js";

const dl = (o = {}) => ({ id: "d1", title: "t", due: "2026-01-09", start: "2026-01-05", total: 100, done: 0, unit: "", base: null, ...o });
const ev = (o = {}) => ({ id: "e1", title: "会議", date: "2026-01-05", time: "13:00", ...o });
const at = (date, h = 9, m = 0, s = 0) => ({ date, sec: h * 3600 + m * 60 + s });

test("1: 営業日の判定", () => {
  assert.equal(L.isBusinessDay("2026-12-25"), true);
  for (const d of ["2026-01-01", "2026-01-12", "2026-05-06", "2026-09-22", "2027-03-22", "2026-01-10", "2026-01-11"]) {
    assert.equal(L.isBusinessDay(d), false, d);
  }
});

test("2: 祝日データがholiday_jpと全件一致", () => {
  const fx = JSON.parse(readFileSync(new URL("./fixtures/holiday_jp-2026-2028.json", import.meta.url)));
  assert.deepEqual(HOLIDAYS, fx.dates);
  assert.ok(fx.dates.length > 50);
});

test("3: 今日の残りと翌日の再計算", () => {
  let d = dl();
  assert.equal(L.plan(d, "2026-01-05").remaining, 20);
  d = L.updateProgress(d, 20, "2026-01-05");
  assert.equal(L.plan(d, "2026-01-05").remaining, 0);
  assert.equal(L.plan(d, "2026-01-06").remaining, 20);
});

test("4: 同日の複数更新でtargetは不変、訂正にも対応", () => {
  let d = dl();
  d = L.updateProgress(d, 50, "2026-01-05");
  assert.equal(L.plan(d, "2026-01-05").target, 20);
  d = L.updateProgress(d, 5, "2026-01-05");
  assert.equal(L.plan(d, "2026-01-05").target, 20);
  assert.equal(L.plan(d, "2026-01-05").remaining, 15);
});

const run = (d, today, ...values) => values.reduce((x, v) => L.updateProgress(x, v, today), d);

test("4b: 打ち間違いを戻すと目標も戻る", () => {
  const d = dl({ done: 40 });
  assert.equal(L.plan(d, "2026-01-07").remaining, 20);
  const typo = run(d, "2026-01-07", 4);
  assert.equal(L.plan(typo, "2026-01-07").base, 4);
  const back = run(typo, "2026-01-07", 40);
  assert.equal(L.plan(back, "2026-01-07").remaining, 20);
  assert.deepEqual(back.base, { date: "2026-01-07", done: 40 });
});

test("4c: −→＋で目標累計は変わらない", () => {
  const d = dl({ total: 101, done: 40 });
  const target = L.plan(d, "2026-01-07").target;
  const x = run(d, "2026-01-07", 39, 40);
  assert.equal(L.plan(x, "2026-01-07").target, target);
});

test("4d: 下方訂正しても当日最初の値は残し、計算は現在値との小さい方", () => {
  const fixed = run(dl({ done: 80 }), "2026-01-07", 40);
  assert.deepEqual(fixed.base, { date: "2026-01-07", done: 80 });
  assert.equal(L.plan(fixed, "2026-01-07").base, 40);
});

test("4e: 違う値に直しても未達なのに達成にならない", () => {
  const x = run(dl({ done: 40 }), "2026-01-07", 4, 39);
  const p = L.plan(x, "2026-01-07");
  assert.deepEqual([p.base, p.target, p.remaining], [39, 60, 21]);
});

test("4f: 保存データにlowがあっても読めて、無視して捨てる", () => {
  for (const low of [4, -1, null, "x"]) {
    const d = dl({ done: 39, base: { date: "2026-01-07", done: 40, low } });
    const r = L.validateData({ ...L.emptyData(), deadlines: [d] });
    assert.equal(r.ok, true, String(low));
    assert.deepEqual(r.data.deadlines[0].base, { date: "2026-01-07", done: 40 });
    assert.equal(L.plan(d, "2026-01-07").remaining, 21);
    assert.deepEqual(L.updateProgress(d, 41, "2026-01-07").base, { date: "2026-01-07", done: 40 });
  }
});

test("5: 切上げ", () => {
  // 1/5〜1/7 = 3営業日
  assert.equal(L.plan(dl({ total: 10, due: "2026-01-07" }), "2026-01-05").remaining, 4);
  assert.equal(L.plan(dl({ total: 2.1, due: "2026-01-07" }), "2026-01-05").remaining, 0.7);
  assert.equal(L.plan(dl({ total: 1000000, done: 0.1, due: "2026-01-07" }), "2026-01-05").remaining, 333333.3);
});

test("6: 期限が土日", () => {
  const d = dl({ due: "2026-01-11" });
  assert.equal(L.plan(d, "2026-01-09").remaining, 100);
  assert.equal(L.plan(d, "2026-01-10").remaining, 100);
  assert.equal(L.plan(dl({ due: "2026-01-16" }), "2026-01-10").remaining, 0);
});

test("7: 開始前・超過・完了", () => {
  assert.equal(L.plan(dl(), "2026-01-02").remaining, 0);
  const o = L.plan(dl({ done: 30 }), "2026-01-13");
  assert.equal(o.remaining, 70);
  assert.equal(o.status, "overdue");
  const f = L.plan(dl({ done: 100 }), "2026-01-13");
  assert.equal(f.status, "done");
  assert.equal(f.remaining, 0);
});

test("7b: 今日完了した締切はtarget>base、前に完了したものは違う", () => {
  const d = L.updateProgress(dl({ done: 80 }), 100, "2026-01-06");
  const p = L.plan(d, "2026-01-06");
  assert.ok(p.target > p.base);
  const q = L.plan(d, "2026-01-07");
  assert.equal(q.target, q.base);
});

test("8: 遅れ判定", () => {
  assert.equal(L.plan(dl({ done: 39 }), "2026-01-07").status, "behind");
  assert.equal(L.plan(dl({ done: 40 }), "2026-01-07").status, "ontrack");
  assert.equal(L.plan(dl(), "2026-01-09").status, "behind");
  assert.equal(L.plan(dl(), "2026-01-05").status, "ontrack");
  assert.equal(L.plan(dl({ start: "2026-01-10", due: "2026-01-11" }), "2026-01-11").status, "ontrack");
});

test("9: レーダーの色", () => {
  const lv = (due) => L.plan(dl({ due }), "2026-01-05").level;
  assert.equal(lv("2026-01-07"), "red");
  assert.equal(lv("2026-01-08"), "yellow");
  assert.equal(lv("2026-01-14"), "yellow");
  assert.equal(lv("2026-01-15"), "green");
  assert.equal(L.plan(dl({ done: 100 }), "2026-01-05").level, "done");
  assert.equal(L.plan(dl(), "2026-01-13").level, "red");
});

test("9b: 暦日と営業日の残り", () => {
  const p = L.plan(dl({ due: "2026-01-14" }), "2026-01-05");
  assert.equal(p.calendarDays, 9);
  assert.equal(p.remainingBD, 7);
  assert.equal(L.plan(dl(), "2026-01-13").calendarDays, -4);
});

test("10: 祝日未対応フラグ", () => {
  assert.equal(L.plan(dl({ due: "2029-01-05" }), "2026-01-05").uncovered, true);
  assert.equal(L.plan(dl({ start: "2025-12-01" }), "2026-01-05").uncovered, true);
  assert.equal(L.plan(dl({ due: "2028-12-31" }), "2026-01-01").uncovered, false);
  assert.equal(L.plan(dl(), "2029-01-05").uncovered, true);
});

test("11: logic.jsは現在時刻やDOMに依存しない", () => {
  const src = readFileSync(new URL("../js/logic.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /Date\.now|new Date\(\s*\)|new Date\(\s*["'`]|\bdocument\b|\bwindow\b|localStorage/);
});

test("12: 次の予定の時刻表示と切替", () => {
  const list = [ev(), ev({ id: "e2", title: "次", time: "15:00" })];
  const lab = (n) => { const r = L.nextEvent(list, n).next; return [r.event.id, r.label]; };
  assert.deepEqual(lab(at("2026-01-05", 12, 59, 30)), ["e1", "あと1分"]);
  assert.deepEqual(lab(at("2026-01-05", 13, 0, 30)), ["e1", "いま"]);
  assert.deepEqual(lab(at("2026-01-05", 13, 1, 0)), ["e2", "あと1時間59分"]);
  assert.deepEqual(lab(at("2026-01-05", 12, 0, 0)), ["e1", "あと1時間0分"]);
  assert.deepEqual(lab(at("2026-01-05", 12, 1, 0)), ["e1", "あと59分"]);
  assert.deepEqual(lab(at("2026-01-03", 23, 0, 0)), ["e1", "あと2日"]);
});

test("13: 終日と時刻予定の優先順", () => {
  const all = ev({ id: "a", title: "終日", time: "" });
  let r = L.nextEvent([all, ev()], at("2026-01-05"));
  assert.equal(r.next.event.id, "e1");
  assert.deepEqual(r.allDayToday.map((e) => e.id), ["a"]);
  r = L.nextEvent([all, ev()], at("2026-01-05", 14));
  assert.equal(r.next.event.id, "a");
  assert.equal(r.next.label, "今日");
  assert.deepEqual(r.allDayToday, []);
  r = L.nextEvent([ev({ id: "f", date: "2026-01-06", time: "" }), ev({ id: "g", date: "2026-01-06", time: "10:00" })], at("2026-01-05"));
  assert.equal(r.next.event.id, "g");
  assert.equal(L.nextEvent([], at("2026-01-05")).next, null);
  assert.equal(L.nextEvent([ev({ date: "2026-01-04" })], at("2026-01-05")).next, null);
});

test("15: 今日のやることと完了切替", () => {
  const t = (id, date, done = false, doneOn = "") => ({ id, title: id, date, done, doneOn });
  const list = [t("past", "2026-01-02"), t("today", "2026-01-05"), t("future", "2026-01-06"),
    t("doneY", "2026-01-02", true, "2026-01-04"), t("doneT", "2026-01-01", true, "2026-01-05")];
  assert.deepEqual(L.visibleTodos(list, "2026-01-05").map((x) => x.id), ["doneT", "past", "today"]);
  const d = L.toggleTodo(list[0], "2026-01-05");
  assert.deepEqual([d.done, d.doneOn], [true, "2026-01-05"]);
  const u = L.toggleTodo(d, "2026-01-05");
  assert.deepEqual([u.done, u.doneOn], [false, ""]);
});

test("17: 締切の並び順", () => {
  const list = [dl({ id: "a", due: "2026-02-01" }), dl({ id: "b", due: "2026-01-06", done: 100 }), dl({ id: "c", due: "2026-01-09" })];
  assert.deepEqual(L.sortDeadlines(list).map((d) => d.id), ["c", "a", "b"]);
});

test("18: +/-は0〜totalに制限し小数誤差を出さない", () => {
  assert.equal(L.stepDone(dl({ done: 0 }), -1), 0);
  assert.equal(L.stepDone(dl({ done: 100 }), 1), 100);
  assert.equal(L.stepDone(dl({ done: 1.1 }), 1), 2.1);
  assert.equal(L.stepDone(dl({ done: 0.5 }), -1), 0);
});

test("21: 入力検証", () => {
  assert.equal(L.validateEvent(ev()), null);
  assert.equal(L.validateDeadline(dl({ total: 2.5, done: 2.5, unit: "章" })), null);
  assert.equal(L.validateEvent(ev({ title: "あ".repeat(100), time: "" })), null);
  for (const bad of [{ title: "   " }, { title: "\u3000" }, { title: "a".repeat(101) }, { date: "2026-02-30" }, { date: "1999-12-31" }, { date: "2100-01-01" }, { time: "24:00" }, { id: "" }]) {
    assert.ok(L.validateEvent(ev(bad)), JSON.stringify(bad));
  }
  for (const bad of [{ start: "2026-01-10" }, { total: 0 }, { done: 101 }, { done: -1 }, { total: NaN }, { total: Infinity }, { done: NaN }, { total: 1.25 }, { done: 0.05 }, { total: 1000000.1 }, { total: "10" }, { unit: "a".repeat(11) }, { base: { date: "2026-02-30", done: 0 } }, { base: { date: "2026-01-05", done: 1000000.1 } }, { base: undefined }]) {
    assert.ok(L.validateDeadline(dl(bad)), JSON.stringify(bad));
  }
});

test("21b: データ全体の検証", () => {
  const good = { version: 1, events: [ev()], todos: [], deadlines: [dl()] };
  assert.deepEqual(L.validateData(good).data, good);
  assert.deepEqual(L.validateData(L.emptyData()).ok, true);
  for (const bad of [null, [], 1, "x", { ...good, version: 2 }, { ...good, events: {} }, { ...good, todos: undefined },
    { ...good, events: [null] }, { ...good, events: [ev(), ev()] }, { ...good, deadlines: [dl({ id: "e1" })] },
    { ...good, todos: [{ id: "t", title: "t", date: "2026-01-01", done: "no", doneOn: "" }] }]) {
    assert.equal(L.validateData(bad).ok, false, JSON.stringify(bad));
  }
});

test("21c: 数値入力は全角を受け、不正は拒否", () => {
  assert.equal(L.parseNumber("１２．５"), 12.5);
  assert.equal(L.parseNumber(" 100 "), 100);
  for (const s of ["", "  ", "-1", "1.25", "abc", "1e3", "Infinity", "NaN", "1,000", "0x10", "."]) {
    assert.ok(Number.isNaN(L.parseNumber(s)), s);
  }
});

test("21d: 全体量を後で減らしても基準値は有効", () => {
  const d = dl({ total: 30, done: 20, base: { date: "2026-01-05", done: 80 } });
  assert.equal(L.validateDeadline(d), null);
  const data = { ...L.emptyData(), deadlines: [d] };
  assert.deepEqual(L.validateData(data).data, data);
});

test("15b: 完了してもやることの順は変わらない", () => {
  const t = (id, date) => ({ id, title: id, date, done: false, doneOn: "" });
  const list = [t("a", "2026-01-05"), t("b", "2026-01-05"), t("c", "2026-01-02")];
  const before = L.visibleTodos(list, "2026-01-05").map((x) => x.id);
  list[0] = L.toggleTodo(list[0], "2026-01-05");
  assert.deepEqual(before, ["c", "a", "b"]);
  assert.deepEqual(L.visibleTodos(list, "2026-01-05").map((x) => x.id), before);
});

test("47: 一覧の並び順", () => {
  const events = [ev({ id: "p1", date: "2026-01-01" }), ev({ id: "f2", date: "2026-01-09" }), ev({ id: "p2", date: "2026-01-04" }),
    ev({ id: "f1", date: "2026-01-05", time: "09:00" })];
  assert.deepEqual(L.listEvents(events, "2026-01-05").map((e) => e.id), ["f1", "f2", "p2", "p1"]);
  const t = (id, date, done) => ({ id, title: id, date, done, doneOn: "" });
  const todos = [t("d1", "2026-01-01", true), t("o2", "2026-01-09", false), t("d2", "2026-01-04", true), t("o1", "2026-01-02", false)];
  assert.deepEqual(L.listTodos(todos).map((x) => x.id), ["o1", "o2", "d2", "d1"]);
});

test("48: 営業日数は数え上げと一致し、長期でも速い", () => {
  const count = (from, to) => {
    let c = 0;
    for (let n = L.toDay(from); n <= L.toDay(to); n++) if (L.isBusinessDay(L.fromDay(n))) c++;
    return c;
  };
  let seed = 1;
  const rand = (max) => (seed = (seed * 48271) % 2147483647) % max;
  const first = L.toDay("2000-01-01"), span = L.toDay("2099-12-31") - first + 1;
  const pairs = [["2000-01-01", "2099-12-31"], ["2000-01-01", "2000-01-01"], ["2099-12-31", "2099-12-31"], ["2026-01-02", "2026-01-01"]];
  for (let i = 0; i < 200; i++) {
    const a = first + rand(span);
    pairs.push([L.fromDay(a), L.fromDay(Math.min(first + span - 1, a + rand(800)))]);
  }
  for (const [a, b] of pairs) assert.equal(L.businessDays(a, b), count(a, b), `${a} ${b}`);
  const started = performance.now();
  for (let i = 0; i < 20; i++) L.plan(dl({ start: "2000-01-01", due: "2099-12-31" }), "2050-06-15");
  assert.ok(performance.now() - started < 200, `${performance.now() - started}ms`);
});

test("50: Object.hasOwnを使わない", () => {
  for (const f of ["app.js", "logic.js", "store.js"]) {
    assert.doesNotMatch(readFileSync(new URL(`../js/${f}`, import.meta.url), "utf8"), /Object\.hasOwn\b/, f);
  }
});
