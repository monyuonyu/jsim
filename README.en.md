[日本語](README.md) | **English** | [简体中文](README.zh-CN.md)

# jsim

Build a logistics or production line, run it, and see where it jams. A simulator with screens in Japanese and English.

![The warehouse sample running](docs/images/app.jpg)

- Place parts and connect them, and they start to move
- It says in words where it jams and how to fix it
- One button makes a [report](docs/images/report.jpg)
- Works from the command line alone

It's [JaamSim](https://github.com/jaamsim/jaamsim) ported to TypeScript, with the same answers in all 91 of its examples.

## Use it

[Download a preview](https://github.com/monyuonyu/jsim/releases) (Windows, Linux). It's unfinished, and there's no stable release yet.

```sh
jsim new line.cfg --sample basic
jsim why line.cfg       # where it jams
jsim render line.cfg    # a 3D picture
```

[More about it](docs/guide.en.md) · [All commands](docs/CLI.md) (Japanese)

Apache License 2.0. Not affiliated with JaamSim or FlexSim.
