// 保存層。保存領域(localStorage互換)は引数で受け取る。
import { emptyData, validateData } from "./logic.js";

export const KEY = "deadline-widgets:v1";

function parse(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return { ok: false, error: "JSONとして読み取れません" }; }
  return validateData(obj);
}

export function createStore(storage) {
  function load() {
    let raw;
    try { raw = storage.getItem(KEY); } catch (e) {
      return { ok: false, error: `保存領域を読み込めません: ${e.message}`, raw: "" };
    }
    if (raw === null) return { ok: true, data: emptyData() };
    const r = parse(raw);
    return r.ok ? r : { ok: false, error: r.error, raw };
  }

  function write(data) {
    try {
      storage.setItem(KEY, JSON.stringify(data));
    } catch (e) {
      return { ok: false, error: `保存できませんでした(空き容量や設定を確認してください): ${e.message}` };
    }
    return { ok: true, data };
  }

  // 毎回最新を読んでから変更を適用して書く
  function mutate(change) {
    const current = load();
    if (!current.ok) return { ok: false, error: "保存データが壊れているため変更できません" };
    try { change(current.data); } catch (e) { return { ok: false, error: e.message }; }
    const checked = validateData(current.data);
    return checked.ok ? write(checked.data) : checked;
  }

  function exportText() {
    const r = load();
    return r.ok ? { ok: true, text: JSON.stringify(r.data) } : { ok: false, error: r.error };
  }

  function restore(text) {
    const r = parse(text);
    return r.ok ? write(r.data) : r;
  }

  return { load, mutate, exportText, parseBackup: parse, restore };
}
