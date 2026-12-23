/*
 * 画面の組み立て: メニュー・ツールバー（実行の操作）・ライブラリ・3D の作業場・クイックプロパティ・状態の行
 */
import { Engine } from "./engine.ts";
import { ModelOps } from "./model.ts";
import { ModelView } from "./scene.ts";
import { QuickProps } from "./props.ts";
import { Dashboard } from "./dashboard.ts";
import { Experiment } from "./experiment.ts";
import { History } from "./history.ts";
import { AiTools } from "./ai-tools.ts";
import { ACCEPT, canImport, importDialog } from "./cad/import-ui.ts";
import { AI_ICON, AiChat, type Suggest } from "./ai-chat.ts";
import { CATALOG, categoryLabel, type Category } from "./catalog.ts";
import { t, LANGS, getLang, setLang } from "./i18n.ts";

const $ = (id: string) => document.getElementById(id)!;
const engine = new Engine();
const ops = new ModelOps(engine);
let view: ModelView;
try {
	view = new ModelView($("view"), ops);
}
catch (ex) {
	// 3D（WebGL）が使えない PC。アプリ（Electron）なら、ソフトウェアの描画で起動し直してみる
	const h = (window as unknown as { jsimHost?: { relaunchSoftGL?(): Promise<boolean> } }).jsimHost;
	void h?.relaunchSoftGL?.();
	// 起動し直せない時（ブラウザ・もうソフトウェアで描いている）は、画面の枠だけ出して知らせる
	$("view").innerHTML = `<div style="padding:40px;color:#b00">${t("3D graphics (WebGL) are not available on this PC.")}<br>${String(ex)}</div>`;
	throw ex;
}
const props = new QuickProps($("props"), ops, toast);
props.onStopTime = () => { syncStopTime(); updateButtons(); };
const dash = new Dashboard($("dashboard"), ops);
const experiment = new Experiment($("experiment"), ops, () => engine.saveText(), toast);
const history = new History(engine, () => { view.setSelection([]); view.rebuild(); });
let clipboard: import("../../src/jaamsim/internal.ts").Entity[] = [];
let pasteCount = 0;
const aiTools = new AiTools(ops, experiment);
const aiChat = new AiChat($("ai"), $("aibar"), aiTools, history, toast);
// 右の欄の切り替え（クイックプロパティ / AI チャット）
$("rtab-props").textContent = t("Quick Properties");
$("rtab-ai").textContent = t("AI");
function showRight(which: "props" | "ai"): void {
	if (which === "props") $("app").classList.remove("ai-open");
	$("rtab-props").classList.toggle("active", which === "props");
	$("rtab-ai").classList.toggle("active", which === "ai");
	($("props") as HTMLElement).hidden = which !== "props";
	($("ai") as HTMLElement).hidden = which !== "ai";
}
$("rtab-props").onclick = () => showRight("props");
$("rtab-ai").onclick = () => openAi();
/** AI のやり取りの欄を開く（スマホでは、頼んだ時と AI ボタンを押した時だけ出る） */
function openAi(on = true): void {
	$("app").classList.toggle("ai-open", on);
	if (on) showRight("ai");
}
$("right-close").setAttribute("aria-label", t("Close"));
$("right-close").onclick = () => { openAi(false); view.setSelection([]); };
aiChat.onAsk = () => openAi();
let countBefore = 0;
aiChat.onBusy = b => {
	tb.ai?.classList.toggle("busy", b);
	const n = ops.visibleObjects().length;
	if (b) countBefore = n;
	else if (n !== countBefore && !view.walking) view.fit();  // AI が部品を増やした・減らしたら、全体を見せる
};
aiChat.selected = () => [...view.selection].map(e => e.getName());
let aiHere = true;
aiChat.onUnavailable = () => { aiHere = false; tb.ai?.nextElementSibling?.remove(); tb.ai?.remove(); showRight("props"); };
/** 頼みごとの例。何も無い・部品を選んでいる・流した後、で変える */
aiChat.suggest = (): Suggest[] => {
	const s = (k: string, ...a: string[]) => ({ label: t(k, ...a), ask: t(k, ...a) });
	const sel = [...view.selection], n = ops.visibleObjects().length;
	if (n === 0) return [s("Build a line: receiving, inspection, packing, shipping"), s("Build a parcel sorting line with 3 exits"), s("What can you do?")];
	if (sel.length === 1) { // 部品の役目に合う頼みごとだけを出す
		const name = sel[0].getName(), id = ops.defOf(sel[0])?.id ?? "", explain = s("Explain what {0} does", name);
		if (id === "source") return [s("What happens if items arrive 20% more often at {0}?", name), explain];
		if (id === "queue") return [s("How long do items wait in {0}?", name), s("How many places does {0} need?", name), explain];
		if (id === "sink") return [s("How many items an hour reach {0}?", name), s("What limits the number reaching {0}?", name), explain];
		if (ops.defOf(sel[0])?.props.some(p => p.key === "ServiceTime")) return [s("What happens if {0} becomes 20% faster?", name), s("Add one more {0} in parallel", name), explain];
		return [explain];
	}
	return [s("Find the bottleneck"), s("Suggest an improvement and check it with an experiment"), s("Explain this model")];
};

function copySel(): void { clipboard = [...view.selection]; pasteCount = 0; }
function paste(): void {
	// 写した部品そのものを控える（名前で探すと、新しいモデルの同じ名前の別の部品を写してしまう）。消えた物は除く
	const live = new Set(ops.visibleObjects());
	const src = clipboard.filter(e => live.has(e as never));
	if (src.length === 0) return;
	// 貼るたびにずらす（同じ所に重ならないように）
	pasteCount++;
	const made = src.map(e => ops.duplicate(e, 1.5 * pasteCount, -1.5 * pasteCount));
	view.setSelection(made);
}
function deleteSel(): void { for (const e of view.selection) ops.remove(e); view.setSelection([]); closeStalePropWindow(); }
let fileName: string | null = null;
const isDirty = (check = false) => history.isDirty(check);

document.title = t("jsim - Simulation");
$("tab-model").textContent = t("Model");
$("tab-dash").textContent = t("Dashboard");
$("tab-exp").textContent = t("Experiment");
function showTab(which: "model" | "dash" | "exp"): void {
	$("tab-model").classList.toggle("active", which === "model");
	$("tab-dash").classList.toggle("active", which === "dash");
	$("view").style.display = which === "model" ? "" : "none";
	$("dashboard").classList.toggle("show", which === "dash");
	dash.setVisible(which === "dash");
	$("tab-exp").classList.toggle("active", which === "exp");
	$("experiment").classList.toggle("show", which === "exp");
	experiment.setVisible(which === "exp");
	if (which === "model") view.resize();
}
$("tab-model").onclick = () => showTab("model");
$("tab-dash").onclick = () => showTab("dash");
$("tab-exp").onclick = () => showTab("exp");

// ---- お知らせ ----
let toastTimer = 0;
function toast(msg: string): void {
	const el = $("toast");
	el.textContent = msg;
	el.classList.add("show");
	clearTimeout(toastTimer);
	toastTimer = window.setTimeout(() => el.classList.remove("show"), 3500);
}

// ---- アイコン ----
const ic = (d: string, fill = "none") =>
	`<svg viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
	new: ic(`<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>`),
	open: ic(`<path d="M3 7h6l2 2h10v10H3z"/>`),
	save: ic(`<path d="M5 3h12l3 3v15H5z"/><path d="M8 3v5h8V3M8 21v-7h8v7"/>`),
	reset: `<svg viewBox="0 0 24 24"><path d="M5 12a7 7 0 1 0 2-5" fill="none" stroke="#1f6fb2" stroke-width="2.2" stroke-linecap="round"/><path d="M4 3v5h5" fill="none" stroke="#1f6fb2" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
	run: `<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" fill="#2f9e44"/></svg>`,
	stop: `<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" fill="#c92a2a"/></svg>`,
	step: `<svg viewBox="0 0 24 24"><path d="M5 5l9 7-9 7z" fill="#2f9e44"/><rect x="16" y="5" width="3" height="14" fill="#2f9e44"/></svg>`,
	cad: ic(`<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>`),
	ai: AI_ICON,
	walk: ic(`<circle cx="13" cy="4.5" r="1.8"/><path d="M9 21l3-6-2-3 1-5 4 3 3 1M12 15l3 2 1 4M11 7l-4 3v3"/>`),
	fit: ic(`<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>`),
};

// ---- メニュー ----
type MenuItem = { label: string; key?: string; run: () => void } | "-";
function buildMenus(): void {
	const menus: [string, MenuItem[]][] = [
		[t("File"), [
			{ label: t("New Model"), key: "Ctrl+N", run: newModel },
			{ label: t("Open Model..."), key: "Ctrl+O", run: openModel },
			{ label: t("Save"), key: "Ctrl+S", run: () => saveModel(false) },
			{ label: t("Save As..."), run: () => saveModel(true) },
			{ label: t("Import 3D Data (STEP etc.)..."), run: () => pick3d(null) },
			"-",
			{ label: t("Open Sample Model"), run: sampleModel },
			{ label: t("Open Warehouse Sample"), run: warehouseSample },
		]],
		[t("Edit"), [
			{ label: t("Undo"), key: "Ctrl+Z", run: undo },
			{ label: t("Redo"), key: "Ctrl+Y", run: redo },
			"-",
			{ label: t("Copy"), key: "Ctrl+C", run: copySel },
			{ label: t("Paste"), key: "Ctrl+V", run: paste },
			{ label: t("Delete"), key: "Del", run: deleteSel },
			"-",
			{ label: t("Select All"), key: "Ctrl+A", run: () => view.setSelection(ops.visibleObjects()) },
		]],
		[t("View"), [
			{ label: t("Fit Model in View"), key: "F", run: () => view.fit() },
			{ label: t("Walk Through the Model"), run: () => walk() },
			{ label: t("Model"), run: () => showTab("model") },
			{ label: t("Dashboard"), run: () => showTab("dash") },
			{ label: t("Experiment"), run: () => showTab("exp") },
			"-",
			...LANGS.map(([code, name]) => ({ label: (getLang() === code ? "✓ " : "") + name, run: () => switchLang(code) })),
		]],
		[t("Execute"), [
			{ label: t("Reset"), run: () => engine.reset() },
			{ label: t("Run"), key: "Space", run },
			{ label: t("Stop"), run: () => engine.stop() },
			{ label: t("Step"), run: () => engine.step() },
		]],
		[t("Help"), [
			{ label: t("How to Use"), run: () => toast(t("Drag objects from the Library into the model. Hold A and drag from one object to another to connect them.")) },
			{ label: t("About jsim"), run: () => toast(t("jsim — a discrete-event simulator based on JaamSim (Apache-2.0)")) },
		]],
	];
	const bar = $("menubar");
	for (const [title, items] of menus) {
		const m = document.createElement("div");
		m.className = "menu";
		m.textContent = title;
		const list = document.createElement("div");
		list.className = "menu-items";
		for (const it of items) {
			if (it === "-") { list.append(Object.assign(document.createElement("div"), { className: "menu-sep" })); continue; }
			const row = document.createElement("div");
			row.className = "menu-item";
			row.innerHTML = `<span></span><span class="key"></span>`;
			(row.children[0] as HTMLElement).textContent = it.label;
			(row.children[1] as HTMLElement).textContent = it.key ?? "";
			row.onclick = ev => { ev.stopPropagation(); bar.querySelectorAll(".menu.open").forEach(x => x.classList.remove("open")); it.run(); };
			list.append(row);
		}
		m.append(list);
		m.onclick = ev => { ev.stopPropagation(); const was = m.classList.contains("open"); bar.querySelectorAll(".menu.open").forEach(x => x.classList.remove("open")); if (!was) m.classList.add("open"); };
		m.onmouseenter = () => { if (bar.querySelector(".menu.open") && !m.classList.contains("open")) { bar.querySelectorAll(".menu.open").forEach(x => x.classList.remove("open")); m.classList.add("open"); } };
		bar.append(m);
	}
	document.addEventListener("click", () => bar.querySelectorAll(".menu.open").forEach(x => x.classList.remove("open")));
}

// ---- ツールバー ----
const tb: Record<string, HTMLButtonElement> = {};
let timeEl: HTMLElement, speedEl: HTMLElement, stopEl: HTMLInputElement;
function buildToolbar(): void {
	const bar = $("toolbar");
	const btn = (id: keyof typeof ICONS, label: string, run: () => void) => {
		const b = document.createElement("button");
		b.className = "tb-btn";
		b.innerHTML = ICONS[id] + `<span>${label}</span>`;
		b.title = label;
		b.id = "tb-" + id;
		b.onclick = run;
		tb[id] = b;
		bar.append(b);
	};
	const sep = () => bar.append(Object.assign(document.createElement("div"), { className: "tb-sep" }));
	btn("ai", t("AI"), () => { if ($("app").classList.contains("ai-open") && !($("ai") as HTMLElement).hidden) openAi(false); else { openAi(); aiChat.focus(); } });
	tb.ai.title = t("Ask the AI") + " (Ctrl+K)";
	sep();
	btn("new", t("New"), newModel);
	btn("open", t("Open"), openModel);
	btn("save", t("Save"), () => saveModel(false));
	btn("cad", t("3D Data"), () => pick3d(null));
	sep();
	btn("fit", t("Fit"), () => view.fit());
	btn("walk", t("Walk"), () => walk());
	sep();
	btn("reset", t("Reset"), () => engine.reset());
	btn("run", t("Run"), run);
	btn("stop", t("Stop"), () => engine.stop());
	btn("step", t("Step"), () => engine.step());
	sep();
	const g1 = document.createElement("div");
	g1.className = "tb-group";
	g1.innerHTML = `<span></span><span class="tb-time"></span>`;
	(g1.children[0] as HTMLElement).textContent = t("Run Time:");
	timeEl = g1.children[1] as HTMLElement;
	bar.append(g1);
	const g2 = document.createElement("div");
	g2.className = "tb-group";
	g2.innerHTML = `<span></span><input type="number" min="0" step="any">`;
	(g2.children[0] as HTMLElement).textContent = t("Stop Time (h):");
	stopEl = g2.children[1] as HTMLInputElement;
	stopEl.placeholder = t("(none)");
	stopEl.onchange = () => {
		const v = Number(stopEl.value);
		engine.stopTime = stopEl.value !== "" && v > 0 ? v * 3600 : null;
		stopEl.value = engine.stopTime === null ? "" : String(engine.stopTime / 3600);
		props.refreshValues();
		updateButtons();
	};
	bar.append(g2);
	const g3 = document.createElement("div");
	g3.className = "tb-group";
	g3.innerHTML = `<span></span><input type="range" min="0" max="100" value="33.333" step="any"><span class="tb-speed"></span>`;
	(g3.children[0] as HTMLElement).textContent = t("Run Speed:");
	const slider = g3.children[1] as HTMLInputElement;
	speedEl = g3.children[2] as HTMLElement;
	// 0.1 倍 〜 10 万倍（対数）
	const setSpeed = () => { engine.speed = Math.pow(10, -1 + Number(slider.value) / 100 * 6); speedEl.textContent = fmtSpeed(engine.speed); };
	slider.oninput = setSpeed;
	setSpeed();
	bar.append(g3);
}

function fmtSpeed(v: number): string {
	return "×" + (v >= 100 ? Number(v.toPrecision(2)).toLocaleString() : String(+v.toPrecision(2)));
}

function fmtTime(s: number): string {
	const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
	const hms = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${sec.toFixed(2).padStart(5, "0")}`;
	return d > 0 ? t("{0}d", d) + " " + hms : hms;
}

// ---- ライブラリ ----
function buildLibrary(): void {
	const lib = $("library");
	lib.innerHTML = "";
	const title = document.createElement("div");
	title.className = "dock-title";
	title.textContent = t("Library");
	lib.append(title);
	const cats: Category[] = ["fixed", "conveyor", "resource", "logic"];
	for (const c of cats) {
		const g = document.createElement("div");
		g.className = "lib-group";
		const head = document.createElement("div");
		head.className = "lib-group-head";
		head.textContent = categoryLabel(c);
		head.onclick = () => g.classList.toggle("closed");
		const items = document.createElement("div");
		items.className = "lib-items";
		for (const d of CATALOG.filter(x => x.category === c && !x.hidden)) {
			const it = document.createElement("div");
			it.className = "lib-item";
			it.draggable = true;
			it.innerHTML = d.icon + "<span></span>";
			(it.lastElementChild as HTMLElement).textContent = t(d.label);
			it.title = t("Drag into the model");
			it.ondragstart = ev => { ev.dataTransfer!.setData("text/x-jsim-object", d.id); ev.dataTransfer!.effectAllowed = "copy"; };
			items.append(it);
		}
		g.append(head, items);
		lib.append(g);
	}
}

/** ページの中に出す確かめの窓。input があれば文字の欄も出す。やめたら null（埋め込まれたページでは confirm・prompt が出ないことがある） */
function dialog(message: string, ok: string, input?: string): Promise<string | null> {
	return new Promise(done => {
		const make = (tag: string, cls: string, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
		const back = make("div", "ai-modal-back"), box = make("div", "ai-modal"), row = make("div", "ai-buttons"), field = document.createElement("input");
		const cancel = make("button", "", t("Cancel")), yes = make("button", "primary", ok), close = (r: string | null) => { back.remove(); done(r); };
		box.append(make("div", "ai-modal-title", message));
		if (input !== undefined) { field.value = input; box.append(field); }
		row.append(make("span", "ai-spacer"), cancel, yes);
		box.append(row);
		back.append(box);
		document.body.append(back);
		cancel.onclick = () => close(null);
		yes.onclick = () => close(field.value);
		back.onkeydown = ev => { ev.stopPropagation(); if (ev.key === "Escape") close(null); if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); close(field.value); } };
		(input !== undefined ? field : yes).focus();
	});
}

// ---- ファイル ----
/** 変更を捨ててよいか。アプリでは本体の側の窓で聞く（同期の confirm だと、その間に閉じる要求に応えられない） */
async function confirmDiscard(): Promise<boolean> {
	if (!isDirty(true)) return true;
	if (host?.ask) return (await host.ask(t("Discard the changes to the present model?"), [t("Discard"), t("Cancel")])) === 0;
	return (await dialog(t("Discard the changes to the present model?"), t("Discard"))) !== null;
}

/** 別のモデルにした時の後始末 */
function modelReplaced(name: string | null, path: string | null): void {
	history.clear();
	experiment.clear();
	fileName = name;
	filePath = path;
	clipboard = [];
	document.querySelector(".prop-window")?.remove();
	view.setSelection([]);
	view.fit();
	updateButtons();
}

async function newModel(): Promise<void> {
	if (!(await confirmDiscard())) return;
	engine.newModel();
	modelReplaced(null, null);
}

/** Electron で動いている時のファイルの窓口（preload.cjs） */
interface Host {
	openModel(): Promise<{ path: string; name: string; text: string } | null>;
	saveModel(path: string | null, text: string, as: boolean): Promise<{ path: string; name: string } | null>;
	onCloseRequest?(fn: () => void): void;
	confirmClose?(message: string, buttons: string[]): Promise<number>;
	ask?(message: string, buttons: string[]): Promise<number>;
	closeNow?(): void;
	cancelClose?(): void;
}
const host = (window as unknown as { jsimHost?: Host }).jsimHost;
let filePath: string | null = null;

function loadText(text: string, name: string, path: string | null): boolean {
	try {
		engine.newModel(ops.assets.take(text), name);
		modelReplaced(name, path);
		return true;
	}
	catch (ex) {
		toast(t("Could not open the model: {0}", ex instanceof Error ? ex.message : String(ex)));
		engine.newModel();
		modelReplaced(null, null);
		return false;
	}
}

async function openModel(): Promise<void> {
	if (!(await confirmDiscard())) return;
	if (host) {
		const r = await host.openModel();
		if (r) loadText(r.text, r.name, r.path);
		return;
	}
	const input = $("file-open") as HTMLInputElement;
	input.value = "";
	input.onchange = async () => {
		const f = input.files?.[0];
		if (!f) return;
		loadText(await f.text(), f.name, null);
	};
	input.click();
}

/** 保存する中身。取り込んだ 3D の形も入れて、ファイル 1 つにする */
function fullText(): string { return engine.saveText() + ops.assets.block(ops.usedShapes()); }

// ---- 3D データの取り込み ----
/** ファイルを選んでもらって取り込む。onto があれば、その部品の見た目にする */
function pick3d(onto: import("../../src/jaamsim/internal.ts").Entity | null): void {
	const input = $("file-3d") as HTMLInputElement;
	// スマホは知らない拡張子を選べなくするので、しぼり込まない
	input.accept = matchMedia("(pointer: coarse)").matches ? "" : ACCEPT;
	input.value = "";
	input.onchange = () => { const f = [...input.files ?? []]; if (f.length > 0) void import3d(f, view.center(), onto); };
	input.click();
}
async function import3d(files: File[], at: [number, number], onto: import("../../src/jaamsim/internal.ts").Entity | null): Promise<void> {
	const sel = onto ?? (view.selection.size === 1 ? [...view.selection][0] : null), target = sel !== null && !["conveyor", "delay"].includes(ops.defOf(sel)?.id ?? "conveyor") ? sel : null;
	const r = await importDialog(files, target?.getName() ?? null, toast);
	if (r === null) return;
	showTab("model");
	try {
		const name = ops.assets.add(r.name, r.shape, r.text);
		if (r.onto && target !== null) ops.setShape(target, name);
		else view.setSelection([ops.placeShape(name, at[0], at[1])]);
		view.fit();
	}
	catch (ex) { toast(ex instanceof Error ? ex.message : String(ex)); }
}

async function saveModel(as: boolean): Promise<boolean> {
	// 書きかけの欄を確定してから保存する
	(document.activeElement as HTMLElement | null)?.blur?.();
	history.flush();
	if (host) {
		const r = await host.saveModel(filePath, fullText(), as);
		if (r) { filePath = r.path; fileName = r.name; history.markSaved(); updateButtons(); }
		return r !== null;
	}
	let name = fileName ?? "model.cfg";
	if (as || fileName === null) {
		const n = await dialog(t("File name"), t("Save"), name);
		if (!n) return false;
		name = n.endsWith(".cfg") ? n : n + ".cfg";
	}
	const text = fullText();
	// claude.ai のアーティファクトの中では、そこの窓口で保存する
	const claude = (window as unknown as { claude?: { use(n: string): Promise<{ save(f: { filename: string; data: Blob }): Promise<unknown> } | null> } }).claude;
	const blob = new Blob([text], { type: "text/plain" }), dl = claude === undefined ? null : await claude.use("downloads").catch(() => null);
	if (dl !== null) {
		// .cfg は渡せない所なので .txt を付ける。開く時は、そのまま読める
		try { await dl.save({ filename: name.replace(/\.cfg$/, "") + ".cfg.txt", data: blob }); }
		catch { toast(t("The file was not saved.")); return false; }
	}
	else {
		const a = document.createElement("a");
		a.href = URL.createObjectURL(blob);
		a.download = name;
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(a.href), 30000);
	}
	fileName = name;
	history.markSaved();
	updateButtons();
	return true;
}

/** 見本: ソース → キュー → プロセッサ 2 台 → コンベヤ → シンク */
async function sampleModel(): Promise<void> {
	if (!(await confirmDiscard())) return;
	engine.newModel();
	const src = ops.place("source", -5.8, 0);
	const q = ops.place("queue", -4.3, 0);
	engine.setInput(q, "Size", "1.8 4.8 0.1 m");
	const p1 = ops.place("processor", -2.6, 1.4);
	const p2 = ops.place("processor", -2.6, -1.4);
	const conv = ops.place("conveyor", 1.5, 0);
	const sink = ops.place("sink", 4.6, 0);
	ops.setTime(src, "InterArrivalTime", { kind: "exp", params: [6], unit: "s" });
	ops.setTime(p1, "ServiceTime", { kind: "tri", params: [8, 10, 14], unit: "s" });
	ops.setTime(p2, "ServiceTime", { kind: "tri", params: [8, 10, 14], unit: "s" });
	ops.connect(src, q);
	ops.connect(q, p1);
	ops.connect(q, p2);
	ops.connect(p1, conv);
	ops.connect(p2, conv);
	ops.connect(conv, sink);
	modelReplaced(null, null);
}

/** 見本（倉庫）: 入荷 2 口 → 仮置き → 検品 3 台 → 曲がったコンベヤ → 梱包 2 台 → 出荷 2 口 */
async function warehouseSample(): Promise<void> {
	if (!(await confirmDiscard())) return;
	engine.newModel();
	const at = (id: string, name: string, x: number, y: number) => { const e = ops.place(id, x, y); ops.rename(e, name); return e; };
	const path = (name: string, pts: [number, number][], sec: number) => {
		const e = at("conveyor", name, (pts[0][0] + pts[pts.length - 1][0]) / 2, (pts[0][1] + pts[pts.length - 1][1]) / 2);
		engine.setInput(e, "Points", pts.map(p => `{ ${p[0]} ${p[1]} 0.9 m }`).join(" "));
		engine.setInput(e, "TravelTime", `${sec} s`);
		return e;
	};
	const table = (name: string, x: number, y: number, sx: number, sy: number) => { const e = at("queue", name, x, y); engine.setInput(e, "Size", `${sx} ${sy} 0.1 m`); return e; };
	// 部品の端と端がぴったり付くように置く
	const in1 = at("source", t("Inbound") + "1", -15.6, 4.6), in2 = at("source", t("Inbound") + "2", -15.6, -4.6);
	const c1 = path(t("InLine") + "1", [[-15, 4.6], [-9, 4.6], [-9, 2], [-6, 2]], 14), c2 = path(t("InLine") + "2", [[-15, -4.6], [-9, -4.6], [-9, -2], [-6, -2]], 14);
	const buf = table(t("Buffer"), -5.1, 0, 1.8, 7.2);
	const insp = [2.6, 0, -2.6].map((y, i) => at("processor", t("Inspection") + (i + 1), -3.4, y));
	const mains = [path(t("MainLine") + "1", [[-2.6, 2.6], [3, 2.6]], 9), path(t("MainLine") + "2", [[-2.6, 0], [3, 0]], 9), path(t("MainLine") + "3", [[-2.6, -2.6], [3, -2.6]], 9)];
	const wait = table(t("PackBuffer"), 3.9, 0, 1.8, 7.2);
	const packs = [1.8, -1.8].map((y, i) => at("processor", t("Packing") + (i + 1), 5.6, y));
	const o1 = path(t("OutLine") + "1", [[6.4, 1.8], [9, 1.8], [9, 4.6], [14, 4.6]], 14), o2 = path(t("OutLine") + "2", [[6.4, -1.8], [9, -1.8], [9, -4.6], [14, -4.6]], 14);
	const s1 = at("sink", t("Outbound") + "1", 14.6, 4.6), s2 = at("sink", t("Outbound") + "2", 14.6, -4.6);
	for (const s of [in1, in2]) ops.setTime(s, "InterArrivalTime", { kind: "exp", params: [9], unit: "s" });
	for (const p of insp) ops.setTime(p, "ServiceTime", { kind: "tri", params: [8, 12, 18], unit: "s" });
	for (const p of packs) ops.setTime(p, "ServiceTime", { kind: "tri", params: [6, 8, 12], unit: "s" });
	const links: [import("../../src/jaamsim/internal.ts").Entity, import("../../src/jaamsim/internal.ts").Entity][] = [
		[in1, c1], [in2, c2], [c1, buf], [c2, buf], [buf, insp[0]], [buf, insp[1]], [buf, insp[2]],
		[insp[0], mains[0]], [insp[1], mains[1]], [insp[2], mains[2]], [mains[0], wait], [mains[1], wait], [mains[2], wait], [wait, packs[0]], [wait, packs[1]],
		[packs[0], o1], [packs[1], o2], [o1, s1], [o2, s2]];
	for (const [a, b] of links) ops.connect(a, b);
	modelReplaced(null, null);
}

/** 歩く・上から見るの切り替え */
function walk(): void {
	showTab("model");
	view.walk(!view.walking);
}
view.onWalk = on => {
	tb.walk.classList.toggle("on", on);
	if (on) toast(matchMedia("(pointer: coarse)").matches ? t("Walk with the stick at the lower left. Drag to look around.")
		: t("Walk with W A S D or the arrow keys. Drag to look around. Esc to return."));
};

/** 表示の言語を変える（読み直すので、今のモデルを持ち越す） */
function switchLang(code: string): void {
	if (code === getLang()) return;
	const carry = JSON.stringify({ text: fullText(), name: engine.modelName, fileName, filePath, dirty: isDirty(true) });
	try { sessionStorage.setItem(CARRY, carry); }
	catch { toast(t("The model is too large to carry over. Save it, change the language, and open it again.")); return; }
	setLang(code);
}
const CARRY = "jsim-carry-model";
function restoreCarried(): boolean {
	const raw = sessionStorage.getItem(CARRY);
	if (raw === null) return false;
	sessionStorage.removeItem(CARRY);
	try {
		const c = JSON.parse(raw) as { text: string; name: string; fileName: string | null; filePath: string | null; dirty: boolean };
		engine.newModel(ops.assets.take(c.text), c.name);
		modelReplaced(c.fileName, c.filePath);
		if (c.dirty) history.markUnsaved();
		return true;
	}
	catch { return false; }
}

// ---- つなぎ込み ----
view.onSelect = sel => {
	props.show(sel);
	$("app").classList.toggle("has-selection", sel.length > 0);
	// 部品を選んだら設定、離したら AI。AI が動いている間は、やり取りを見せたままにする
	if (!aiChat.busy) { if (sel.length > 0 || !aiHere) showRight("props"); else if (!$("app").classList.contains("ai-open")) showRight("ai"); }
	aiChat.refresh();
};
ops.assets.onReady = () => { view.rebuild(); view.fit(); };
ops.assets.onError = toast;
view.onDropFiles = (files, x, y) => {
	const cfg = files.find(f => /\.cfg(\.txt)?$/i.test(f.name));
	if (cfg !== undefined) void confirmDiscard().then(async ok => { if (ok) loadText(await cfg.text(), cfg.name, null); });
	else if (files.some(f => canImport(f.name))) void import3d(files, [Math.round(x * 4) / 4, Math.round(y * 4) / 4], null);
	else toast(t("Choose a STEP, IGES, BREP, STL, OBJ or glTF file."));
};

// 右クリックのメニュー
function contextMenu(items: [string, () => void][], x: number, y: number): void {
	document.querySelector(".ctx-menu")?.remove();
	const m = document.createElement("div");
	m.className = "ctx-menu menu-items";
	m.style.display = "block";
	for (const [label, run] of items) {
		if (label === "-") { m.append(Object.assign(document.createElement("div"), { className: "menu-sep" })); continue; }
		const r = document.createElement("div");
		r.className = "menu-item";
		r.textContent = label;
		r.onclick = () => { m.remove(); run(); };
		m.append(r);
	}
	m.style.left = `${x}px`;
	m.style.top = `${y}px`;
	document.body.append(m);
	const close = (ev: Event) => { if (!m.contains(ev.target as Node)) { m.remove(); document.removeEventListener("pointerdown", close, true); } };
	setTimeout(() => document.addEventListener("pointerdown", close, true));
}
view.onContextMenu = (ent, x, y) => {
	if (ent === null) {
		contextMenu([
			[t("Paste"), paste],
			[t("Fit Model in View"), () => view.fit()],
		], x, y);
		return;
	}
	contextMenu([
		[t("Properties..."), () => openProperties(ent)],
		["-", () => {}],
		[t("Ask the AI about this"), () => { openAi(); aiChat.focus(); }],
		...(["conveyor", "delay"].includes(ops.defOf(ent)?.id ?? "") ? [] : [[t("Change the look with 3D data..."), () => pick3d(ent)] as [string, () => void]]),
		[t("Rotate 90°"), () => { for (const e of view.selection) ops.rotate(e, ops.rotation(e) + 90); }],
		[t("Disconnect All"), () => { for (const e of view.selection) ops.disconnectAll(e); }],
		["-", () => {}],
		[t("Copy"), copySel],
		[t("Duplicate"), () => { copySel(); paste(); }],
		[t("Delete"), deleteSel],
	], x, y);
};

// プロパティの窓（FlexSim でダブルクリックした時の窓）
let propWindowEnt: import("../../src/jaamsim/internal.ts").Entity | null = null;
/** 窓の部品が消えていたら（消した・元に戻した・別のモデルにした）、窓を閉じる */
function closeStalePropWindow(): void {
	const w = document.querySelector(".prop-window");
	if (w && (propWindowEnt === null || !ops.visibleObjects().includes(propWindowEnt as never))) w.remove();
}
function openProperties(ent: import("../../src/jaamsim/internal.ts").Entity): void {
	document.querySelector(".prop-window")?.remove();
	const w = document.createElement("div");
	w.className = "prop-window";
	const head = document.createElement("div");
	head.className = "prop-window-head";
	head.textContent = t("Properties") + " - " + ent.getName();
	const close = document.createElement("button");
	close.textContent = "×";
	close.onclick = () => w.remove();
	head.append(close);
	const body = document.createElement("div");
	body.className = "prop-window-body";
	w.append(head, body);
	document.body.append(w);
	propWindowEnt = ent;
	const qp = new QuickProps(body, ops, toast);
	qp.show([ent]);
	body.querySelector(".qp-title")?.remove();
	body.querySelectorAll(".qp-section").forEach(s => s.classList.add("open"));
	// 見出しをつかんで動かす
	let drag: [number, number] | null = null;
	head.onpointerdown = ev => {
		const r = w.getBoundingClientRect();
		w.style.transform = "none";
		w.style.left = `${r.left}px`;
		w.style.top = `${r.top}px`;
		drag = [ev.clientX - r.left, ev.clientY - r.top];
		head.setPointerCapture(ev.pointerId);
	};
	head.onpointermove = ev => { if (drag) { w.style.left = `${ev.clientX - drag[0]}px`; w.style.top = `${ev.clientY - drag[1]}px`; } };
	head.onpointerup = () => { drag = null; };
	const timer = window.setInterval(() => { if (!document.body.contains(w)) clearInterval(timer); else qp.updateStats(); }, 300);
}
view.onDoubleClick = ent => openProperties(ent);
view.onMessage = toast;
view.onDrop = (id, x, y) => {
	try {
		const ent = ops.place(id, x, y);
		view.setSelection([ent]);
	}
	catch (ex) { toast(ex instanceof Error ? ex.message : String(ex)); }
};

let lastState = engine.state;
history.onEdit = () => { updateButtons(); experiment.modelEdited(); };
engine.onChange(() => {
	view.rebuild();
	closeStalePropWindow();
	props.refreshValues();
	syncStopTime();
	if (engine.error) { toast(engine.error); engine.error = null; }
	if (engine.warning) { toast(t("The model has input errors. Fix them before running.") + "\n" + engine.warning); engine.warning = null; }
	if (engine.state !== lastState) { lastState = engine.state; props.updateStats(); }
	updateButtons();
	aiChat.refresh();
});

/** ツールバーの停止時間の欄を、今の値に合わせる（右の欄でも変えられるので） */
function syncStopTime(): void {
	if (document.activeElement === stopEl) return;
	stopEl.value = engine.stopTime === null ? "" : String(engine.stopTime / 3600);
}

/** 何も無い時に、まん中に出す始め方 */
const start = document.createElement("div");
start.className = "start-card";
function buildStart(): void {
	const title = document.createElement("div"), how = document.createElement("p"), row = document.createElement("div");
	title.className = "start-title";
	title.textContent = t("Start with a model that moves");
	how.textContent = t("Or drag parts from the left into the view. To connect two parts, hold A and drag from one to the other.");
	const pick = (label: string, about: string, run: () => Promise<void>) => {
		const b = document.createElement("button"), name = document.createElement("b"), text = document.createElement("span");
		name.textContent = label; text.textContent = about;
		b.append(name, text);
		b.onclick = () => void run();
		row.append(b);
	};
	pick(t("Basic line"), t("Arrive, wait, two machines, conveyor, exit"), sampleModel);
	pick(t("Warehouse"), t("Receiving, inspection, packing and shipping"), warehouseSample);
	row.className = "start-row";
	start.append(title, row, how);
	$("view").append(start);
}

function updateButtons(): void {
	start.hidden = ops.visibleObjects().length > 0;
	const s = engine.state;
	const dirty = isDirty();
	document.title = (dirty ? "* " : "") + (fileName ? fileName + " - " : "") + t("jsim - Simulation");
	tb.run.disabled = s === "running" || s === "ended" || engine.atStopTime();
	tb.stop.disabled = s !== "running";
	tb.step.disabled = s === "running" || s === "ended";
	tb.reset.disabled = s === "idle";
	$("statusbar").textContent = [
		t({ idle: "Ready", running: "Running", paused: "Stopped", ended: "Finished" }[s]),
		t("{0} objects", ops.visibleObjects().length),
		(fileName ?? t("(unsaved)")) + (dirty ? " *" : ""),
	].join("   |   ");
}

window.addEventListener("keydown", ev => {
	if (ev.key === "Escape") $("menubar").querySelectorAll(".menu.open").forEach(x => x.classList.remove("open"));
	// 保存・開く・新規は、入力欄の中でも効かせる（書きかけの値は確定してから）
	if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") { ev.preventDefault(); openAi(); aiChat.focus(); return; }
	if (ev.ctrlKey && ev.key.toLowerCase() === "s") { ev.preventDefault(); void saveModel(false); return; }
	if (ev.ctrlKey && ev.key.toLowerCase() === "o") { ev.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); void openModel(); return; }
	if (ev.ctrlKey && ev.key.toLowerCase() === "n") { ev.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); void newModel(); return; }
	if ((ev.target as HTMLElement).closest("input, textarea, select")) return;
	// 歩いている間は、文字のキーは歩くのに使う（実行・停止の空白だけは効かせる）
	if (view.walking && ev.key !== " ") return;
	if (ev.ctrlKey && ev.key.toLowerCase() === "a") { ev.preventDefault(); view.setSelection(ops.visibleObjects()); }
	else if (ev.ctrlKey && ev.key.toLowerCase() === "z") { ev.preventDefault(); undo(); }
	else if (ev.ctrlKey && ev.key.toLowerCase() === "y") { ev.preventDefault(); redo(); }
	else if (ev.ctrlKey && ev.key.toLowerCase() === "c") { ev.preventDefault(); copySel(); }
	else if (ev.ctrlKey && ev.key.toLowerCase() === "v") { ev.preventDefault(); paste(); }
	else if (ev.key === "Escape") { document.querySelector(".ctx-menu")?.remove(); document.querySelector(".prop-window")?.remove(); }
	else if (ev.key === " ") { ev.preventDefault(); if (engine.state === "running") engine.stop(); else run(); }
	else if (ev.key.toLowerCase() === "f" && !ev.ctrlKey) view.fit();
});
// 閉じる時の確認。アプリでは本体の側の窓で聞く（Electron では beforeunload は窓を出さずに閉じるのを止めるだけ）
if (host?.onCloseRequest) {
	host.onCloseRequest(async () => {
		if (!isDirty(true)) return host.closeNow!();
		const choice = await host.confirmClose!(t("Save the changes to the model before closing?"),
			[t("Save and close"), t("Close without saving"), t("Cancel")]);
		if (choice === 0) {
			if (await saveModel(false)) host.closeNow!();
			else host.cancelClose!();
		}
		else if (choice === 1) host.closeNow!();
		else host.cancelClose!();
	});
}
else {
	window.addEventListener("beforeunload", ev => { if (isDirty(true) && sessionStorage.getItem(CARRY) === null) ev.preventDefault(); });
}

/** 実行。停止時間に達していれば知らせる（黙って何もしないように見えないように） */
function run(): void {
	if (engine.atStopTime()) { toast(t("The run has reached the stop time. Extend the stop time, or reset.")); return; }
	engine.run();
}
/** 元に戻す・やり直す。実行の途中なら、実行の結果は消える（モデルを読み直すため）ので知らせる */
function undo(): void { const was = engine.state; if (!history.canUndo()) return; history.undo(); afterRestore(was); }
function redo(): void { const was = engine.state; if (!history.canRedo()) return; history.redo(); afterRestore(was); }
function afterRestore(was: string): void {
	closeStalePropWindow();
	if (was !== "idle") toast(t("The run was reset to undo the change."));
}

buildMenus();
buildToolbar();
buildLibrary();
buildStart();
props.show([]);
updateButtons();
aiChat.refresh();
if (!restoreCarried()) {
	const demo = new URLSearchParams(location.search).get("sample") ?? document.querySelector<HTMLMetaElement>("meta[name=jsim-demo]")?.content;
	if (demo === "warehouse") void warehouseSample().then(() => { if (document.querySelector("meta[name=jsim-demo]")) engine.run(); });
	else if (demo !== undefined) void sampleModel();
}

// ---- 描く ----
let prev = performance.now();
let statTimer = 0;
let dashTimer = 0;
function frame(now: number): void {
	const dt = (now - prev) / 1000;
	prev = now;
	requestAnimationFrame(frame);   // 先に次を頼む（描く所で誤りが出ても、画面を止めない）
	try { engine.advance(dt); }
	catch (ex) { engine.stop(); toast(ex instanceof Error ? ex.message : String(ex)); }
	view.syncDynamic(engine.simTime(), engine.state === "running");
	view.render();
	timeEl.textContent = fmtTime(engine.simTime());
	dash.sample();
	statTimer += dt;
	if (statTimer > 0.25) { statTimer = 0; props.updateStats(); }
	dashTimer += dt;
	if (dashTimer > 0.5) { dashTimer = 0; dash.draw(); }
}
// GPU が切れたままになった時は、知らせる（たいていは数秒で自動で戻る）
view.canvas.addEventListener("webglcontextlost", () => setTimeout(() => {
	if (view.renderer.gl.isContextLost()) toast(t("3D graphics have stopped. Save the model and reopen it."));
}, 8000));
requestAnimationFrame(frame);
(window as unknown as { jsim: unknown }).jsim = { engine, ops, view, showTab, showRight, history, aiTools, aiChat, loadText, fullText, import3d };
