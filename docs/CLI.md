# コマンドの jsim

画面を開かずに、モデルを作る・直す・調べる・流す・比べる・絵にする。計算も部品の定義も画面と同じ物を使うので、結果も同じになる。

```sh
npm install
npm link            # どこからでも「jsim」で呼べるようにする（しない時は node bin/jsim.mjs …）
jsim --help         # 命令の一覧
jsim run --help     # 命令ごとの詳しい説明
```

元のファイルが新しくなっていれば、次に呼んだ時に自分で組み立て直す。

入れたアプリからも使える（Node.js もブラウザも要らない）。

```sh
# Linux: AppImage に、そのまま命令を付ける
./jsim-*.AppImage run 行.cfg
# Windows: 入れた場所の bin\jsim（下は、ふつうに入れた時の場所）
"%LOCALAPPDATA%\Programs\jsim\bin\jsim" run 行.cfg
```

絵（`render`・`report`）は、入れたアプリではアプリ自身が、窓を出さずに描く。画面や GPU の無いサーバーでもよい（GPU があれば使う。`JSIM_SOFT_GL=1` で使わない）。

## 行を 1 本作って、詰まりを直す

```sh
jsim new 行.cfg
jsim add 行.cfg source    入荷   --at 0,0 --set "InterArrivalTime=exp 60 s"
jsim add 行.cfg queue     置き場 --from 入荷
jsim add 行.cfg processor 検品   --from 置き場 --set "ServiceTime=tri 40 60 90 s"
jsim add 行.cfg sink      出荷   --from 検品
jsim check 行.cfg                       # 流す前の検査
jsim why   行.cfg                       # どこが詰まるか・なぜか・どう直すか
jsim exp   行.cfg --vary 検品.ServiceTime.Mode=30,45,60 --reps 20   # 案を比べる
jsim render 行.cfg iso,top -o 行.png    # 絵にする
jsim report 行.cfg                      # 人に見せる報告書（1 枚の HTML）にする
jsim open  行.cfg                       # 画面で開く
```

## 命令

| すること | 命令 |
|---|---|
| 作る・見る | `new`　`info`　`get`　`types`　`diff` |
| 直す | `add`　`set`　`connect`　`disconnect`　`move`　`rename`　`rm`　`edit`　`import` |
| 調べる | `check`　`run`　`why`　`timeline`　`exp` |
| 目で見る・見せる | `render`　`report`　`open` |

- 時間の欄は `10 s`・`exp 6 s`・`tri 8 10 14 s`・`uniform 5 9 min` のように書く。式や別の部品の値は、.cfg の `{ }` の中と同じ書き方。
- 直す命令は、`-o` で別のファイルに書き、`--dry-run` で書かずに試せる。上書きする前の中身は `モデル.cfg.bak` に残る。
- `report` には、出来高・分かったことと直し方・3D の絵・設備の時間の使い方・待ちの動き・部品ごとの表が入る。1 つのファイルだけで開け、印刷もできる。
- `edit` は、いくつもの直しを 1 回でする。どれかが誤りなら、何も書かない。`-` で標準入力から読む。

## ほかの道具から使う

`--json` を付けると、機械が読む形で出す。終了コードは次のとおり。

| 終了コード | 意味 |
|---|---|
| 0 | よし |
| 1 | 直す所がある（`check` の誤り、`diff` の違い）・モデルの誤り |
| 2 | 使い方の誤り |
| 3 | 流している途中の誤り |
| 4 | ファイルの読み書き |

試験は `test/cli.test.ts`（別のプロセスとして動かして確かめる）と、`tools/package-test.mjs`（組み立てたアプリを、入れた人と同じ呼び方で）。
