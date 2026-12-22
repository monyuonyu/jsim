/*
 * 「実験」のタブ。同じモデルを乱数を変えて何回も流し（反復）、平均と 95% の信頼区間を出す。
 * 1 つの設定を何通りかに変えて比べることもできる。裏の Web Worker に分けて流すので、画面は止まらない。
 */
import type { Entity } from "../../src/jaamsim/internal.ts";
import { SampleStatistics } from "../../src/jaamsim/Statistics/SampleStatistics.ts";
import { DISTS, type ModelOps } from "./model.ts";
import type { Metric, RunResult, Setting } from "./exp-core.ts";
import { runExperiment, type PoolRun } from "./exp-pool.ts";
import { t } from "./i18n.ts";

/** 変えられる設定（unit は値の後ろに付ける単位） */
interface Param { id: string; label: string; ent: string; key: string; unit: string; now: string }
interface Column extends Metric { label: string; digits: number; percent?: boolean }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), { className: cls, textContent: text });

export class Experiment {
	private hours = 8;
	private warmup = 1;
	private reps = 20;
	private param = "";
	private values = "";
	private pool: PoolRun | null = null;
	private results: RunResult[] = [];
	private columns: Column[] = [];
	private names: string[] = [];
	private shown = 0;           // グラフに出している項目
	private note = "";
	private stale = false;       // 結果を出した後に、モデルが変わった
	private readonly form = el("div", "exp-form");
	private readonly out = el("div", "exp-out");
	private visible = false;

	constructor(readonly host: HTMLElement, readonly ops: ModelOps, readonly saveText: () => string, readonly msg: (s: string) => void) {
		host.append(this.form, this.out);
	}

	setVisible(v: boolean): void {
		this.visible = v;
		if (v) { this.drawForm(); this.drawResults(); }
	}

	/** 別のモデルにした時 */
	clear(): void {
		this.pool?.stop();
		this.pool = null;
		this.results = [];
		this.param = this.values = this.note = "";
		if (this.visible) { this.drawForm(); this.drawResults(); }
	}

	/** モデルの設定が変わった時 */
	modelEdited(): void {
		if (this.results.length > 0 && !this.stale) { this.stale = true; if (this.visible) this.drawResults(); }
	}

	private params(): Param[] {
		const list: Param[] = [];
		for (const e of this.ops.visibleObjects()) {
			const def = this.ops.defOf(e)!;
			for (const p of def.props) {
				const label = `${e.getName()}: ${t(p.label)}`;
				if (p.kind === "time") {
					const s = this.ops.getTime(e, p.key);
					if (s.kind === "const") list.push({ id: `${e.getName()}.${p.key}`, label, ent: e.getName(), key: p.key, unit: s.unit, now: String(s.params[0]) });
					else DISTS[s.kind].params.forEach((q, i) => list.push({
						id: `${e.getName()}.${p.key}.${q.key}`, label: `${label} (${t(q.label)})`, ent: this.ops.helperName(e, p.key), key: q.key, unit: q.time ? s.unit : "", now: String(s.params[i]) }));
				}
				else if (p.kind === "int" || p.kind === "number")
					list.push({ id: `${e.getName()}.${p.key}`, label, ent: e.getName(), key: p.key, unit: "", now: this.ops.engine.getInputString(e, p.key) });
			}
		}
		return list;
	}

	private measured(): Column[] {
		const c: Column[] = [];
		const each = (id: string, f: (e: Entity, n: string) => void) => { for (const e of this.ops.visibleObjects()) if (this.ops.defOf(e)?.id === id) f(e, e.getName()); };
		each("sink", (_e, ent) => c.push({ ent, output: "NumberAdded", perHour: true, label: t("{0}: items per hour", ent), digits: 1 }));
		each("queue", (_e, ent) => c.push(
			{ ent, output: "QueueLengthAverage", label: t("{0}: average content", ent), digits: 2 },
			{ ent, output: "QueueLengthMaximum", label: t("{0}: maximum content", ent), digits: 1 },
			{ ent, output: "AverageQueueTime", label: t("{0}: average staytime (s)", ent), digits: 1 }));
		for (const id of ["processor", "entproc", "resource"])
			each(id, (_e, ent) => c.push({ ent, output: "Utilisation", label: t("{0}: utilization (%)", ent), digits: 1, percent: true }));
		return c;
	}

	private drawForm(): void {
		const f = this.form, busy = this.pool !== null;
		f.innerHTML = "";
		const num = (label: string, get: () => number, set: (v: number) => void, min: number) => {
			const w = el("label", "exp-field", label), i = el("input");
			i.type = "number"; i.min = String(min); i.step = "any"; i.value = String(get()); i.disabled = busy;
			i.onchange = () => { const v = Number(i.value); if (i.value !== "" && Number.isFinite(v) && v >= min) set(v); i.value = String(get()); };
			w.append(i);
			f.append(w);
		};
		num(t("Hours to measure"), () => this.hours, v => { if (v > 0) this.hours = v; }, 0);
		num(t("Warm-up hours"), () => this.warmup, v => { this.warmup = v; }, 0);
		num(t("Replications"), () => this.reps, v => { this.reps = Math.min(1000, Math.round(v)); }, 1);

		const list = this.params();
		if (!list.some(p => p.ent + "|" + p.key === this.param)) { this.param = ""; this.values = ""; }
		const w = el("label", "exp-field", t("Setting to compare")), sel = el("select");
		sel.disabled = busy;
		sel.append(new Option(t("(none)"), ""), ...list.map(p => new Option(p.label, p.ent + "|" + p.key)));
		sel.value = this.param;
		sel.onchange = () => { this.param = sel.value; this.values = list.find(p => p.ent + "|" + p.key === sel.value)?.now ?? ""; this.drawForm(); };
		w.append(sel);
		f.append(w);
		if (this.param !== "") {
			const p = list.find(x => x.ent + "|" + x.key === this.param)!;
			const v = el("label", "exp-field", t("Values, separated by commas") + (p.unit ? ` (${p.unit})` : "")), i = el("input");
			i.type = "text"; i.value = this.values; i.disabled = busy; i.placeholder = "8, 10, 12";
			i.oninput = () => { this.values = i.value; };
			v.append(i);
			f.append(v);
		}
		const b = el("button", "exp-run", busy ? t("Stop") : t("Run Experiment"));
		b.onclick = () => (busy ? this.pool!.stop() : void this.start(list));
		f.append(b);
	}

	/** AI の道具から流す。結果は平均と信頼区間の表 */
	async ask(q: Record<string, unknown>): Promise<unknown> {
		if (this.pool !== null) throw new Error("ほかの実験を流している");
		const hours = Number(q.hours), warmup = q.warmup_hours === undefined ? 1 : Number(q.warmup_hours), reps = q.replications === undefined ? 10 : Math.round(Number(q.replications));
		if (!(hours > 0 && hours <= 10000 && warmup >= 0 && warmup <= 10000 && reps >= 2 && reps <= 100)) throw new Error("hours は 0 より大きく 10000 以下、warmup_hours は 0〜10000、replications は 2〜100");
		const list = this.params();
		let p: Param | undefined;
		const vals = Array.isArray(q.values) ? q.values.map(Number) : [];
		if (q.object !== undefined || q.property !== undefined) {
			const id = `${String(q.object)}.${String(q.property)}`;
			p = list.find(x => x.id === id);
			if (p === undefined) throw new Error(`変えられる設定に ${id} は無い。この部品で変えられるのは ${list.filter(x => x.id.startsWith(String(q.object) + ".")).map(x => x.id.slice(String(q.object).length + 1)).join(", ") || "無し"}`);
			if (vals.length === 0 || vals.length > 12 || vals.some(v => !Number.isFinite(v))) throw new Error("values に、比べる数を 1〜12 個渡す");
		}
		this.hours = hours; this.warmup = warmup; this.reps = reps;
		this.param = p === undefined ? "" : p.ent + "|" + p.key;
		this.values = vals.join(", ");
		if (!(await this.start(list))) throw new Error("流せなかった");
		const errors = [...new Set(this.results.filter(r => r.error !== null).map(r => `${this.names[r.scenario]}: ${r.error}`))];
		return { finished_runs: this.results.length, ...(errors.length > 0 ? { errors } : {}), scenarios: this.names, unit_note: "mean ± 95% 信頼区間",
			rows: this.columns.map((c, i) => ({ name: c.label, values: this.names.map((_n, s) => { const { mean, ci } = this.summary(this.valuesOf(s, i)); return `${mean.toFixed(c.digits + 1)} ± ${ci.toFixed(c.digits + 1)}`; }) })) };
	}

	private async start(list: Param[]): Promise<boolean> {
		const columns = this.measured();
		if (columns.length === 0) { this.msg(t("Add a sink, a queue or a processor to measure.")); return false; }
		let scenarios: Setting[][] = [[]], names = [t("Present model")];
		const p = list.find(x => x.ent + "|" + x.key === this.param);
		if (p !== undefined) {
			const vals = this.values.split(/[,、，\s]+/).filter(s => s !== "");
			if (vals.length === 0 || vals.some(v => !Number.isFinite(Number(v)))) { this.msg(t("Enter numbers separated by commas.")); return false; }
			scenarios = vals.map(v => [{ ent: p.ent, key: p.key, value: `${Number(v)} ${p.unit}`.trim() }]);
			names = vals.map(v => `${Number(v)}${p.unit ? " " + p.unit : ""}`);
		}
		this.columns = columns;
		this.names = names;
		this.results = [];
		this.stale = false;
		this.shown = Math.min(this.shown, columns.length - 1);
		const cores = navigator.hardwareConcurrency || 2, t0 = performance.now();
		const pool = this.pool = runExperiment({ cfg: this.saveText(), hours: this.hours, warmup: this.warmup, metrics: columns.map(({ ent, output, perHour }) => ({ ent, output, perHour })), scenarios },
			this.reps, cores > 2 ? cores - 1 : cores, (r, n, all) => {
				if (this.pool !== pool && this.pool !== null) return;
				this.results.push(r);
				this.note = t("{0} of {1} runs", n, all);
				if (this.visible) this.later();
			});
		this.drawForm();
		this.drawResults();
		await pool.done;
		if (this.pool !== pool) return false;
		this.pool = null;
		const wall = (performance.now() - t0) / 1000, work = this.results.reduce((a, r) => a + r.ms, 0) / 1000;
		this.note = t("{0} runs in {1} s on {2} threads (one at a time: about {3} s)", this.results.length, wall.toFixed(1), pool.workers, Math.max(work, wall).toFixed(1));
		if (this.visible) { this.drawForm(); this.drawResults(); }
		return true;
	}

	private timer = 0;
	private later(): void {
		if (this.timer !== 0) return;
		this.timer = window.setTimeout(() => { this.timer = 0; this.drawResults(); }, 120);
	}

	/** 案 s・項目 c の、反復ごとの値（反復の番号順） */
	private valuesOf(s: number, c: number): number[] {
		return this.results.filter(r => r.scenario === s && r.error === null).sort((a, b) => a.rep - b.rep)
			.map(r => r.values[c] * (this.columns[c].percent ? 100 : 1)).filter(Number.isFinite);
	}
	private summary(vals: number[]): { mean: number; ci: number } {
		const st = new SampleStatistics();
		for (const v of vals) st.addValue(v);
		return { mean: vals.length > 0 ? st.getMean() : NaN, ci: st.getConfidenceInterval95() };
	}

	private drawResults(): void {
		const o = this.out;
		o.innerHTML = "";
		if (this.results.length === 0) {
			o.append(el("div", "exp-note", this.pool !== null ? t("Running...") : t("Runs the model many times with different random numbers, and shows the mean and the 95% confidence interval.")));
			return;
		}
		if (this.stale) o.append(el("div", "exp-warn", t("The model was changed after this experiment. Run it again to update the results.")));
		o.append(el("div", "exp-note", this.note));
		const errs = new Map<string, number>();
		for (const r of this.results) if (r.error !== null) errs.set(`${this.names[r.scenario]}: ${r.error}`, (errs.get(`${this.names[r.scenario]}: ${r.error}`) ?? 0) + 1);
		for (const [m, n] of errs) o.append(el("div", "exp-warn", t("{0} runs stopped with an error", n) + " — " + m));
		const wrap = el("div", "exp-table"), tb = el("table"), head = el("tr");
		head.append(el("th"), ...this.names.map(n => el("th", "", n)));
		tb.append(head);
		this.columns.forEach((c, i) => {
			const tr = el("tr", i === this.shown ? "on" : "");
			tr.append(el("td", "", c.label));
			this.names.forEach((_n, s) => {
				const { mean, ci } = this.summary(this.valuesOf(s, i)), td = el("td", "num", Number.isFinite(mean) ? mean.toFixed(c.digits) : "-");
				if (Number.isFinite(ci)) td.append(el("span", "ci", ` ± ${ci.toFixed(c.digits)}`));
				tr.append(td);
			});
			tr.onclick = () => { this.shown = i; this.drawResults(); };
			tb.append(tr);
		});
		wrap.append(tb);
		o.append(this.chart(), wrap, el("div", "exp-note", t("± is the 95% confidence interval of the mean. Tap a row to see its graph.")));
	}

	/** 反復ごとの値を点で、平均と信頼区間を棒で出す */
	private chart(): HTMLElement {
		const box = el("div", "exp-chart"), c = this.columns[this.shown], cv = el("canvas"), r = window.devicePixelRatio || 1;
		box.append(el("div", "exp-chart-title", c.label), cv);
		const w = Math.min(760, Math.max(280, this.out.clientWidth - 24)), h = 230;
		cv.width = w * r; cv.height = h * r; cv.style.width = `${w}px`; cv.style.height = `${h}px`;
		const g = cv.getContext("2d")!, L = 52, B = 28, T = 12;
		g.scale(r, r);
		g.font = "11px sans-serif";
		const data = this.names.map((_n, s) => this.valuesOf(s, this.shown)), all = data.flat();
		if (all.length === 0) return box;
		let lo = Math.min(...all), hi = Math.max(...all);
		const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.1 || 1;
		lo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad; hi += pad;
		const Y = (v: number) => h - B - (v - lo) / (hi - lo) * (h - T - B), step = (w - L - 8) / data.length;
		for (let i = 0; i <= 4; i++) {
			const v = lo + (hi - lo) * i / 4;
			g.strokeStyle = "#e3e8ed"; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(w - 8, Y(v)); g.stroke();
			g.fillStyle = "#5b6570"; g.textAlign = "right"; g.fillText(v.toFixed(c.digits), L - 6, Y(v) + 4);
		}
		data.forEach((vals, s) => {
			const x = L + step * (s + 0.5), spread = Math.min(step * 0.3, 46);
			g.fillStyle = "rgba(31,111,178,.4)";
			vals.forEach((v, i) => { g.beginPath(); g.arc(x + ((i * 0.618034) % 1 - 0.5) * 2 * spread, Y(v), 3, 0, 7); g.fill(); });
			const { mean, ci } = this.summary(vals);
			g.strokeStyle = "#c92a2a"; g.lineWidth = 2;
			g.beginPath(); g.moveTo(x - spread, Y(mean)); g.lineTo(x + spread, Y(mean)); g.stroke();
			if (Number.isFinite(ci)) { g.beginPath(); g.moveTo(x, Y(mean - ci)); g.lineTo(x, Y(mean + ci)); for (const d of [-ci, ci]) { g.moveTo(x - 6, Y(mean + d)); g.lineTo(x + 6, Y(mean + d)); } g.stroke(); }
			g.lineWidth = 1; g.fillStyle = "#1f2328"; g.textAlign = "center"; g.fillText(this.names[s], x, h - 9);
		});
		return box;
	}
}
