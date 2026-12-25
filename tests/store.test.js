import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore, KEY } from "../js/store.js";

function mem(init) {
  const m = new Map(init === undefined ? [] : [[KEY, init]]);
  return {
    m, fail: false,
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { if (this.fail) throw new Error("QuotaExceededError"); m.set(k, String(v)); },
  };
}
const addEvent = (id) => (d) => { d.events.push({ id, title: id, date: "2026-01-05", time: "" }); };

test("空の保存領域は空データ", () => {
  const r = createStore(mem()).load();
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { version: 1, events: [], todos: [], deadlines: [] });
});

test("変更は最新を読んでから適用する", () => {
  const s = mem();
  const a = createStore(s), b = createStore(s);
  a.load(); b.load();
  a.mutate(addEvent("a"));
  b.mutate(addEvent("b"));
  assert.deepEqual(a.load().data.events.map((e) => e.id), ["a", "b"]);
});

test("壊れたデータは上書きしない", () => {
  for (const raw of ["{oops", '{"version":2,"events":[],"todos":[],"deadlines":[]}', "", "null"]) {
    const s = mem(raw);
    const st = createStore(s);
    const r = st.load();
    assert.equal(r.ok, false);
    assert.equal(r.raw, raw);
    assert.equal(st.mutate(addEvent("a")).ok, false);
    assert.equal(s.m.get(KEY), raw);
  }
});

test("保存失敗と検証エラーでは何も変わらない", () => {
  const s = mem();
  const st = createStore(s);
  st.mutate(addEvent("a"));
  const before = s.m.get(KEY);
  s.fail = true;
  assert.equal(st.mutate(addEvent("b")).ok, false);
  s.fail = false;
  assert.equal(st.mutate((d) => { d.events[0].title = " "; }).ok, false);
  assert.equal(st.mutate(() => { throw new Error("項目がありません"); }).error, "項目がありません");
  assert.equal(s.m.get(KEY), before);
});

test("getItemの例外は結果として返す", () => {
  const r = createStore({ getItem() { throw new Error("SecurityError"); }, setItem() {} }).load();
  assert.equal(r.ok, false);
  assert.match(r.error, /SecurityError/);
});

test("復元は全置換、不正なら不変、壊れた状態からも可能", () => {
  const s = mem();
  const st = createStore(s);
  st.mutate(addEvent("a"));
  const text = st.exportText().text;
  st.mutate(addEvent("b"));
  const before = s.m.get(KEY);
  assert.equal(st.parseBackup("{bad").ok, false);
  assert.equal(st.restore('{"version":1}').ok, false);
  assert.equal(s.m.get(KEY), before);
  assert.equal(st.restore(text).ok, true);
  assert.deepEqual(st.load().data.events.map((e) => e.id), ["a"]);
  s.m.set(KEY, "{broken");
  assert.equal(st.restore(text).ok, true);
  assert.equal(st.load().ok, true);
});
