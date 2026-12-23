/*
 * 画面と計算の部分（JaamSim の移植）をつなぐ。
 * - モデルを作る・部品を足す・入力を当てる・つなぐ
 * - 実行の操作（リセット・実行・1 歩・停止・速さ・止める時刻）。描く間ごとに少しずつ時間を進める
 */
import {
	JaamSimModel, InputAgent, JFile, KeywordIndex, Entity, DisplayEntity, Input, Log, FileSystem, InputErrorException,
} from "../../src/jaamsim/internal.ts";
import type { RunListener } from "../../src/jaamsim/basicsim/RunListener.ts";
import { installVfs, putUserFile } from "./vfs.ts";
import { getLang } from "./i18n.ts";
import { speak } from "./messages.ts";

export type RunState = "idle" | "running" | "paused" | "ended";

/** 置き場所と向きだけを変える入力 */
const PLACING = new Set(["Position", "Orientation", "Points"]);

export class Engine {
	sm!: JaamSimModel;
	state: RunState = "idle";
	/** 実行の速さ（実時間 1 秒あたりのシミュレーションの秒） */
	speed = 10;
	/** 止める時刻（秒）。null なら止めない */
	stopTime: number | null = null;
	/** 実行の誤り（あれば） */
	error: string | null = null;
	private readonly listeners = new Set<(placedOnly: boolean) => void>();
	private logIndex = 0;
	readonly log: string[] = [];

	constructor() {
		installVfs();
		speak(getLang());
		Log.addListener({ update: () => { for (const l of Log.getLog(this.logIndex)) { this.log.push(l); this.logIndex++; } } });
		this.newModel();
	}

	/** 変わったことを画面に知らせる。placedOnly なら、変わったのは置き場所と向きだけ（つなぎや名前は前のまま） */
	onChange(fn: (placedOnly: boolean) => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}
	changed(placedOnly = false): void {
		if (this.batching > 0) {
			this.held = placedOnly && this.held !== "all" ? "placed" : "all";
			return;
		}
		for (const fn of this.listeners) fn(placedOnly);
	}
	private batching = 0;
	private held: "" | "placed" | "all" = "";
	/** 続けて何度も変える時に、画面への知らせを終わりの 1 回にまとめる */
	batch<T>(run: () => T): T {
		this.batching++;
		try { return run(); }
		finally {
			this.batching--;
			if (this.batching === 0 && this.held !== "") {
				const placedOnly = this.held === "placed";
				this.held = "";
				this.changed(placedOnly);
			}
		}
	}

	/** モデルの名前（開いたファイルの名前） */
	modelName = "";

	newModel(cfgText?: string, name = "model", path?: string): void {
		this.modelName = name;
		this.sm = new JaamSimModel(name);
		this.sm.autoLoad();
		// 読む前から記録を始める。ファイルから読んだ物も「足した物・変えた物」になり、保存（saveText）で全部書き出せる
		this.sm.setRecordEdits(true);
		if (cfgText !== undefined)
			this.readText(cfgText, path);
		// 画面の側で時間を進めるので、実時間の設定は使わない
		const sim = this.sm.getSimulation()!;
		InputAgent.applyArgs(sim, "RealTime", "FALSE");
		if (cfgText === undefined)
			InputAgent.applyArgs(sim, "RunDuration", "1000000", "h");
		this.state = "idle";
		this.error = null;
		this.changed();
	}

	/**
	 * 今のモデル（控え from のとおり）を、違う所だけ直して控え to のとおりにする。
	 * 入力の行の違いだけなら使える。書き出して to と同じになったかを確かめ、ならなければ false（読み直しが要る）
	 */
	patch(from: string, to: string): boolean {
		if (this.state !== "idle") return false;
		const input = /^(\S+ \S+) \{ .* \}$/, isInput = (l: string) => input.test(l) && !l.startsWith("Define ");
		const a = from.split("\n"), b = to.split("\n");
		// 部品の増減（Define の行）や見出しの違いがあれば、読み直しに任せる
		if (a.filter(l => l.startsWith("Define ")).join("\n") !== b.filter(l => l.startsWith("Define ")).join("\n")) return false;
		const before = new Set(a), after = new Set(b), keys = new Set(b.filter(isInput).map(l => input.exec(l)![1]));
		const lost = new Set(a.filter(l => !after.has(l) && isInput(l)).map(l => input.exec(l)![1]).filter(k => !keys.has(k)));
		const lines = [...[...lost].map(k => `${k} { }`), ...b.filter(l => !before.has(l) && isInput(l))];
		if (lines.length > 200) return false;
		try { InputAgent.readBufferedStream(this.sm, lines.join("\n"), JFile.toURI("/model/model.cfg", false), null); }
		catch { return false; }
		if (this.saveText() !== to) return false;
		this.changed();
		return true;
	}

	/** 入力の文字列（.cfg の中身）を読む */
	readText(text: string, path = "/model/model.cfg"): void {
		putUserFile(path, text);
		const before = this.log.length;
		try {
			this.sm.configure(path);
		}
		catch (ex) {
			// 作りかけのモデル（つないでいない部品など）も開く。入力の誤りは知らせるだけ（JaamSim の画面と同じ）
			if (!(ex instanceof InputErrorException)) throw ex;
			this.warning = this.log.slice(before).filter(l => /error|誤り/i.test(l)).join("\n") || String(ex);
		}
	}

	/** 開いた時の入力の誤り（画面が知らせたら null に戻す） */
	warning: string | null = null;

	/** 部品を足す（名前が重なれば _1 などを付ける） */
	define(type: string, name: string): Entity {
		this.sm.defineEntity(type, name);
		// 足したものは、名前の一覧の一番後ろ
		let last: Entity | null = null;
		for (const e of this.sm.getClonesOfIterator(Entity)) last = e;
		// JaamSim の画面で置いた時と同じ既定（乱数の番号・床に載せる位置合わせなど）
		last!.setInputsForDragAndDrop();
		this.changed();
		return last!;
	}

	/** 入力を当てる。value は .cfg の { } の中と同じ書き方（例: "10 s"、"Queue1"） */
	setInput(ent: Entity, keyword: string, value: string): void {
		const kw = KeywordIndex.formatInput(keyword, value);
		InputAgent.apply(ent, kw);
		this.changed(PLACING.has(keyword));
	}

	getInputString(ent: Entity, keyword: string): string {
		const inp = ent.getInput(keyword) as Input<unknown> | null;
		return inp === null ? "" : inp.getValueString();
	}

	remove(ent: Entity): void {
		ent.kill();
		this.changed();
	}

	displayEntities(): DisplayEntity[] {
		const out: DisplayEntity[] = [];
		for (const e of this.sm.getClonesOfIterator(DisplayEntity)) out.push(e);
		return out;
	}

	simTime(): number {
		return this.state === "idle" ? 0 : this.sm.getSimTime();
	}

	// ---- 実行の操作 ----

	reset(): void {
		if (this.state !== "idle")
			this.sm.reset();
		this.state = "idle";
		this.error = null;
		this.changed();
	}

	/** 流す前の、入力の確かめ（Java の configure の後半と同じ）。足りない・おかしい所を「部品: 理由」で返す */
	problems(): string[] {
		const errs: string[] = [];
		for (const e of this.sm.getClonesOfIterator(Entity)) {
			if (e.hasClone()) continue;
			try { e.validate(); }
			catch (ex) { errs.push(`${e.getName()}: ${ex instanceof Error ? ex.message : String(ex)}`); }
		}
		return errs;
	}

	private ensureStarted(): boolean {
		if (this.state !== "idle")
			return true;
		const errs = this.problems();
		if (errs.length > 0) {
			this.error = errs.join("\n");
			this.changed();
			return false;
		}
		const listener = {
			runEnded: () => { this.state = "ended"; this.changed(); },
			handleRuntimeError: (_m: unknown, t: unknown) => {
				this.error = t instanceof Error ? t.message : String(t);
				this.state = "paused";
				this.changed();
			},
		} as unknown as RunListener;
		this.sm.start(listener, null, false);
		this.state = "paused";
		return true;
	}

	/** 停止時間に達している（これ以上「実行」しても進まない） */
	atStopTime(): boolean {
		// 止まる時刻は刻みに丸められるので（1.8 秒が 1.7999999…）、少しの差は達したとみなす
		return this.state !== "idle" && this.stopTime !== null && this.simTime() >= this.stopTime - 1e-6 * Math.max(1, this.stopTime);
	}

	run(): void {
		if (!this.ensureStarted()) return;
		if (this.state === "ended") return;
		this.state = "running";
		this.changed();
	}

	stop(): void {
		if (this.state === "running") {
			this.state = "paused";
			this.changed();
		}
	}

	/** 次の事象を 1 つだけ実行する */
	step(): void {
		if (!this.ensureStarted()) return;
		const em = this.sm.getEventManager();
		em.resumeTicks(Number.MAX_SAFE_INTEGER, true);
		if (this.state === "running") this.state = "paused";
		this.changed();
	}

	/** 描く間ごとに呼ぶ。realDt は前の呼び出しからの実時間（秒） */
	advance(realDt: number): void {
		if (this.state !== "running") return;
		const em = this.sm.getEventManager();
		let target = this.sm.getSimTime() + Math.min(realDt, 0.25) * this.speed;
		if (this.stopTime !== null && target >= this.stopTime) {
			target = this.stopTime;
			this.state = "paused";
		}
		const ticks = em.secondsToNearestTick(target);
		if (ticks > em.getTicks())
			em.resumeTicks(ticks);
		if (this.state === "paused") this.changed();
	}

	/** 最初から流して、simSeconds（秒）の時点まで一気に進める（AI の道具が使う）。誤りがあれば文で返す */
	runFor(simSeconds: number): string | null {
		this.reset();
		return this.advanceTo(simSeconds);
	}

	/** 今の時点から、simSeconds（秒）の時点まで一気に進める。誤りがあれば文で返す */
	advanceTo(simSeconds: number): string | null {
		if (this.ensureStarted()) {
			const em = this.sm.getEventManager();
			em.resumeTicks(em.secondsToNearestTick(simSeconds));
			if (this.state === "running") this.state = "paused";
			this.changed();
		}
		const e = this.error;
		this.error = null;
		return e ?? (this.state === "idle" ? "始められない" : null);
	}

	/** モデルを .cfg の文字列にする */
	saveText(): string {
		// JaamSim の保存は「元のファイルをそのまま写し、後に変えた所を足す」。この画面では元のファイルは写さず、
		// 今のモデルを全部書き出す（読んだ物も記録の対象にしてあるので、全部が「足した物・変えた物」に入る）
		const path = "/model/save.cfg";
		const m = this.sm as unknown as { configFile: string | null };
		const cfg = m.configFile;
		m.configFile = null;
		this.sm.setRecordEditsFound(false);
		try {
			InputAgent.printNewConfigurationFileWithName(this.sm, path);
		}
		finally {
			m.configFile = cfg;
		}
		// 3D の形のファイルは、.cfg の隣にある形（名前だけ）で書く。この画面の中での置き場所（/model/）は外に出さない
		return (FileSystem.backend.readText(path) ?? "").replace(/(ColladaFile \{\s*'?)\/model\//g, "$1");
	}
}
