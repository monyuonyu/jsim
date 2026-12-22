/*
 * claude.ai のアーティファクトとして開いた時の、AI とのやり取り。見ている人の Claude で答える（API キーは要らない）。
 * 会話の中身はこのページが持ち、毎回まとめて渡す。道具はページの中の関数として実行する。
 */
import defs from "../../electron/ai-tools.json";
import type { AiEvent, AiHost } from "./ai-chat.ts";
import type { ToolResult } from "./ai-tools.ts";
import { t } from "./i18n.ts";

interface Turn { role: "user" | "assistant"; content: string }
interface Tool { name: string; description: string; inputSchema: unknown; execute(input: Record<string, unknown>): Promise<string> }
type Sample = ((input: Turn[], opt: object) => Promise<{ text: string; truncated: boolean }>) & { limits(): Promise<{ tools?: { maxCount: number } }> };

/** 使えれば窓口を返す。使えない所（ふつうのブラウザ）では null */
export async function webAi(): Promise<AiHost | null> {
	const c = (window as unknown as { claude?: { use(n: string): Promise<unknown> } }).claude;
	if (c === undefined) return null;
	const sample = await c.use("sample").catch(() => null) as Sample | null;
	if (sample === null || (await sample.limits().catch(() => null))?.tools === undefined) return null;
	let turns: Turn[] = [], ctl: AbortController | null = null;
	let emit: (ev: AiEvent) => void = () => {}, call: (name: string, input: Record<string, unknown>) => Promise<ToolResult> | ToolResult = () => ({ text: "", isError: true });
	const tools: Tool[] = defs.tools.map(d => ({
		name: d.name, description: d.description, inputSchema: d.inputSchema,
		execute: async input => {
			if (ctl === null || ctl.signal.aborted) throw new Error("stopped");
			emit({ type: "tool", name: d.name, input });
			const r = await call(d.name, input);
			if (r.isError) throw new Error(r.text);
			return r.text.length > 30000 ? r.text.slice(0, 30000) + "…（長いので切った）" : r.text;
		},
	}));
	const why: Record<string, string> = {
		not_granted: t("Claude was not allowed to be used on this page."), rate_limited: t("Too many requests, or the usage limit was reached. Wait a little and send it again."),
		session_expired: t("Sign in to Claude again."), refused: t("The AI did not answer this request."),
	};
	const send = async (text: string) => {
		const my = ctl = new AbortController(), asked: Turn = { role: "user", content: text };
		emit({ type: "start" });
		try {
			while (turns.length > 24) turns = turns.slice(2);
			const r = await sample([{ role: "user", content: defs.system }, ...turns, asked], { signal: my.signal, tools, onText: ({ delta }: { delta: string }) => emit({ type: "text", delta }) });
			turns.push(asked, { role: "assistant", content: r.text });
			if (r.truncated) emit({ type: "error", text: t("The answer was cut short. Send \"continue\" to go on.") });
		}
		catch (e) {
			const { code, text: part } = e as { code?: string; text?: string };
			if (part) turns.push(asked, { role: "assistant", content: part });
			emit({ type: "error", text: code === "cancelled" ? t("Stopped.") : why[code ?? ""] ?? t("The AI could not answer. Send it again.") + ` (${code ?? String(e)})` });
		}
		if (ctl === my) ctl = null;
		emit({ type: "done" });
	};
	return {
		needsKey: false,
		status: async () => ({ hasKey: true, encrypted: true }), setKey: async () => false, deleteKey: async () => false,
		send: async text => { if (ctl !== null) return false; void send(text); return true; },
		stop: async () => { ctl?.abort(); return true; },
		reset: async () => { ctl?.abort(); turns = []; return true; },
		onEvent: fn => { emit = fn; }, onToolCall: fn => { call = fn; },
	};
}
