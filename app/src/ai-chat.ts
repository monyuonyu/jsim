/*
 * AI チャット。頼む欄（下の帯）はどのタブからでも使え、やり取りは右の「AI」の欄に出る。
 * AI とのやり取りをする窓口は 2 つある:
 * - アプリ版: Electron の本体の側（electron/ai.cjs）。API キーは本体の側だけが持つ
 * - claude.ai のアーティファクト: 見ている人の Claude（ai-web.ts）
 * ふつうのブラウザで開いた時は使えない（API キーを画面の側に置かないため）。
 */
import { t } from "./i18n.ts";
import { webAi } from "./ai-web.ts";
import type { AiTools, ToolResult } from "./ai-tools.ts";
import type { History } from "./history.ts";
import { CATALOG } from "./catalog.ts";

export interface AiEvent { type: string; delta?: string; text?: string; name?: string; input?: unknown }
export interface AiHost {
	/** API キーを入れてもらう窓口か（省けば要る） */
	needsKey?: boolean;
	status(): Promise<{ hasKey: boolean; encrypted: boolean }>;
	setKey(key: string): Promise<boolean>;
	deleteKey(): Promise<boolean>;
	send(text: string): Promise<boolean>;
	stop(): Promise<boolean>;
	reset(): Promise<boolean>;
	onEvent(fn: (ev: AiEvent) => void): void;
	onToolCall(fn: (name: string, input: Record<string, unknown>) => Promise<ToolResult> | ToolResult): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text) e.textContent = text;
	return e;
};

/** AI の印（きらっと光る星） */
export const AI_ICON = `<svg viewBox="0 0 24 24"><path d="M10 3l1.9 5.6L17.5 10.5l-5.6 1.9L10 18l-1.9-5.6L2.5 10.5l5.6-1.9z" fill="currentColor"/><path d="M18.5 14l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z" fill="currentColor"/></svg>`;

/** AI の返事の簡単な書式（**太字**・箇条書き・見出し）。HTML は使わせない */
function renderMarkdown(text: string): HTMLElement {
	const box = el("div", "ai-md");
	for (const line of text.split("\n")) {
		const p = el("div");
		let s = line;
		if (/^#{1,6}\s/.test(s)) { p.className = "ai-h"; s = s.replace(/^#{1,6}\s/, ""); }
		else if (/^\s*[-*]\s/.test(s)) { p.className = "ai-li"; s = "・" + s.replace(/^\s*[-*]\s/, ""); }
		const parts = s.split(/\*\*(.+?)\*\*/g);
		parts.forEach((part, i) => {
			if (i % 2 === 1) p.append(el("b", "", part));
			else p.append(document.createTextNode(part));
		});
		if (s === "") p.innerHTML = "&nbsp;";
		box.append(p);
	}
	return box;
}

/** 部品の種類を、画面の言葉で */
const kind = (type: unknown): string => { const d = CATALOG.find(d => d.id === type); return d === undefined ? String(type) : t(d.label); };

/** 頼む欄に出す、頼みごとの例 */
export interface Suggest { label: string; ask: string }

export class AiChat {
	private host: AiHost | null = null;
	private ready: Promise<void>;
	private readonly log = el("div", "ai-log");
	private readonly head = el("div", "ai-buttons");
	private readonly input = el("textarea", "ai-input");
	private readonly sendBtn = el("button", "ai-send");
	private readonly chips = el("div", "ai-chips");
	private current: { box: HTMLElement; text: string } | null = null;
	busy = false;

	/** 頼んだ時（やり取りの欄を見せる） */
	onAsk: () => void = () => {};
	onBusy: (b: boolean) => void = () => {};
	/** ここでは AI を使えないと分かった時 */
	onUnavailable: () => void = () => {};
	/** 選んでいる部品の名前 */
	selected: () => string[] = () => [];
	suggest: () => Suggest[] = () => [];

	constructor(readonly root: HTMLElement, readonly bar: HTMLElement, readonly tools: AiTools, readonly history: History, readonly toast: (s: string) => void) {
		const app = (window as unknown as { jsimHost?: { ai?: AiHost } }).jsimHost?.ai;
		this.root.append(this.head, this.log);
		this.buildBar();
		this.note(t("Ask the AI to look at, build or change the model, or to run it and explain the results. Each request can be undone in one step."));
		this.ready = (app !== undefined ? Promise.resolve(app) : webAi().catch(() => null)).then(h => {
			this.host = h;
			if (h === null) { this.bar.hidden = true; this.onUnavailable(); this.note(t("The AI cannot be used when jsim is opened as an ordinary web page. Use the app version (Windows / Linux), or open it in Claude.")); return; }
			h.onEvent(ev => this.onEvent(ev));
			h.onToolCall((name, input) => this.tools.run(name, input));
			const reset = el("button", "", t("New conversation"));
			reset.onclick = () => { void h.reset(); this.log.innerHTML = ""; this.current = null; this.note(t("Started a new conversation.")); };
			this.head.append(reset);
			if (h.needsKey !== false) {
				const key = el("button", "", t("API key…"));
				key.onclick = () => void this.askKey();
				this.head.append(key);
			}
		});
	}

	private buildBar(): void {
		const row = el("div", "ai-row"), mark = el("span", "ai-mark");
		mark.innerHTML = AI_ICON;
		this.input.rows = 1;
		this.input.placeholder = t("Ask the AI to build, change or improve the model");
		this.input.setAttribute("aria-label", t("Ask the AI"));
		this.input.oninput = () => this.grow();
		this.input.onkeydown = ev => {
			if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); void this.ask(this.input.value); }
			if (ev.key === "Escape") this.input.blur();
			ev.stopPropagation();
		};
		this.sendBtn.onclick = () => { if (this.busy) void this.host?.stop(); else void this.ask(this.input.value); };
		row.append(mark, this.input, this.sendBtn);
		this.bar.append(this.chips, row);
		this.setBusy(false);
	}
	private grow(): void {
		this.input.style.height = "auto";
		this.input.style.height = `${Math.min(this.input.scrollHeight + 2, 140)}px`;
	}

	focus(): void { this.input.focus(); }

	private chipKey = "";
	/** 頼みごとの例を、今の状態に合わせて出し直す */
	refresh(): void {
		const list = this.busy ? [] : this.suggest(), key = JSON.stringify(list);
		if (key === this.chipKey) return;
		this.chipKey = key;
		this.chips.replaceChildren(...list.map(s => {
			const b = el("button", "ai-chip", s.label);
			b.onclick = () => void this.ask(s.ask);
			return b;
		}));
	}

	async ask(text: string): Promise<void> {
		text = text.trim();
		if (!text || this.busy) return;
		this.onAsk();
		await this.ready;
		if (this.host === null) { this.toast(t("The AI cannot be used here. See the AI panel.")); return; }
		if (this.host.needsKey !== false && !(await this.host.status()).hasKey && !(await this.askKey())) return;
		if (this.input.value.trim() === text) { this.input.value = ""; this.grow(); }
		this.log.append(el("div", "ai-user", text));
		this.log.scrollTop = this.log.scrollHeight;
		this.setBusy(true);
		const sel = this.selected();
		await this.host.send((sel.length > 0 ? `[選んでいる部品: ${sel.slice(0, 30).join(", ")}]\n` : "") + text);
	}

	private note(text: string, cls = "ai-note"): void {
		this.log.append(el("div", cls, text));
		this.log.scrollTop = this.log.scrollHeight;
	}

	private setBusy(b: boolean): void {
		this.busy = b;
		this.sendBtn.innerHTML = b ? `<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/></svg>` : `<svg viewBox="0 0 24 24"><path d="M12 19V6M6 12l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
		this.sendBtn.title = b ? t("Stop") : t("Send");
		this.sendBtn.setAttribute("aria-label", this.sendBtn.title);
		this.bar.classList.toggle("busy", b);
		this.root.classList.toggle("busy", b);
		this.onBusy(b);
		this.refresh();
	}

	private onEvent(ev: AiEvent): void {
		switch (ev.type) {
			case "start":
				// 1 回の依頼でした変更は、「元に戻す」1 回で戻せるように 1 段にまとめる
				this.history.begin();
				break;
			case "text":
				if (!this.current) {
					const box = el("div", "ai-reply");
					this.log.append(box);
					this.current = { box, text: "" };
				}
				this.current.text += ev.delta ?? "";
				this.current.box.replaceChildren(renderMarkdown(this.current.text.trim().replace(/\n{3,}/g, "\n\n")));
				this.log.scrollTop = this.log.scrollHeight;
				break;
			case "tool":
				this.current = null;
				this.note(`🔧 ${toolLabel(ev.name ?? "", ev.input)}`, "ai-tool");
				break;
			case "error":
				this.current = null;
				this.note(ev.text ?? "", "ai-error");
				break;
			case "need_key":
				this.note(t("An API key is needed."), "ai-error");
				break;
			case "bad_key":
				this.note(t("The API key is not valid. Enter it again."), "ai-error");
				void this.askKey();
				break;
			case "done":
				this.current = null;
				this.history.end();
				this.setBusy(false);
				break;
		}
	}

	/** API キーを入れてもらう（送る物の説明つき）。入れたら true */
	private askKey(): Promise<boolean> {
		return new Promise(resolve => {
			const back = el("div", "ai-modal-back");
			const box = el("div", "ai-modal");
			box.append(el("div", "ai-modal-title", t("AI chat: API key")));
			box.append(el("p", "", t("The AI chat uses your own Anthropic API key (console.anthropic.com). Usage is billed to the key's owner.")));
			box.append(el("p", "", t("What is sent: only when you send a request, your request and the model contents the AI reads with its tools go to Anthropic's API. Nothing is sent otherwise.")));
			const inp = el("input");
			inp.type = "password";
			inp.placeholder = "sk-ant-...";
			box.append(inp);
			const row = el("div", "ai-buttons");
			const del = el("button", "", t("Remove the saved key"));
			const cancel = el("button", "", t("Cancel"));
			const ok = el("button", "primary", t("Save"));
			row.append(del, el("span", "ai-spacer"), cancel, ok);
			box.append(row);
			back.append(box);
			document.body.append(back);
			inp.focus();
			const close = (v: boolean) => { back.remove(); resolve(v); };
			cancel.onclick = () => close(false);
			del.onclick = async () => { await this.host!.deleteKey(); this.toast(t("Removed the saved API key.")); close(false); };
			ok.onclick = async () => {
				if (!inp.value.trim()) return;
				await this.host!.setKey(inp.value.trim());
				this.toast(t("Saved the API key."));
				close(true);
			};
			inp.onkeydown = ev => { if (ev.key === "Enter") ok.click(); if (ev.key === "Escape") cancel.click(); ev.stopPropagation(); };
		});
	}
}

function toolLabel(name: string, input: unknown): string {
	const i = (input ?? {}) as Record<string, unknown>;
	switch (name) {
		case "get_model": return t("Looking at the model");
		case "place_object": return t("Placing {0}", kind(i.type));
		case "move_object": return t("Moving {0}", String(i.name));
		case "rename_object": return t("Renaming {0}", String(i.name));
		case "delete_object": return t("Deleting {0}", String(i.name));
		case "connect": return t("Connecting {0} → {1}", String(i.from), String(i.to));
		case "disconnect": return t("Disconnecting {0} → {1}", String(i.from), String(i.to));
		case "set_time": return t("Setting {0} of {1}", String(i.property), String(i.object));
		case "set_property": return t("Setting {0} of {1}", String(i.property), String(i.object));
		case "edit_model": return t("Changing the model ({0} steps)", Array.isArray(i.steps) ? i.steps.length : 0);
		case "run_experiment": return t("Running an experiment ({0} replications)", String(i.replications ?? 10));
		case "run_simulation": return t("Running the simulation for {0} h", String(i.hours));
		case "get_stats": return t("Reading the statistics");
		default: return name;
	}
}
