**日本語** | [English](README.en.md) | [简体中文](README.zh-CN.md)

# jsim

物流や生産の流れを、作って・流して・どこが詰まるかを確かめるシミュレーター。画面は日本語。

![倉庫の見本を流しているところ](docs/images/app.jpg)

- 部品を並べてつなぐと、そのまま動く
- どこが詰まるか、どう直すかを言葉で言う
- ボタン 1 つで [報告書](docs/images/report.jpg) になる
- コマンドだけでも使える

[JaamSim](https://github.com/jaamsim/jaamsim) を TypeScript に移したもので、例題 91 個すべてで本家と同じ答えになる。

## 使う

[試用版をダウンロード](https://github.com/monyuonyu/jsim/releases)（Windows・Linux）。まだ作りかけで、正式な版は無い。

```sh
jsim new 行.cfg --sample basic
jsim why 行.cfg       # どこが詰まるか
jsim render 行.cfg    # 3D の絵にする
```

[くわしい説明](docs/guide.md)・[コマンドの一覧](docs/CLI.md)

Apache License 2.0。JaamSim・FlexSim とは関係がない。
