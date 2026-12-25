// Playwright e2e。受入基準の[E]番号をテスト名に付ける。
const { chromium } = require("playwright");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const ROOT = path.join(__dirname, "..");
const PREFIX = "/deadline-widgets/";
const KEY = "deadline-widgets:v1";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };

function serve() {
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    let file = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : null;
    if (file === "") file = "index.html";
    const full = file === null ? null : path.join(ROOT, file);
    if (!full || !full.startsWith(ROOT) || !fs.existsSync(full)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": `${MIME[path.extname(full)] || "application/octet-stream"}; charset=utf-8`, "Cache-Control": "max-age=600" });
    res.end(fs.readFileSync(full));
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({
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
  const listed = [...sw.match(/const FILES = \[([\s\S]*?)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((f) => f !== "./");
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

it("36/37: サブパス配信でオフライン再読込でも3画面が使える。他接頭辞のキャッシュは残る", async () => {
  const own = await serve();
  const main = server;
  server = own;
  try {
    const { page, context } = await open({ sw: true });
    await page.evaluate(async () => { await caches.open("other-app-v1"); await caches.open("deadline-widgets-old"); });
    await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); });
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(async () => {
      const keys = await caches.keys();
      return !keys.includes("deadline-widgets-old") && keys.includes("other-app-v1") && !!navigator.serviceWorker.controller;
    });
    await own.close(); // サーバ停止 + オフライン
    await context.setOffline(true);
    await page.reload();
    for (const name of ["radar", "plan", "today"]) {
      await tab(page, name);
      assert.equal(await page.isVisible(`#view-${name}`), true);
    }
    await page.click("#todo-box summary");
    await page.fill("#todo-form [name=title]", "圏外で追加");
    await page.click("#todo-form [type=submit]");
    assert.match(await text(page, "#todos"), /圏外で追加/);
    await page.goto(own.origin + PREFIX + "#radar");
    await page.reload();
    await page.locator("#view-radar").waitFor();
    await context.close();
  } finally {
    server = main;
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
