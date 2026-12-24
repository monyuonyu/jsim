# jsim

物流・生産の流れを試せる、日本語の離散事象シミュレーター（FlexSim のようなもの）を目指して作っている。
土台は [JaamSim](https://github.com/jaamsim/jaamsim)（Java、Apache-2.0）。これを TypeScript に全部移し、
ブラウザと Electron（Windows・Linux のアプリ）で動かす。

## 今の状態（2026-12-22）

- **計算の部分は移し終え、いまは本家の先へ進めている。** 約 400 ファイル・8 万行。
- **本家との答え合わせ**: JaamSim の例題 91 個を、最後の出力だけでなく、途中の事象の順番まで 1 件ずつ突き合わせている（`docs/VERIFY.md`）。
- **画面**: 自作の描画エンジン（プリンエンジン。WebGL2、外部のライブラリなし。`vendor/` に組み立て済みの包みを置いている）で 3D 表示する。モデルの中を歩くこともできる。
- **本家と違う作りにした所**: 事象の待ち行列（途中の取り消しも O(log n)）、ベータ分布の乱数（計算の無駄を省いた）。どちらも結果は本家と同じ。
- **AI に頼む**: 画面の下の欄か「AI」ボタン（Ctrl+K）で、モデルを作る・直す・流して説明するを頼める。1 回の依頼は「元に戻す」1 回で戻る。アプリ版は自分の API キー、claude.ai のアーティファクトでは見ている人の Claude を使う。
- **実験**: 乱数を変えて何回も流し、平均と 95% 信頼区間を出す。設定を変えた案も比べられる。Web Worker で CPU のコアに分けて流す（結果は、何並列でも 1 ビットも変わらない）。
- **報告書**: 「ダッシュボード」のボタン 1 つで、出来高・詰まっている所とその直し方・3D の絵・待ちの動きを 1 枚の HTML にまとめて保存する。計算は裏で進み、画面のモデルはそのまま。
- **3D データの取り込み**: STEP・IGES・BREP・STL・OBJ・glTF を、設備として置くか、部品の見た目にする。glTF（glb）は、貼ってある絵（色・凹凸・ざらつき・光る模様・金属）ごと取り込む。形は .cfg の中に入るので、ファイル 1 つで渡せる。
- 画面の言葉は最初から日本語（多言語にできる。`src/jaamsim/i18n`）。用語は `docs/glossary-ja.md`（案）。

## ダウンロード

**まだ作りかけで、正式なリリースはありません。** 画面つきの試用版（プレリリース。Windows のインストーラーと Linux の AppImage）を [Releases](https://github.com/monyuonyu/jsim/releases) に置いています。画面や機能は変わることがあります。

## 動かし方（今できること）

Node.js 22 以降が要る。

```sh
npm install
npm test                                            # 試験
npm run verify -- --models 例題のフォルダ              # 本家の例題 91 個と答え合わせ（Java は要らない）
node --import tsx tools/run-model.ts test/models/m1.cfg   # モデル（.cfg）を最後まで流し、結果の出力を表示する
```

JaamSim の `.cfg` ファイルがそのまま読める。部品の定義（`autoload.cfg` など）とアイコンは `resources/` に同梱している
（別の場所のものを使うときは、環境変数 `JAAMSIM_RES` でそのフォルダを指す）。

## コマンドで使う

画面を開かずに、作る・直す・調べる・流す・比べる・絵にする・報告書にする（22 の命令。`docs/CLI.md`）。

```sh
npm link
jsim new 行.cfg --sample basic
jsim why 行.cfg          # どこが詰まるか・なぜか・どう直すか
jsim exp 行.cfg --vary プロセッサ1.ServiceTime.Mode=8,10,12
jsim render 行.cfg       # 3D の絵を撮る
```

入れたアプリからも使える（Node.js もブラウザも要らない）。

```sh
# Linux: AppImage に、そのまま命令を付ける
./jsim-*.AppImage run 行.cfg
# Windows: 入れた場所の bin\jsim（下は、ふつうに入れた時の場所）
"%LOCALAPPDATA%\Programs\jsim\bin\jsim" run 行.cfg
```

## 作り方の約束

`docs/PORTING.md` にまとめた（Java の 1 ファイル → TypeScript の 1 ファイル、名前は Java と同じ、
数の文字列化は Java と同じ結果になるようにする、など）。
Java 版と結果を比べる道具は `tools/verify/`（使い方と結果は `docs/VERIFY.md`）。前の道具は `ref/` と `tools/cmp-examples.sh`。

## ライセンス

Apache License 2.0（`LICENSE`）。JaamSim の著作権表示は `NOTICE` と各ファイルの先頭に残している。

## 送る情報

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

- AI チャットは、同梱の Claude Agent SDK（claude）で動く。利用者が自分の Anthropic の API キーを入れて依頼を送った時だけ、依頼の文と、AI が道具で読んだモデルの内容を Anthropic の API（api.anthropic.com）に送る。扱いは [Anthropic のプライバシーポリシー](https://www.anthropic.com/legal/privacy)による
- AI チャットを使わなければ、何も送らない。更新の確認などの通信もしない
- API キーは、この PC の利用者のデータの場所に、OS の鍵の仕組みで暗号にして置く（「API キー…」から消せる）

## 使っている部品のライセンス

- STEP・IGES・BREP の読み込み: [occt-import-js](https://github.com/kovacsv/occt-import-js)（LGPL-2.1。中身の Open CASCADE Technology は LGPL-2.1 と例外条項）。変えずに、別の WebAssembly のファイルとして読み込んでいる。ライセンスの文は `app/public/licenses/` に入れてあり、アプリにも同梱される。
