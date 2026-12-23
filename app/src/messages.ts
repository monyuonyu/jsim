/* 計算の部分が出す文（入力の誤りなど）を、画面と同じ言語にする。辞書は src/i18n/<言語>.json */
import { I18n } from "../../src/jaamsim/internal.ts";
import ja from "../../src/i18n/ja.json";
import { CATALOG } from "./catalog.ts";
import { t } from "./i18n.ts";

I18n.addDictionary("ja", ja);
export function speak(lang: string): void { I18n.setLanguage(lang); }

/** 計算の部分が出した入力の誤りを、画面の言葉にする。設定の名前は、右の欄に出る名前に替える */
export function plain(errors: string): string {
	const labels = new Map(CATALOG.flatMap(d => d.props).map(p => [p.key, p.label]));
	const lines = errors.split("\n").map(l => l.trim()).filter(l => l !== "").map(line => {
		const text = line.replace(/^(Validation Error|入力の誤り) - /, ""), part = /^(.+?): /.exec(text)?.[1];
		if (part && /['「]NextComponent(List)?['」]/.test(text) && /provided|空/.test(text)) return t("{0} is not connected to anything yet. Hold A and drag from it to the next object.", part);
		return text.replace(/(['「])(\w+)(['」])/g, (all, open, key, close) => (labels.has(key) ? open + t(labels.get(key)!) + close : all));
	});
	return [...new Set(lines)].join("\n");
}
