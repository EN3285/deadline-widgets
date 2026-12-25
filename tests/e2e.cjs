// Playwright e2e。受入基準の[E]番号をテスト名に付ける。
const { chromium } = require("playwright");
const http = require("node:http");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const ROOT = path.join(__dirname, "..");
const PREFIX = "/deadline-widgets/";
const KEY = "deadline-widgets:v1";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };

function serve() {
  const sockets = new Set();
  const state = { overrides: {}, fail: new Set(), hang: false };
  const server = http.createServer((req, res) => {
    if (state.hang) return;
    const url = new URL(req.url, "http://x");
    let file = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : null;
    if (file === "") file = "index.html";
    if (state.fail.has(file)) { res.writeHead(503); res.end(); return; }
    const full = file === null ? null : path.join(ROOT, file);
    if (!full || !full.startsWith(ROOT) || !fs.existsSync(full)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": `${MIME[path.extname(full)] || "application/octet-stream"}; charset=utf-8`, "Cache-Control": "max-age=600" });
    res.end(state.overrides[file] ?? fs.readFileSync(full));
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({
    state,
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => { for (const s of sockets) s.destroy(); server.close(done); }),
  })));
}

const local = (s) => new Date(`${s}+09:00`);
const data = (o = {}) => ({ version: 1, events: [], todos: [], deadlines: [], ...o });
const ev = (id, title, date, time) => ({ id, title, date, time });
const td = (id, title, date, done = false, doneOn = "") => ({ id, title, date, done, doneOn });
const dl = (id, title, due, o = {}) => ({ id, title, due, start: "2026-01-05", total: 100, done: 0, unit: "件", base: null, ...o });

let browser, server, problems;
const tests = [];
const it = (name, fn) => tests.push([name, fn]);

async function open({ seed, raw, time = "2026-01-05T09:00:00", hash = "", width = 390, scheme = "light", sw = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, timezoneId: "Asia/Tokyo", locale: "ja-JP", colorScheme: scheme,
    serviceWorkers: sw ? "allow" : "block", hasTouch: true,
  });
  const watch = (page) => {
    page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    page.on("request", (r) => { if (!r.url().startsWith(server.origin)) problems.push(`external: ${r.url()}`); });
  };
  context.on("page", watch);
  const page = await context.newPage();
  await page.clock.install({ time: local(time) });
  await page.goto(server.origin + PREFIX);
  const initial = raw !== undefined ? raw : seed ? JSON.stringify(seed) : null;
  if (initial !== null) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, initial]);
    await page.reload();
  }
  if (hash) { // アイコンやリンクから直接開くのと同じく、新規の読込にする
    await page.goto("about:blank");
    await page.goto(server.origin + PREFIX + hash);
  }
  return { page, context };
}
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const json = async (page) => JSON.parse(await stored(page));
const text = (page, sel) => page.locator(sel).innerText();
// hashchangeは非同期なので表示の切替を待つ
const tab = async (page, name) => {
  await page.click(`#tabs a[data-tab="${name}"]`);
  await page.locator(`#view-${name}`).waitFor();
};
const dialogs = (page, accept) => page.on("dialog", (d) => (accept() ? d.accept() : d.dismiss()));
const hideAndShow = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

async function addDeadline(page, { title, due, start, total, done, unit }) {
  if (!(await page.locator("#deadline-box").evaluate((e) => e.open))) await page.click("#deadline-box summary");
  const f = page.locator("#deadline-form");
  await f.locator("[name=title]").fill(title);
  await f.locator("[name=due]").fill(due);
  if (start) await f.locator("[name=start]").fill(start);
  await f.locator("[name=total]").fill(total);
  if (done !== undefined) await f.locator("[name=done]").fill(done);
  if (unit !== undefined) await f.locator("[name=unit]").fill(unit);
  await f.locator("[type=submit]").click();
}

it("14: 次の予定の表示と予定なし", async () => {
  const a = await open();
  assert.match(await text(a.page, "#next"), /これからの予定はありません/);
  await a.context.close();
  for (const [events, want] of [
    [[ev("a", "朝会", "2026-01-05", "09:25")], /あと25分/],
    [[ev("a", "商談", "2026-01-05", "11:05")], /あと2時間5分/],
    [[ev("a", "出張", "2026-01-08", "")], /あと3日/],
  ]) {
    const { page, context } = await open({ seed: data({ events }) });
    assert.match((await text(page, "#next")).replace(/\n/g, ""), want);
    await context.close();
  }
});

it("12/13: 時刻経過で次の予定へ移り、終日は別行", async () => {
  const { page, context } = await open({ time: "2026-01-05T12:59:20", seed: data({ events: [ev("a", "昼会", "2026-01-05", "13:00"), ev("b", "棚卸し", "2026-01-05", ""), ev("c", "面談", "2026-01-05", "15:00")] }) });
  assert.match((await text(page, "#next")).replace(/\n/g, ""), /あと1分昼会/);
  assert.match(await text(page, "#allday"), /棚卸し/);
  await page.clock.runFor(60000);
  assert.match((await text(page, "#next")).replace(/\n/g, ""), /いま昼会/);
  await page.clock.runFor(60000);
  assert.match(await text(page, "#next"), /面談/);
  await context.close();
});

it("15: ToDoの繰越・完了・戻す", async () => {
  const { page, context } = await open({ seed: data({ todos: [td("a", "過去の宿題", "2026-01-02"), td("b", "昨日完了", "2026-01-02", true, "2026-01-04"), td("c", "未来", "2026-01-09")] }) });
  const t = await text(page, "#todos");
  assert.match(t, /過去の宿題/);
  assert.match(t, /繰越/);
  assert.doesNotMatch(t, /昨日完了|未来/);
  const btn = page.locator("#todos button");
  await btn.tap();
  assert.equal(await btn.getAttribute("aria-pressed"), "true");
  assert.equal((await json(page)).todos[0].doneOn, "2026-01-05");
  await btn.tap();
  assert.equal(await btn.getAttribute("aria-pressed"), "false");
  assert.equal((await json(page)).todos[0].done, false);
  await context.close();
});

it("16/20: 予定・ToDoの追加・編集・削除と再読込後の保持、削除キャンセル", async () => {
  const { page, context } = await open();
  let accept = false;
  dialogs(page, () => accept);
  await page.click("#event-box summary");
  await page.fill("#event-form [name=title]", "定例");
  await page.fill("#event-form [name=date]", "2026-01-02");
  await page.fill("#event-form [name=time]", "10:00");
  await page.click("#event-form [type=submit]");
  await page.click("#todo-box summary");
  await page.fill("#todo-form [name=title]", "資料作成");
  await page.fill("#todo-form [name=date]", "2026-02-01");
  await page.click("#todo-form [type=submit]");
  await page.reload();
  await page.click("#all-box summary");
  assert.match(await text(page, "#all"), /定例[\s\S]*資料作成/);
  await page.locator('#all [data-action="edit-events"]').click();
  assert.equal(await page.inputValue("#event-form [name=title]"), "定例");
  await page.fill("#event-form [name=title]", "定例会議");
  await page.click("#event-form [type=submit]");
  await page.locator('#all [data-action="edit-todos"]').click();
  await page.fill("#todo-form [name=title]", "資料の見直し");
  await page.click("#todo-form [type=submit]");
  await page.reload();
  let d = await json(page);
  assert.equal(d.events.length, 1);
  assert.equal(d.events[0].title, "定例会議");
  assert.equal(d.todos.length, 1);
  assert.equal(d.todos[0].title, "資料の見直し");
  await page.click("#all-box summary");
  await page.locator('#all [data-action="delete-events"]').click();
  assert.equal((await json(page)).events.length, 1);
  accept = true;
  await page.locator('#all [data-action="delete-events"]').click();
  await page.locator('#all [data-action="delete-todos"]').click();
  await page.reload();
  d = await json(page);
  assert.equal(d.events.length + d.todos.length, 0);
  await context.close();
});

it("17: レーダーの順序・超過・文字表示", async () => {
  const { page, context } = await open({ hash: "#radar", time: "2026-01-13T09:00:00", seed: data({ deadlines: [
    dl("a", "余裕の件", "2026-02-27"), dl("b", "完了の件", "2026-01-09", { done: 100 }),
    dl("c", "超過の件", "2026-01-09"), dl("d", "至急の件", "2026-01-14"), dl("e", "注意の件", "2026-01-20")] }) });
  const titles = await page.locator("#radar h3").allInnerTexts();
  assert.deepEqual(titles, ["超過の件", "至急の件", "注意の件", "余裕の件", "完了の件"]);
  assert.deepEqual(await page.locator("#radar .badge").allInnerTexts(), ["超過", "至急", "注意", "余裕", "完了"]);
  assert.match((await text(page, "#radar article:first-child")).replace(/\n/g, ""), /4日超過/);
  await context.close();
});

it("18/19: 締切追加がノルマと逆算に反映、進捗の入力と+/-", async () => {
  const { page, context } = await open({ hash: "#radar" });
  await addDeadline(page, { title: "報告書", due: "2026-01-09", total: "１００", unit: "ページ" });
  await tab(page, "plan");
  let t = (await text(page, "#plan")).replace(/\n/g, "");
  assert.match(t, /今日あと 20 ページ/);
  assert.match(t, /今日の目標累計 20 \/ 全体 100/);
  assert.match(t, /順調/);
  assert.equal(await page.locator("#plan [role=progressbar]").count(), 1);
  await tab(page, "today");
  assert.match((await text(page, "#norma")).replace(/\n/g, ""), /あと 20 ページ/);
  await tab(page, "plan");
  const input = page.locator("#plan input");
  const submit = page.locator("#plan [type=submit]");
  const [minus, plus] = [page.locator('#plan [data-action="minus"]'), page.locator('#plan [data-action="plus"]')];
  await minus.click();
  assert.equal((await json(page)).deadlines[0].done, 0);
  await input.fill("50"); await submit.click();
  await input.fill("5"); await input.press("Enter");
  assert.match((await text(page, "#plan")).replace(/\n/g, ""), /今日あと 15 ページ/);
  await plus.click();
  assert.equal(await input.inputValue(), "6");
  await input.fill("101"); await submit.click();
  assert.match(await text(page, "#plan .err"), /超え/);
  await input.fill("1.25"); await submit.click();
  assert.match(await text(page, "#plan .err"), /小数1桁/);
  assert.equal(await input.inputValue(), "1.25");
  assert.equal((await json(page)).deadlines[0].done, 6);
  await input.fill("100"); await submit.click();
  await plus.click();
  assert.equal((await json(page)).deadlines[0].done, 100);
  await tab(page, "today");
  assert.match(await text(page, "#norma"), /達成/);
  await context.close();
});

it("18b: 遅れの表示", async () => {
  const { page, context } = await open({ hash: "#plan", time: "2026-01-07T09:00:00", seed: data({ deadlines: [dl("a", "遅れ案件", "2026-01-09", { done: 10 })] }) });
  assert.match(await text(page, "#plan"), /遅れ/);
  await context.close();
});

it("20: 締切の編集・削除と再読込。編集のdone変更は進捗更新扱い", async () => {
  const { page, context } = await open({ hash: "#radar", seed: data({ deadlines: [dl("a", "案件", "2026-01-09", { done: 10 })] }) });
  let accept = false;
  dialogs(page, () => accept);
  await page.click('#radar [data-action="edit-deadlines"]');
  await page.fill("#deadline-form [name=done]", "30");
  await page.fill("#deadline-form [name=title]", "案件改");
  await page.click("#deadline-form [type=submit]");
  await page.reload();
  let d = (await json(page)).deadlines[0];
  assert.deepEqual([d.title, d.done, d.base], ["案件改", 30, { date: "2026-01-05", done: 10 }]);
  await page.click('#radar [data-action="delete-deadlines"]');
  assert.equal((await json(page)).deadlines.length, 1);
  accept = true;
  await page.click('#radar [data-action="delete-deadlines"]');
  await page.reload();
  assert.equal((await json(page)).deadlines.length, 0);
  await context.close();
});

it("22: 不正入力は理由を表示し入力が残り保存されない。終日で時刻なし", async () => {
  const { page, context } = await open();
  await page.click("#event-box summary");
  await page.fill("#event-form [name=title]", "   ");
  await page.fill("#event-form [name=time]", "10:00");
  await page.click("#event-form [type=submit]");
  assert.match(await text(page, "#event-form .err"), /タイトル/);
  await page.fill("#event-form [name=title]", "a".repeat(101));
  await page.click("#event-form [type=submit]");
  assert.match(await text(page, "#event-form .err"), /100文字/);
  assert.equal((await page.inputValue("#event-form [name=title]")).length, 101);
  await page.fill("#event-form [name=title]", "終日の予定");
  await page.fill("#event-form [name=time]", "");
  await page.click("#event-form [type=submit]");
  assert.match(await text(page, "#event-form .err"), /終日/);
  assert.equal(await stored(page), null);
  await page.check("#event-form [name=allday]");
  assert.equal(await page.isDisabled("#event-form [name=time]"), true);
  await page.click("#event-form [type=submit]");
  assert.equal((await json(page)).events[0].time, "");
  await tab(page, "radar");
  await addDeadline(page, { title: "x", due: "2026-01-09", start: "2026-01-10", total: "10" });
  assert.match(await text(page, "#deadline-form .err"), /開始日/);
  await addDeadline(page, { title: "x", due: "2026-01-09", start: "2026-01-05", total: "0" });
  assert.match(await text(page, "#deadline-form .err"), /全体量/);
  await addDeadline(page, { title: "x", due: "2026-01-09", total: "10", done: "11" });
  assert.match(await text(page, "#deadline-form .err"), /完了量/);
  assert.equal(await page.inputValue("#deadline-form [name=done]"), "11");
  assert.equal((await json(page)).deadlines.length, 0);
  // 過去の期限は登録でき、開始日は期限になる
  await page.reload();
  await addDeadline(page, { title: "過去", due: "2026-01-02", total: "10", done: "0" });
  assert.equal(await page.locator("#deadline-form .err").innerText(), "");
  assert.equal((await json(page)).deadlines.length, 1);
  await context.close();
});

it("23: HTML文字列は文字のまま表示", async () => {
  const x = "<img src=x onerror=alert(1)>";
  const { page, context } = await open({ seed: data({
    events: [ev("e", x, "2026-01-05", "23:00"), ev("f", x, "2026-01-05", "")], todos: [td("t", x, "2026-01-05")],
    deadlines: [dl("d", x, "2026-01-09", { unit: "<b>u</b>" })] }) });
  page.on("dialog", (d) => { problems.push("alert fired"); d.dismiss(); });
  await page.click("#all-box summary");
  for (const sel of ["#next", "#allday", "#norma", "#todos", "#all"]) assert.ok((await text(page, sel)).includes(x), sel);
  for (const name of ["radar", "plan"]) { await tab(page, name); assert.ok((await text(page, `#view-${name}`)).includes(x), name); }
  assert.equal(await page.locator("main img, main b:not(.big)").count(), 0);
  for (const f of ["js/app.js", "js/store.js", "js/logic.js", "index.html"]) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), "utf8"), /innerHTML|outerHTML|insertAdjacentHTML/);
  }
  await context.close();
});

it("24/25: 壊れたデータは変えずに表示し、バックアップから復元できる", async () => {
  for (const raw of ['{"version":1,"events":[', JSON.stringify({ ...data(), version: 2 })]) {
    const { page, context } = await open({ raw });
    let accept = false;
    dialogs(page, () => accept);
    assert.equal(await page.isVisible("#broken"), true);
    assert.equal(await page.isVisible("#main"), false);
    assert.equal(await page.inputValue("#broken-raw"), raw);
    await page.click('[data-action="copy-raw"]');
    await page.fill("#broken-restore", "{nope");
    await page.click('#broken [data-action="restore"]');
    await page.clock.runFor(60000);
    await page.reload();
    assert.equal(await stored(page), raw);
    const backup = JSON.stringify(data({ todos: [td("t", "戻った", "2026-01-05")] }));
    await page.fill("#broken-restore", backup);
    await page.click('#broken [data-action="restore"]');
    assert.equal(await stored(page), raw);
    accept = true;
    await page.click('#broken [data-action="restore"]');
    assert.equal(await page.isVisible("#main"), true);
    assert.match(await text(page, "#todos"), /戻った/);
    await context.close();
  }
});

it("26: 書き出し→全削除→復元で一致、不正・キャンセルは不変、コピー失敗で全選択", async () => {
  const seed = data({ events: [ev("e", "予定", "2026-01-06", "10:00")], todos: [td("t", "todo", "2026-01-05")], deadlines: [dl("d", "締切", "2026-01-09")] });
  const { page, context } = await open({ seed });
  let accept = false;
  dialogs(page, () => accept);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }));
  await page.click("#backup-box summary");
  await page.click('[data-action="export"]');
  await page.waitForFunction(() => { const t = document.getElementById("export-text"); return t.value && t.selectionStart === 0 && t.selectionEnd === t.value.length && document.activeElement === t; });
  const backup = await page.inputValue("#export-text");
  await page.evaluate(() => { window.__copied = null; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (s) => { window.__copied = s; } } }); });
  await page.click('[data-action="export"]');
  assert.equal(await page.evaluate(() => window.__copied), backup);
  await page.evaluate(() => localStorage.clear());
  await hideAndShow(page);
  const restore = '#backup-box [data-action="restore"]';
  await page.fill("#import-text", "{bad");
  await page.click(restore);
  assert.match(await text(page, "#msg"), /復元できません/);
  await page.fill("#import-text", backup);
  // エラー通知が出たままでも、スクロールすれば復元ボタンを押せる
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const [button, msg] = [await page.locator(restore).boundingBox(), await page.locator("#msg").boundingBox()];
  assert.ok(button.y + button.height <= msg.y, "通知が復元ボタンに重なる");
  await page.click(restore);
  assert.equal(await stored(page), null);
  accept = true;
  await page.click(restore);
  assert.deepEqual(await json(page), seed);
  await context.close();
});

it("27: 保存失敗は通知し、状態は変わらず入力が残る", async () => {
  const seed = data({ todos: [td("t", "todo", "2026-01-05")], deadlines: [dl("d", "締切", "2026-01-09")] });
  const { page, context } = await open({ seed });
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; });
  await page.click("#todos button");
  assert.match(await text(page, "#msg"), /保存できません/);
  assert.equal(await page.getAttribute("#todos button", "aria-pressed"), "false");
  await page.click("#todo-box summary");
  await page.fill("#todo-form [name=title]", "残る入力");
  await page.click("#todo-form [type=submit]");
  assert.match(await text(page, "#todo-form .err"), /保存できません/);
  assert.equal(await page.inputValue("#todo-form [name=title]"), "残る入力");
  assert.doesNotMatch(await page.locator("body").innerText(), /保存しました/);
  await tab(page, "plan");
  await page.fill("#plan input", "40");
  await page.click("#plan [type=submit]");
  assert.match(await text(page, "#plan .err"), /保存できません/);
  assert.equal(await page.inputValue("#plan input"), "40");
  assert.deepEqual(await json(page), seed);
  await context.close();
});

it("28: 2ページで順に追加しても両方残る", async () => {
  const { page, context } = await open();
  const other = await context.newPage();
  await other.goto(server.origin + PREFIX);
  for (const [p, title] of [[page, "一つ目"], [other, "二つ目"]]) {
    await p.bringToFront();
    await p.click("#todo-box summary");
    await p.fill("#todo-form [name=title]", title);
    await p.click("#todo-form [type=submit]");
  }
  assert.deepEqual((await json(page)).todos.map((t) => t.title), ["一つ目", "二つ目"]);
  await context.close();
});

it("29: 日付が変わると30秒以内と画面復帰で再計算", async () => {
  const seed = data({ deadlines: [dl("d", "締切", "2026-01-09", { done: 20, base: { date: "2026-01-05", done: 0 } })] });
  const a = await open({ seed, time: "2026-01-05T23:59:50" });
  assert.match(await text(a.page, "#norma"), /達成/);
  assert.match(await text(a.page, "#today-label"), /1月5日/);
  await a.page.clock.runFor(30000);
  assert.match(await text(a.page, "#today-label"), /1月6日/);
  assert.match((await text(a.page, "#norma")).replace(/\n/g, ""), /あと 20 件/);
  assert.equal(await a.page.inputValue("#todo-form [name=date]"), "2026-01-06");
  // タイマーが動かなくても画面復帰で更新
  await a.page.clock.setSystemTime(local("2026-01-07T08:00:00"));
  await hideAndShow(a.page);
  assert.match(await text(a.page, "#today-label"), /1月7日/);
  assert.match((await text(a.page, "#norma")).replace(/\n/g, ""), /あと 27 件/);
  await a.context.close();
});

it("30: 更新が起きても入力中の値とフォーカスが残る", async () => {
  const { page, context } = await open({ time: "2026-01-05T23:59:50", seed: data({ deadlines: [dl("d", "締切", "2026-01-09"), dl("e", "締切2", "2026-01-16")] }) });
  const check = async (sel, value) => {
    await page.fill(sel, value);
    await page.clock.runFor(31000);
    await hideAndShow(page);
    assert.equal(await page.inputValue(sel), value, sel);
    assert.equal(await page.locator(sel).evaluate((e) => e === document.activeElement), true, sel);
  };
  await page.click("#todo-box summary");
  await check("#todo-form [name=title]", "書きかけ");
  await tab(page, "radar");
  await page.click("#deadline-box summary");
  await check("#deadline-form [name=title]", "書きかけの締切");
  await tab(page, "plan");
  await check("#plan article:first-child input", "33");
  await context.close();
});

it("31: ハッシュで直接開ける・タブ切替・不明は#today", async () => {
  for (const [hash, id] of [["#today", "today"], ["#radar", "radar"], ["#plan", "plan"], ["#nope", "today"], ["#toString", "today"]]) {
    const { page, context } = await open({ hash });
    assert.equal(await page.isVisible(`#view-${id}`), true, hash);
    assert.equal(await page.locator(".view:visible").count(), 1);
    if (id === "today") assert.match(page.url(), /#today$/);
    for (const name of ["radar", "plan", "today"]) {
      await tab(page, name);
      assert.equal(await page.isVisible(`#view-${name}`), true);
    }
    await context.close();
  }
});

const long = "とても長いタイトルabcdefghijklmnopqrstuvwxyz".repeat(2).slice(0, 100);
const richSeed = data({
  events: [ev("e", long, "2026-01-05", "23:00"), ev("f", long, "2026-01-05", "")],
  todos: [td("t", long, "2026-01-02"), td("u", "w".repeat(100), "2026-01-05", true, "2026-01-05")],
  deadlines: [dl("d", long, "2026-01-09", { total: 1000000, done: 0.1, unit: "ページページペー" }),
    dl("g", "超過", "2026-01-02", { start: "2026-01-01" }), dl("h", "注意", "2026-01-14"),
    dl("i", "余裕", "2029-03-01"), dl("j", "完了", "2026-01-30", { done: 100 })],
});
async function eachScreen(page, fn) {
  for (const name of ["today", "radar", "plan"]) {
    await tab(page, name);
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
    await fn(name);
  }
}

it("32: 横スクロールなし、操作要素44px以上、入力16px以上(375/390)", async () => {
  for (const width of [375, 390]) {
    const { page, context } = await open({ seed: richSeed, width });
    await eachScreen(page, async (name) => {
      const r = await page.evaluate(() => {
        const visible = [...document.querySelectorAll("button, a, input, textarea, summary")].filter((e) => e.getClientRects().length);
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          small: visible.map((e) => { const b = e.getBoundingClientRect(); return [e.tagName, e.name || e.textContent.trim().slice(0, 10), b.width, b.height, b.right]; })
            .filter(([, , w, h, right]) => w < 44 || h < 44 || right > window.innerWidth + 0.5),
          font: visible.filter((e) => /INPUT|TEXTAREA/.test(e.tagName) && e.type !== "checkbox" && parseFloat(getComputedStyle(e).fontSize) < 16).length,
        };
      });
      assert.deepEqual(r, { overflow: 0, small: [], font: 0 }, `${name} ${width}`);
    });
    await context.close();
  }
});

it("33: ダーク/ライトで文字のコントラスト4.5:1以上", async () => {
  for (const scheme of ["dark", "light"]) {
    const { page, context } = await open({ seed: richSeed, scheme });
    await eachScreen(page, async (name) => {
      const bad = await page.evaluate(() => {
        const rgb = (s) => s.match(/[\d.]+/g).map(Number);
        const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
          .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
        const bg = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === undefined || c[3] > 0) return c; } return [255, 255, 255]; };
        return [...document.querySelectorAll("body *")].filter((e) => e.getClientRects().length &&
          ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || /INPUT|TEXTAREA/.test(e.tagName))).map((e) => {
          const [a, b] = [lum(rgb(getComputedStyle(e).color)), lum(bg(e))].sort((x, y) => y - x);
          return [e.tagName, e.textContent.slice(0, 12), Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100];
        }).filter((x) => x[2] < 4.5);
      });
      assert.deepEqual(bad, [], `${scheme} ${name}`);
    });
    await context.close();
  }
});

it("34/38/39: 配布ファイルの確認", async () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
  assert.match(read("index.html"), /viewport-fit=cover/);
  assert.match(read("css/app.css"), /safe-area-inset-top/);
  assert.match(read("css/app.css"), /safe-area-inset-bottom/);
  const sw = read("sw.js");
  const listed = [...sw.matchAll(/"([^"]+)": "[0-9a-f]{64}"/g)].map((m) => m[1]);
  const actual = ["index.html", "manifest.webmanifest", ...["css", "js", "icons"].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).map((f) => `${d}/${f}`))];
  assert.deepEqual([...listed].sort(), actual.sort());
  assert.ok(fs.existsSync(path.join(ROOT, ".nojekyll")));
  for (const s of [180, 192, 512]) {
    const b = fs.readFileSync(path.join(ROOT, `icons/icon-${s}.png`));
    assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [s, s]);
  }
  assert.match(read("index.html"), /rel="apple-touch-icon" href="icons\/icon-180\.png"/);
  const m = JSON.parse(read("manifest.webmanifest"));
  assert.equal(m.display, "standalone");
  assert.doesNotMatch(read("index.html"), /(href|src)="\//);
});

// waitForFunction は非同期の条件を待たない(Promiseが真と扱われる)ので、evaluateを繰り返す
const until = async (page, fn, arg) => {
  for (const end = Date.now() + 10000; !(await page.evaluate(fn, arg));) {
    assert.ok(Date.now() < end, `条件が成立しない: ${fn}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};
const boxTop = (page, sel) => page.locator(sel).first().evaluate((e) => Math.round(e.getBoundingClientRect().top + window.scrollY));
const tapAt = async (page, locator) => {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  return () => page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
};

it("4: 打ち間違いを直すと今日の残りが戻る", async () => {
  const { page, context } = await open({ hash: "#plan", time: "2026-01-07T09:00:00", seed: data({ deadlines: [dl("a", "案件", "2026-01-09", { done: 40 })] }) });
  const save = async (v) => { await page.fill("#plan input", v); await page.click("#plan [type=submit]"); };
  await save("4");
  await save("40");
  assert.match((await text(page, "#plan")).replace(/\n/g, ""), /今日あと 20 件/);
  await page.click('#plan [data-action="minus"]');
  await page.click('#plan [data-action="plus"]');
  assert.match(await text(page, "#plan"), /今日の目標累計 60/);
  await context.close();
});

it("15: 同じ位置を2回タップしても別のToDoは変わらない", async () => {
  const { page, context } = await open({ seed: data({ todos: [td("a", "一つ目", "2026-01-05"), td("b", "二つ目", "2026-01-05")] }) });
  const tapSame = await tapAt(page, page.locator("#todos button").first());
  await tapSame();
  await tapSame();
  assert.deepEqual((await json(page)).todos.map((t) => t.done), [false, false]);
  await tapSame();
  assert.deepEqual((await json(page)).todos.map((t) => t.done), [true, false]);
  assert.deepEqual(await page.locator("#todos .text").allInnerTexts(), ["一つ目", "二つ目"]);
  await context.close();
});

it("18: ③は完了してもカード順が変わらず、ボタンも動かない", async () => {
  const { page, context } = await open({ hash: "#plan", seed: data({ deadlines: [dl("a", "先", "2026-01-09", { done: 99 }), dl("b", "後", "2026-01-16")] }) });
  const plus = page.locator('#plan article:first-child [data-action="plus"]');
  const before = await boxTop(page, '#plan article:first-child [data-action="plus"]');
  const tapSame = await tapAt(page, plus);
  await tapSame();
  await tapSame();
  assert.deepEqual(await page.locator("#plan h3").allInnerTexts(), ["先", "後"]);
  assert.deepEqual((await json(page)).deadlines.map((d) => d.done), [100, 0]);
  assert.equal(await boxTop(page, '#plan article:first-child [data-action="plus"]'), before);
  await context.close();
});

it("44: 保存値が変わったら下書きを捨て、空欄は現在値に戻る", async () => {
  const { page, context } = await open({ hash: "#plan", seed: data({ deadlines: [dl("a", "案件", "2026-01-09", { done: 10 })] }) });
  await page.fill("#plan input", "1.25");
  await page.click("#plan [type=submit]");
  await page.fill("#plan input", "45");
  await tab(page, "radar");
  await page.click('#radar [data-action="edit-deadlines"]');
  await page.fill("#deadline-form [name=done]", "80");
  await page.click("#deadline-form [type=submit]");
  await tab(page, "plan");
  assert.equal(await page.inputValue("#plan input"), "80");
  assert.equal(await page.locator("#plan .err").innerText(), "");
  await page.fill("#plan input", "");
  await page.clock.runFor(31000);
  assert.equal(await page.inputValue("#plan input"), "", "フォーカス中は戻さない");
  await page.locator("#plan input").blur();
  assert.equal(await page.inputValue("#plan input"), "", "blurでは戻さない");
  await page.clock.runFor(31000);
  assert.equal(await page.inputValue("#plan input"), "80");
  await context.close();
});

it("45: 閉じて開くとエラーが消え、追加欄はノルマより上", async () => {
  const { page, context } = await open();
  for (const [box, form] of [["#event-box", "#event-form"], ["#todo-box", "#todo-form"], ["#deadline-box", "#deadline-form"]]) {
    if (box === "#deadline-box") await tab(page, "radar");
    await page.click(`${box} summary`);
    await page.click(`${form} [type=submit]`);
    assert.notEqual(await page.locator(`${form} .err`).innerText(), "");
    await page.click(`${box} summary`);
    await page.click(`${box} summary`);
    await page.locator(`${form} .err`).waitFor({ state: "hidden" });
    await page.click(`${box} summary`);
  }
  await tab(page, "today");
  for (const box of ["#event-box", "#todo-box"]) assert.ok((await boxTop(page, box)) < (await boxTop(page, "#norma")), box);
  await context.close();
});

it("46: 幅320で数値と単位が分断されず、通知は見出しに重ならず、終日は1件1行", async () => {
  const { page, context } = await open({ width: 320, seed: data({
    events: [ev("a", "夜間作業", "2026-01-05", "23:59"), ev("b", "棚卸し", "2026-01-05", ""), ev("c", "研修", "2026-01-05", "")],
    deadlines: [dl("d", "大量", "2026-01-09", { total: 1000000, unit: "ページページペー" }), dl("e", "開始前", "2028-02-01", { start: "2028-01-01" })] }) });
  const check = () => page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    // 1つの「数値+単位」が、単独で幅に収まるのに2行になっていないか
    split: [...document.querySelectorAll(".figure .big")].filter((b) => b.getClientRects().length).filter((b) => {
      const group = b.closest(".group");
      return !group || group.getBoundingClientRect().height > b.getBoundingClientRect().height * 1.5;
    }).map((b) => b.parentElement.textContent),
  }));
  assert.match((await text(page, "#next")).replace(/\n/g, ""), /あと14時間59分/);
  assert.equal(await page.locator("#next .group").count(), 2);
  const r = await check();
  assert.equal(r.overflow, 0);
  assert.deepEqual(r.split.filter((t) => !t.includes("ページペー")), []);
  const lines = await page.locator("#allday p").evaluateAll((ps) => ps.map((p) => [p.textContent, getComputedStyle(p).fontWeight]));
  assert.deepEqual(lines, [["終日: 棚卸し", "400"], ["終日: 研修", "400"]]);
  await tab(page, "plan");
  assert.equal((await check()).overflow, 0);
  assert.equal(await page.locator("#plan article:last-child .figure .big").count(), 0, "開始日は拡大しない");
  await tab(page, "today");
  await page.click("#todo-box summary");
  await page.fill("#todo-form [name=title]", "通知確認");
  await page.click("#todo-form [type=submit]");
  const [msg, h1, nav] = await Promise.all(["#msg", "h1", "#tabs"].map((x) => page.locator(x).boundingBox()));
  assert.ok(msg.y > h1.y + h1.height, "見出しに重なる");
  assert.ok(msg.y + msg.height <= nav.y, "下部タブに重なる");
  await context.close();
});

it("47: 一覧の並び順", async () => {
  const { page, context } = await open({ seed: data({
    events: [ev("a", "過去古", "2026-01-01", ""), ev("b", "先の予定", "2026-01-09", ""), ev("c", "過去新", "2026-01-04", ""), ev("d", "今日の予定", "2026-01-05", "")],
    todos: [td("e", "済古", "2026-01-01", true, "2026-01-01"), td("f", "未完了", "2026-01-09"), td("g", "済新", "2026-01-04", true, "2026-01-04")] }) });
  await page.click("#all-box summary");
  assert.deepEqual(await page.locator("#all h3").allInnerTexts(), ["今日の予定", "先の予定", "過去新", "過去古", "未完了", "済新", "済古"]);
  await context.close();
});

it("49: 日付が変わると触っていない日付欄だけ今日になる", async () => {
  const { page, context } = await open({ time: "2026-01-05T23:59:50" });
  await page.click("#todo-box summary");
  await page.fill("#todo-form [name=title]", "書きかけ");
  await page.click("#event-box summary");
  await page.fill("#event-form [name=title]", "予定の書きかけ");
  await page.fill("#event-form [name=date]", "2026-01-20");
  await page.clock.runFor(30000);
  assert.equal(await page.inputValue("#todo-form [name=date]"), "2026-01-06");
  assert.equal(await page.inputValue("#event-form [name=date]"), "2026-01-20");
  assert.equal(await page.inputValue("#todo-form [name=title]"), "書きかけ");
  // タイマーより先に追加ボタンが押されても今日になる
  await page.clock.setSystemTime(local("2026-01-07T08:00:00"));
  await page.click("#todo-form [type=submit]");
  assert.equal((await json(page)).todos[0].date, "2026-01-07");
  await tab(page, "radar");
  await page.click("#deadline-box summary");
  await page.fill("#deadline-form [name=due]", "2026-01-30");
  await page.fill("#deadline-form [name=title]", "締切の書きかけ");
  await page.clock.setSystemTime(local("2026-01-08T08:00:00"));
  await hideAndShow(page);
  assert.equal(await page.inputValue("#deadline-form [name=due]"), "2026-01-30");
  assert.equal(await page.inputValue("#deadline-form [name=start]"), "2026-01-08");
  await context.close();
});

it("50: app.jsが読めない時だけ起動案内が出る", async () => {
  const ok = await open();
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(await ok.page.isVisible("#boot"), false);
  await ok.context.close();
  const broken = await open({ raw: "{broken" });
  assert.equal(await broken.page.isVisible("#boot"), false);
  await broken.context.close();
  server.state.fail.add("js/app.js");
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    await page.goto(server.origin + PREFIX);
    assert.equal(await page.isVisible("#boot"), false, "3秒までは出さない");
    await page.locator("#boot").waitFor({ timeout: 6000 });
    assert.match(await text(page, "#boot"), /データは消えません/);
    await context.close();
  } finally {
    server.state.fail.clear();
  }
});

it("36/37: サブパス配信。オフライン・無応答でも即表示、更新失敗は旧版のまま、成功は開き直しで新版", async () => {
  const own = await serve();
  const main = server;
  server = own;
  try {
    const { page, context } = await open({ sw: true });
    await page.evaluate(async () => { await caches.open("other-app-v1"); });
    await until(page, async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated" && !!navigator.serviceWorker.controller);
    const version = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("deadline-widgets-")));
    const [first] = await version();
    const usable = async (p) => {
      for (const name of ["radar", "plan", "today"]) await tab(p, name);
    };
    const quickReload = async () => {
      const started = Date.now();
      await page.reload();
      await usable(page);
      await page.locator("#next h2").waitFor();
      assert.ok(Date.now() - started < 2500, `${Date.now() - started}ms`);
    };
    own.state.hang = true; // 回線無応答
    await quickReload();
    own.state.hang = false;
    await context.setOffline(true);
    await quickReload();
    await page.click("#todo-box summary");
    await page.fill("#todo-form [name=title]", "圏外で追加");
    await page.click("#todo-form [type=submit]");
    assert.match(await text(page, "#todos"), /圏外で追加/);
    await context.setOffline(false);

    // 版を上げ、1ファイルの取得に失敗させる
    const swSource = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
    const oldApp = fs.readFileSync(path.join(ROOT, "js/app.js"), "utf8");
    const newApp = oldApp + '\ndocument.title = "v2";\n';
    own.state.overrides["sw.js"] = swSource.replace(/const CACHE = "[^"]*"/, 'const CACHE = "deadline-widgets-next"')
      .replace(/("js\/app\.js": ")[0-9a-f]{64}/, `$1${createHash("sha256").update(newApp).digest("hex")}`);
    own.state.overrides["js/app.js"] = newApp;
    own.state.fail.add("js/logic.js");
    const update = () => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const done = new Promise((resolve) => reg.addEventListener("updatefound", () => {
        const worker = reg.installing;
        worker.addEventListener("statechange", () => { if (worker.state !== "installing") resolve(worker.state); });
      }, { once: true }));
      await reg.update();
      return done;
    });
    assert.equal(await update(), "redundant");
    own.state.hang = true;
    await quickReload();
    assert.equal(await page.title(), "締切ウィジェット");
    own.state.hang = false;

    own.state.fail.clear();
    // CDNに古いファイルが残っている状態(内容ハッシュが不一致)
    own.state.overrides["js/app.js"] = oldApp;
    assert.equal(await update(), "redundant");
    await page.reload();
    await page.locator("#next h2").waitFor();
    assert.equal(await page.title(), "締切ウィジェット");
    // 改行がCRLFに変換されて配信されても、同じ内容とみなす
    own.state.overrides["js/app.js"] = newApp.replace(/\n/g, "\r\n");
    assert.equal(await update(), "installed");
    await page.reload();
    await page.locator("#next h2").waitFor();
    assert.equal(await page.title(), "締切ウィジェット", "開いたままでは切り替えない");
    await page.close(); // アプリを閉じる
    await new Promise((r) => setTimeout(r, 500));
    own.state.hang = true; // 新版もキャッシュだけで動く
    const next = await context.newPage();
    await next.goto(own.origin + PREFIX + "#radar");
    await next.locator("#view-radar").waitFor();
    await next.waitForFunction(() => document.title === "v2");
    await until(next, async () => !(await caches.keys()).some((k) => k !== "deadline-widgets-next" && k.startsWith("deadline-widgets-")));
    const keys = await next.evaluate(() => caches.keys());
    assert.ok(keys.includes("other-app-v1") && !keys.includes(first), keys.join());
    assert.match(await next.locator("#view-today").textContent(), /圏外で追加/);
    await context.close();
  } finally {
    server = main;
    await own.close();
  }
});

(async () => {
  browser = await chromium.launch();
  server = await serve();
  let failed = 0;
  const only = process.argv[2];
  for (const [name, fn] of tests.filter(([n]) => !only || n.startsWith(only))) {
    problems = [];
    try {
      await fn();
      if (/^(36|50)/.test(name)) problems = problems.filter((p) => !/Failed to load resource|503|Service ?Worker|ServiceWorker/i.test(p));
      assert.deepEqual(problems, []); // 35: コンソールエラー・外部通信なし
      console.log(`ok   ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}\n${e.stack.split("\n").slice(0, 25).join("\n")}\n${problems.join("\n")}`);
      for (const c of browser.contexts()) await c.close();
    }
  }
  console.log(`\n${tests.length} tests, ${failed} failed`);
  await server.close();
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
