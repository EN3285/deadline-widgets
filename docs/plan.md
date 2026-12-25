# 締切ウィジェット 設計・実装計画

依頼: 「スマホで使える最高峰の便利ウィジェット3個。総合管理・作成者・点検者のサブエージェント体制。確実にバグなく動作」
回答: iPhone / タップで開くミニアプリ / 仕事の予定・締切管理 / GitHub Pages(承認済み)

## Approaches
A GitHub Pages PWA(採用: オフライン可・端末内保存) / B Claude非公開ページ(要ログイン・圏外不可) / 単体HTML(iPhoneで実行できず除外)

## 構成 (ビルドなし・実行時依存なし・相対パスのみ)
index.html, css/app.css, js/logic.js(純粋関数,DOM/Date.now非依存), js/holidays.js, js/store.js, js/app.js,
sw.js(network-first, 失敗時キャッシュ), manifest.webmanifest, icons/(180,192,512 PNG), .nojekyll, README.md(日本語),
package.json("type":"module"), tests/logic.test.js(node --test), tests/e2e.cjs(Playwright, 390x844)
アイコン1つ・下部タブ3画面(iOSのホーム画面アプリは保存領域が分離するため)。URL #today #radar #plan。

## データ (localStorage key "deadline-widgets:v1")
{version:1, events:[{id,title,date,time}], todos:[{id,title,date,done,doneOn}],
 deadlines:[{id,title,due,start,total,done,unit,base:{date,done}|null}]}
date/due/start="YYYY-MM-DD"(ローカル日付。new Date("YYYY-MM-DD")禁止、日数差はDate.UTC)、time="HH:MM"または""(終日)
total>0, 0<=done, 有限数のみ。titleは前後空白除去後1文字以上。

## ルール
- 営業日 = 土日でも日本の祝日でもない日。祝日は npm の @holiday-jp/holiday_jp から2026〜2028年分を生成しjs/holidays.jsに固定。範囲外の年を計算に含む時は「祝日未対応の期間を含む」と表示。
- 残り営業日 = [今日, 期限] の営業日数(両端含む)。暦日残り = 期限-今日。
- 逆算: base = base.date==今日 ならbase.done、それ以外は現在のdone。進捗更新時、base.date!=今日なら base={date:今日, done:更新前done}。
  W=[max(今日,start),期限]の営業日数。今日が営業日かつstart<=今日なら quota=ceil((total-base)/W)、休日/開始前なら0。
  W==0 または期限超過なら quota=total-base。target=min(total,base+quota)。今日の残り=max(0,target-done)。
  total,doneが整数なら整数切上げ、そうでなければ小数1桁切上げ(浮動小数誤差で1段多く切り上げないこと)。
- 状態: done(done>=total) / overdue(期限<今日) / behind(done < total*[start,昨日]の営業日数/[start,期限]の営業日数, 分母0なら判定しない) / ontrack
  画面では behind を「遅れ」と表示。
- ① 今日: 次の予定 = 現在以降で最も早い予定(終日は当日中有効、同日内では先頭)。「あとN分」「あとN時間M分」「あとN日」(分は切上げ)。
  やること = 未完了でdate<=今日(繰越) + 今日完了したもの。1タップで完了/戻す。今日のノルマ(③)も表示。
- ② レーダー: 期限順、完了は末尾。超過/残り営業日<=3 赤、<=7 黄、他 緑。超過は「N日超過」。色だけでなく文字でも示す。
- ③ 逆算: 締切ごとに今日の目標累計・今日の残り・状態・進捗バー。進捗は数値入力と+/-で更新。
- 締切は一度登録すれば②③に反映。予定・ToDo・締切は追加・編集・削除(削除は確認)。
- バックアップ: JSONをtextareaに書き出し+コピー / 貼り付けて復元(形式検証、上書き確認、不正なら既存データ不変)。
- 保存データが壊れている時は上書きせず、エラーと生データを表示。保存失敗(容量等)は画面に通知。

## 画面/品質
ユーザー入力は textContent のみ(innerHTML禁止)。ダークモード対応。safe-area対応。入力欄font-size>=16px。タップ領域>=44px。
画面復帰(visibilitychange)と30秒ごとに表示更新(日付跨ぎ対応)。入力中のフォームは消さない。外部通信なし。

## Review Focus(テスト必須)
日付跨ぎ後のノルマ再計算 / 期限が土日祝(W==0) / 小数の切上げ誤差 / 壊れた保存データ・不正な復元JSON / タイトルにHTML文字列

## 作業順
1 logic+holidays(テスト先行) 2 store(テスト先行) 3 UI 4 PWA・README 5 e2e  (各段階でcommit)
