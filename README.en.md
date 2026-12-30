[日本語](README.md) | **English** | [简体中文](README.zh-CN.md)

# jsim

Build a logistics or production line, run it, and see where it jams: a Japanese-first discrete-event simulator.
All of [JaamSim](https://github.com/jaamsim/jaamsim) (Java) was ported to TypeScript, and it goes on from there.

- **Place, connect, run.** Sources, queues, processors and conveyors on a 3D floor start moving right away
- **It says in words where it jams.** The busiest machine, what would jam first with more load, and how to fix it
- **One-page report.** One button puts throughput, a 3D picture and how the queues went into a single HTML file
- **Compare ideas.** Many runs with different random numbers, compared by mean and 95% confidence interval
- **Works from the command line alone.** Build, edit, run, compare and render without opening a window (22 commands)
- **Same answers as the original.** In all 91 of its examples the final results match, and so does the order of 225 million events on the way ([record, in Japanese](docs/VERIFY.md))

![The warehouse sample running, with the length of each queue beside it](docs/images/app.jpg)

**→ [Download](#download) (previews for Windows and Linux)**

**Work in progress**: there's no stable release yet, and the screens and features may change.
The documents under `docs/` are in Japanese.

## What it does

The app
- Laid out much like FlexSim: drag parts in from the left, and hold A while dragging to connect them. Undo, copy, context menus
- 3D by our own rendering engine (WebGL2, no libraries): shadows, reflections, morning to evening light. You can walk through the model
- A dashboard of how machines spend their time, how queues change, and the average time in the system
- STEP, IGES, BREP, STL, OBJ and glTF files can be the look of machines and items. The shapes are kept in the one model file
- Ask AI to build, change, or run and explain a model. One request is one undo (needs your own API key)
- In Japanese and English

The simulation
- Reads JaamSim's `.cfg` files as they are
- Experiments use all CPU cores. The results are the same to the last bit however many run at once
- Where it's built differently from the original (the event queue, beta-distributed random numbers), the results are still the same

<p>
<img src="docs/images/report.jpg" width="400" alt="A report made with one button">
<img src="docs/images/render.jpg" width="430" alt="A 3D picture taken from the command line">
</p>

Left: a report. Right: a picture taken with `jsim render`.

## Download

Previews of the app are on the [releases page](https://github.com/monyuonyu/jsim/releases).

- Windows: `jsim-<version>-setup.exe`. It isn't signed: if Windows stops it, choose "More info" → "Run anyway"
- Linux: `jsim-<version>.AppImage`. Make it executable and run it. Without FUSE, unpack it with `--appimage-extract` and run `squashfs-root/AppRun`

## On the command line

```sh
jsim new line.cfg --sample basic
jsim why line.cfg          # where it jams, why, and how to fix it
jsim run line.cfg          # results for every part
jsim render line.cfg       # take a 3D picture
jsim report line.cfg       # a report to show to others
```

The installed app has the commands too, and needs neither Node.js nor a browser:

```sh
./jsim-*.AppImage run line.cfg                         # Linux
"%LOCALAPPDATA%\Programs\jsim\bin\jsim" run line.cfg   # Windows, in the usual place
```

From the source (Node.js 22 or later): `npm install`, then `npm link`. All commands are in [docs/CLI.md](docs/CLI.md) (Japanese);
each of them speaks JSON with `--json`.

## Limits

- An unfinished preview, for Windows (x64) and Linux (x86_64) only
- The packages aren't signed
- It doesn't have every part and feature of FlexSim

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or the
person installing or operating it. Only when you enter your own Anthropic API key and send a request to the AI chat do that
request, and what the AI reads of the model, go to Anthropic. The key is kept encrypted by the system on your computer.

## License

Apache License 2.0 (`LICENSE`). JaamSim's copyright notices are kept in `NOTICE` and at the top of each file.
STEP, IGES and BREP are read by [occt-import-js](https://github.com/kovacsv/occt-import-js) (LGPL-2.1), unchanged and as a separate WebAssembly file.
Not affiliated with JaamSim or FlexSim.
