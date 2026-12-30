**日本語** | [English](README.en.md) | [简体中文](README.zh-CN.md)

# jsim

物流や生産の流れを、作って・流して・どこが詰まるかを確かめる、日本語の離散事象シミュレーター。
[JaamSim](https://github.com/jaamsim/jaamsim)（Java）を TypeScript に全部移し、その先へ進めている。

- **置いて、つないで、流す。** ソース・キュー・プロセッサ・コンベヤを 3D の床に並べると、そのまま動く
- **どこが詰まるかを言葉で言う。** 一番忙しい設備と、量が増えたら先に詰まる所、直し方を出す
- **1 枚の報告書になる。** ボタン 1 つで、出来高・3D の絵・待ちの動きを HTML にまとめる
- **案を比べる。** 乱数を変えて何回も流し、平均と 95% 信頼区間で比べる
- **コマンドだけでも使える。** 画面を開かずに、作る・直す・流す・比べる・絵にする（22 の命令）
- **本家と同じ答えが出る。** 例題 91 個すべてで、最後の結果も、途中の事象 2 億 2 千万件の順番も一致した（[記録](docs/VERIFY.md)）

![倉庫の見本を流しているところ。待ちの数が、置き場の横に出る](docs/images/app.jpg)

**→ [ダウンロード](#ダウンロード)（Windows・Linux の試用版）**

**まだ作りかけ**で、正式な版は出していない。画面や機能は変わることがある。

A discrete-event simulator for logistics and production lines, Japanese-first: JaamSim ported to
TypeScript, with its own 3D view, one-click reports and a full command line. → [English](README.en.md)

## できること

画面
- FlexSim に近い配置。左から部品を置き、A キーを押しながらドラッグでつなぐ。元に戻す・コピー・右クリックの操作
- 3D は自作の描画エンジン（WebGL2、外部のライブラリなし）。影や照り返し、朝・昼・夕方の明るさ。モデルの中を歩いて見られる
- ダッシュボード: 設備の時間の使い方、待ちの数の動き、平均の滞在時間
- 3D データ（STEP・IGES・BREP・STL・OBJ・glTF）を、設備や部品の見た目に使える。形は模型のファイル 1 つに入る
- AI に頼む: モデルを作る・直す・流して説明する。1 回の依頼は「元に戻す」1 回で戻る（自分の API キーが要る）
- 言葉は日本語と英語

計算
- JaamSim の `.cfg` がそのまま読める
- 実験は CPU のコアに分けて流す。何並列でも、結果は 1 ビットも変わらない
- 本家と違う作りにした所（事象の待ち行列・ベータ分布の乱数）も、結果は本家と同じ

<p>
<img src="docs/images/report.jpg" width="400" alt="ボタン 1 つで作った報告書">
<img src="docs/images/render.jpg" width="430" alt="コマンドで撮った 3D の絵">
</p>

左: 報告書。右: `jsim render` で撮った絵。

## ダウンロード

[Releases](https://github.com/monyuonyu/jsim/releases) に、画面つきの試用版（プレリリース）がある。

- Windows: `jsim-<版>-setup.exe`。署名が無いので、止められたら「詳細情報」→「実行」
- Linux: `jsim-<版>.AppImage`。実行権限を付けて起動。FUSE の無い所では `--appimage-extract` で展開して `squashfs-root/AppRun`

## コマンドで使う

```sh
jsim new 行.cfg --sample basic
jsim why 行.cfg          # どこが詰まるか・なぜか・どう直すか
jsim exp 行.cfg --vary プロセッサ1.ServiceTime.Mode=8,10,12
jsim render 行.cfg       # 3D の絵を撮る
jsim report 行.cfg       # 人に見せる報告書にする
```

入れたアプリから使うなら、Node.js もブラウザも要らない。

```sh
./jsim-*.AppImage run 行.cfg                          # Linux
"%LOCALAPPDATA%\Programs\jsim\bin\jsim" run 行.cfg    # Windows（ふつうに入れた時の場所）
```

ソースからなら `npm install` と `npm link` で `jsim` が使える。全部の命令は [docs/CLI.md](docs/CLI.md)。どの命令も `--json` で機械が読む形になる。

## 今の限界

- 作りかけの試用版。配っているのは Windows（x64）と Linux（x86_64）だけ
- 配布物に署名が無い
- FlexSim の部品や機能が全部あるわけではない

## ソースから動かす

Node.js 22 以降が要る。

```sh
npm install
npm test                                            # 試験
npm run verify -- --models 例題のフォルダ              # 本家の例題 91 個と答え合わせ（Java は要らない）
node --import tsx tools/run-model.ts test/models/m1.cfg   # モデル（.cfg）を最後まで流し、結果の出力を表示する
```

JaamSim の `.cfg` ファイルがそのまま読める。部品の定義（`autoload.cfg` など）とアイコンは `resources/` に同梱している
（別の場所のものを使うときは、環境変数 `JAAMSIM_RES` でそのフォルダを指す）。

## 作り方の約束

`docs/PORTING.md` にまとめた（Java の 1 ファイル → TypeScript の 1 ファイル、名前は Java と同じ、
数の文字列化は Java と同じ結果になるようにする、など）。
Java 版と結果を比べる道具は `tools/verify/`（使い方と結果は `docs/VERIFY.md`）。前の道具は `ref/` と `tools/cmp-examples.sh`。

## ライセンス

Apache License 2.0（`LICENSE`）。JaamSim の著作権表示は `NOTICE` と各ファイルの先頭に残している。
JaamSim・FlexSim とは関係がない。

## 送る情報

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

- AI チャットは、同梱の Claude Agent SDK（claude）で動く。利用者が自分の Anthropic の API キーを入れて依頼を送った時だけ、依頼の文と、AI が道具で読んだモデルの内容を Anthropic の API（api.anthropic.com）に送る。扱いは [Anthropic のプライバシーポリシー](https://www.anthropic.com/legal/privacy)による
- AI チャットを使わなければ、何も送らない。更新の確認などの通信もしない
- API キーは、この PC の利用者のデータの場所に、OS の鍵の仕組みで暗号にして置く（「API キー…」から消せる）

## 使っている部品のライセンス

- STEP・IGES・BREP の読み込み: [occt-import-js](https://github.com/kovacsv/occt-import-js)（LGPL-2.1。中身の Open CASCADE Technology は LGPL-2.1 と例外条項）。変えずに、別の WebAssembly のファイルとして読み込んでいる。ライセンスの文は `app/public/licenses/` に入れてあり、アプリにも同梱される。
