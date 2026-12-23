/* 「部品.設定=値」の読み取りと、時間の書き方 */
import type { Entity } from "../src/jaamsim/internal.ts";
import { DISTS, type DistKind, type TimeSpec, type TimeUnitName } from "../app/src/model.ts";
import { t } from "../app/src/i18n.ts";
import { ModelError, part, type Model } from "./model.ts";
import { hint, UsageError } from "./text.ts";

const UNITS: Record<string, TimeUnitName> = { s: "s", 秒: "s", min: "min", 分: "min", h: "h", 時間: "h" };

/** 「10 s」「exp 6 s」「tri 8 10 14 s」のような書き方。違う書き方なら null */
export function parseTime(text: string): TimeSpec | null {
	const m = text.trim().match(/^([a-z]+\s+)?((?:[-+.\deE]+[\s,]+)*[-+.\deE]+)\s*(s|min|h|秒|分|時間)$/);
	if (m === null) return null;
	const kind = (m[1]?.trim() ?? "const") as DistKind, params = m[2].split(/[\s,]+/).map(Number);
	if (!(kind in DISTS)) throw new UsageError(`分布「${kind}」は無い。使えるのは ${Object.keys(DISTS).join("・")}`);
	const want = DISTS[kind].params;
	if (params.length !== want.length || params.some(v => !Number.isFinite(v)))
		throw new UsageError(`${kind} には数が ${want.length} 個要る（${want.map(p => t(p.label)).join("、")}）: ${text}`);
	return { kind, params, unit: UNITS[m[3]] };
}
export const showTime = (s: TimeSpec): string => s.raw ?? `${s.kind === "const" ? "" : s.kind + " "}${s.params.join(" ")} ${s.unit}`;

/** 「部品.設定=値」を分ける（部品の名前に「.」や「=」があってもよいように、部品の名前から当てる） */
export function assignment(m: Model, text: string): { ent: Entity; key: string; value: string } {
	const names = m.ops.visibleObjects().map(e => e.getName()).sort((a, b) => b.length - a.length);
	const name = names.find(n => text.startsWith(n + "."));
	const eq = text.indexOf("=", name === undefined ? 0 : name.length + 1);
	if (eq < 0) throw new UsageError(`「部品.設定=値」の形で書く: ${text}`);
	const left = text.slice(0, eq), dot = name === undefined ? left.lastIndexOf(".") : name.length;
	if (dot <= 0) throw new UsageError(`「部品.設定=値」の形で書く: ${text}`);
	return { ent: part(m, left.slice(0, dot)), key: left.slice(dot + 1).trim(), value: text.slice(eq + 1).trim() };
}

const keywords = (e: Entity): string[] => e.getEditableInputs().map(i => i.getKeyword());

/** 設定を 1 つ変える。時間の欄は「tri 8 10 14 s」の書き方も受ける。変えた後の値を返す */
export function assign(m: Model, ent: Entity, key: string, value: string): string {
	if (ent.getInput(key) === null) throw new UsageError(`${ent.getName()} に「${key}」という設定は無い${hint(key, keywords(ent))}。一覧は jsim get で`);
	const isTime = m.ops.defOf(ent)?.props.some(p => p.key === key && p.kind === "time") === true, spec = isTime ? parseTime(value) : null;
	try {
		if (spec !== null) m.ops.setTime(ent, key, spec);
		else m.engine.setInput(ent, key, value);
	}
	catch (ex) { throw new ModelError(`${ent.getName()}.${key} に「${value}」は入れられない: ${ex instanceof Error ? ex.message.trim() : String(ex)}`); }
	return shown(m, ent, key);
}
/** 設定の今の値（時間の欄は、書く時と同じ書き方で） */
export function shown(m: Model, ent: Entity, key: string): string {
	const p = m.ops.defOf(ent)?.props.find(x => x.key === key);
	if (p?.kind === "time") return showTime(m.ops.getTime(ent, key)).replace(/\s+/g, " ").trim();
	return m.engine.getInputString(ent, key).replace(/\s+/g, " ").trim();
}
