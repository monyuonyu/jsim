[日本語](README.md) | [English](README.en.md) | **简体中文**

# jsim

搭建物流或生产流程，运行它，看看哪里会堵塞。界面为日语和英语。

![仓库示例运行中](docs/images/app.jpg)

- 摆放部件并连接，就能直接动起来
- 用文字说明哪里会堵、怎样改进
- 一键生成[报告](docs/images/report.jpg)
- 只用命令行也可以

由 [JaamSim](https://github.com/jaamsim/jaamsim) 移植到 TypeScript 而来，91 个示例的结果与原版全部一致。

## 使用

[下载预览版](https://github.com/monyuonyu/jsim/releases)（Windows、Linux）。仍在开发中，尚无正式版。

```sh
jsim new line.cfg --sample basic
jsim why line.cfg       # 哪里会堵
jsim render line.cfg    # 生成 3D 图
```

[详细说明](docs/guide.zh-CN.md)·[全部命令](docs/CLI.md)（日语）

Apache License 2.0。与 JaamSim、FlexSim 无关。
