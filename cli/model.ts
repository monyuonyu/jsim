/* モデルのファイルを開く・書く。中身の扱いは画面（app/）と同じ物を使う */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { Entity } from "../src/jaamsim/internal.ts";
import { AiTools } from "../app/src/ai-tools.ts";
import { Engine } from "../app/src/engine.ts";
import type { Experiment } from "../app/src/experiment.ts";
import { ModelOps } from "../app/src/model.ts";
import { readElsewhere } from "../app/src/vfs.ts";
import { hint, UsageError } from "./text.ts";

/** ファイルが読めない・書けない（終了コード 4） */
export class FileError extends Error {}
/** モデルの中身の誤り（終了コード 1） */
export class ModelError extends Error {}

readElsewhere(path => (existsSync(path) ? readFileSync(path, "utf8") : null));

export interface Model { file: string; engine: Engine; ops: ModelOps; tools: AiTools; warning: string | null }

function wrap(file: string, engine: Engine): Model {
	const ops = new ModelOps(engine);
	return { file, engine, ops, tools: new AiTools(ops, null as unknown as Experiment), warning: null };
}

export function blank(file: string): Model { return wrap(resolve(file), new Engine()); }

export function readFile(path: string): string {
	try { return readFileSync(path, "utf8"); }
	catch (ex) { throw new FileError(`${path} が読めない（${(ex as { code?: string }).code === "ENOENT" ? "ファイルが無い" : String((ex as Error).message)}）`); }
}

export function open(file: string): Model {
	const path = resolve(file), text = readFile(path);
	if (text.trim() === "") throw new ModelError(`${file} は空のファイル`);
	if (!/^\s*("?(Define|Include|RecordEdits)"?\b|\S+\s+\S+\s*\{)/m.test(text)) throw new ModelError(`${file} はモデル（.cfg）ではないようだ`);
	const m = wrap(path, new Engine());
	try { m.engine.newModel(m.ops.assets.take(text), basename(path), path); }
	catch (ex) { throw new ModelError(`${file} を開けない: ${ex instanceof Error ? ex.message : String(ex)}`); }
	m.warning = m.engine.warning;
	return m;
}

export function textOf(m: Model): string { return m.engine.saveText() + m.ops.assets.block(m.ops.usedShapes()); }

export function write(path: string, data: string | Uint8Array): void {
	try { writeFileSync(path, data); }
	catch (ex) { throw new FileError(`${path} に書けない（${(ex as Error).message}）`); }
}

/** モデルを書く。元のファイルに上書きする時は、前の中身を「名前.bak」に残す */
export function save(m: Model, out: string | null): string {
	const path = out === null ? m.file : resolve(out), text = textOf(m);
	if (!existsSync(dirname(path))) throw new FileError(`フォルダが無い: ${dirname(path)}`);
	if (existsSync(path) && readFileSync(path, "utf8") !== text) {
		try { copyFileSync(path, path + ".bak"); }
		catch (ex) { throw new FileError(`前の中身を残せないので、書かずにやめた: ${(ex as Error).message}`); }
	}
	write(path, text);
	return path;
}

/** 部品を名前で探す。無ければ、近い名前を添えて誤りにする */
export function part(m: Model, name: string): Entity {
	const all = m.ops.visibleObjects(), e = all.find(x => x.getName() === name) ?? m.ops.find(name);
	if (e === null || e === undefined) throw new UsageError(`部品「${name}」が無い${hint(name, all.map(x => x.getName()))}`);
	return e;
}
