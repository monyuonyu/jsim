[日本語](README.md) | [English](README.en.md) | **简体中文**

# jsim

搭建物流或生产流程，运行它，看看哪里会堵塞：一款以日语为主的离散事件仿真器。
我们把 [JaamSim](https://github.com/jaamsim/jaamsim)（Java）全部移植到了 TypeScript，并在此基础上继续开发。

- **放置、连接、运行。** 把源、队列、处理器和传送带摆在 3D 地面上，就能直接动起来
- **用文字告诉您哪里会堵。** 指出最忙的设备、负荷增加时最先堵塞的地方，以及改进方法
- **一页报告。** 按一下按钮，就把产量、3D 图和排队变化汇总成一个 HTML 文件
- **比较方案。** 更换随机数多次运行，用平均值和 95% 置信区间进行比较
- **只用命令行也可以。** 不打开窗口就能创建、修改、运行、比较和出图（22 个命令）
- **与原版结果相同。** 91 个示例的最终结果全部一致，途中 2.25 亿个事件的顺序也一致（[记录，日语](docs/VERIFY.md)）

![仓库示例运行中，各队列的长度显示在旁边](docs/images/app.jpg)

**→ [下载](#下载)（Windows、Linux 预览版）**

**仍在开发中**，尚无正式版，界面和功能可能会改变。`docs/` 中的文档为日语。

## 功能

界面
- 布局接近 FlexSim：从左侧拖入部件，按住 A 键拖动即可连接。支持撤销、复制和右键菜单
- 3D 采用自制渲染引擎（WebGL2，无外部库）：阴影、反射、早中晚的光线，还可以在模型中行走
- 仪表板：设备的时间分配、队列变化、平均停留时间
- STEP、IGES、BREP、STL、OBJ、glTF 文件可用作设备或物品的外观，形状保存在同一个模型文件中
- 可以让 AI 创建、修改或运行并说明模型。一次请求只需撤销一次（需要您自己的 API 密钥）
- 界面语言：日语和英语

仿真
- 可直接读取 JaamSim 的 `.cfg` 文件
- 实验会利用所有 CPU 核心。无论并行多少，结果逐位相同

<p>
<img src="docs/images/report.jpg" width="400" alt="一键生成的报告">
<img src="docs/images/render.jpg" width="430" alt="用命令行生成的 3D 图">
</p>

左：报告。右：用 `jsim render` 生成的图。

## 下载

预览版在 [Releases](https://github.com/monyuonyu/jsim/releases)。

- Windows：`jsim-<版本>-setup.exe`。没有签名，如被拦截请选择“更多信息”→“仍要运行”
- Linux：`jsim-<版本>.AppImage`。赋予执行权限后运行。没有 FUSE 时，用 `--appimage-extract` 解压并运行 `squashfs-root/AppRun`

## 命令行

```sh
jsim new line.cfg --sample basic
jsim why line.cfg          # 哪里会堵、为什么、怎样改进
jsim render line.cfg       # 生成 3D 图
jsim report line.cfg       # 生成给别人看的报告
```

从源码使用需要 Node.js 22 以上：`npm install`，然后 `npm link`。全部命令见 [docs/CLI.md](docs/CLI.md)（日语）。

## 目前的限制

- 尚未完成的预览版，仅提供 Windows（x64）和 Linux（x86_64）
- 安装包没有签名
- 并不具备 FlexSim 的全部部件和功能

## 许可证

Apache License 2.0（`LICENSE`）。JaamSim 的版权声明保留在 `NOTICE` 和各文件开头。
STEP、IGES、BREP 由 [occt-import-js](https://github.com/kovacsv/occt-import-js)（LGPL-2.1）读取。与 JaamSim、FlexSim 无关。
