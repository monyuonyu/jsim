/* 引数の読み取りと、端末に出す表 */

/** 使い方の誤り（終了コード 2） */
export class UsageError extends Error {}

export type OptKind = "flag" | "num" | "text" | "list";
export class Args {
	readonly rest: string[] = [];
	private readonly got = new Map<string, string[]>();

	/** opts は「名前: 種類」。無い名前・値の抜け・数でない値は、使い方の誤りにする */
	constructor(argv: string[], private readonly opts: Record<string, OptKind>) {
		for (let i = 0; i < argv.length; i++) {
			const a = argv[i];
			if (a === "--") { this.rest.push(...argv.slice(i + 1)); break; }
			if (!/^--?[A-Za-z]/.test(a)) { this.rest.push(a); continue; }
			const eq = a.indexOf("="), raw = eq < 0 ? a : a.slice(0, eq), name = raw === "-o" ? "out" : raw.replace(/^--/, "");
			const kind = opts[name];
			if (kind === undefined || (raw.startsWith("-") && !raw.startsWith("--") && raw !== "-o"))
				throw new UsageError(`知らない指定: ${raw}${hint(name, Object.keys(opts), "--")}`);
			if (kind === "flag") {
				if (eq >= 0) throw new UsageError(`${raw} に値は付けられない`);
				this.got.set(name, ["1"]);
				continue;
			}
			const v = eq >= 0 ? a.slice(eq + 1) : argv[++i];
			if (v === undefined) throw new UsageError(`${raw} の値が無い`);
			if (kind === "num" && (v.trim() === "" || !Number.isFinite(Number(v)))) throw new UsageError(`${raw} は数で書く: ${v}`);
			this.got.set(name, kind === "list" ? [...this.got.get(name) ?? [], v] : [v]);
		}
	}
	has(n: string): boolean { return this.got.has(n); }
	text(n: string): string | null { return this.got.get(n)?.[0] ?? null; }
	list(n: string): string[] { return this.got.get(n) ?? []; }
	num(n: string, min = -Infinity): number | null {
		const v = this.text(n);
		if (v === null) return null;
		if (Number(v) < min) throw new UsageError(`--${n} は ${min} 以上: ${v}`);
		return Number(v);
	}
	/** 位置で渡す引数。足りない・多いは誤り */
	need(names: string[], more = false): string[] {
		if (this.rest.length < names.length) throw new UsageError(`${names[this.rest.length]} が無い`);
		if (!more && this.rest.length > names.length) throw new UsageError(`余分な引数: ${this.rest.slice(names.length).join(" ")}`);
		return this.rest;
	}
}

function distance(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		row = next;
	}
	return row[b.length];
}
/** 打ち間違いらしい時に、近い名前を示す */
export function hint(word: string, names: string[], mark = ""): string {
	const best = names.map(n => ({ n, d: distance(word.toLowerCase(), n.toLowerCase()) })).sort((a, b) => a.d - b.d)[0];
	return best !== undefined && best.d <= Math.max(1, Math.floor(best.n.length / 3)) ? `（${mark}${best.n} のこと？）` : "";
}

/** 端末での幅（全角は 2） */
export function width(s: string): number {
	let w = 0;
	for (const c of s) w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/u.test(c) ? 2 : 1;
	return w;
}
const pad = (s: string, w: number, right: boolean) => (right ? " ".repeat(Math.max(0, w - width(s))) + s : s + " ".repeat(Math.max(0, w - width(s))));

/** 表。数だけの列は右に寄せる */
export function table(head: string[], rows: string[][]): string {
	const w = head.map((h, i) => Math.max(width(h), ...rows.map(r => width(r[i]))));
	const right = head.map((_, i) => rows.length > 0 && rows.every(r => /^$|^[-+]?[\d.,]/.test(r[i])) && rows.some(r => r[i] !== ""));
	const line = (r: string[]) => ("  " + r.map((c, i) => pad(c, w[i], right[i])).join("  ")).trimEnd();
	return [line(head), "  " + w.map(n => "-".repeat(n)).join("  "), ...rows.map(line)].join("\n");
}

export function csv(head: string[], rows: string[][]): string {
	const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
	return "\ufeff" + [head, ...rows].map(r => r.map(q).join(",")).join("\r\n") + "\r\n";
}

export function num(v: number | null | undefined, digits: number): string {
	return v === null || v === undefined || !Number.isFinite(v) ? "" : v.toFixed(digits);
}
