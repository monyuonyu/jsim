// AI チャット（Electron の本体の側）。Claude Agent SDK（同梱の claude）で AI とやり取りし、
// AI が使う道具は画面の側（app/src/ai-tools.ts）で実行してもらう。KiCad・FreeCAD の AI チャットと同じ作り。
//
// - API キーは利用者が入れた物だけを使う。OS の鍵の仕組み（safeStorage）で暗号にして、利用者のデータの場所に置く。
//   画面の側にはキーを渡さない。
// - AI に送るのは、利用者が依頼した時の依頼の文と、AI が道具で読んだモデルの内容だけ（送り先は Anthropic の API）。
// - claude には jsim の道具だけを使わせる（ファイルやコマンドの道具は渡さない。利用者の設定も読ませない）。
const { app, ipcMain, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const MODEL = "opus";   // いちばん新しい Opus

// 本人用: この環境変数に Claude の長期トークン（claude setup-token で発行）があれば、API キーの代わりに使う。
// KiCad・FreeCAD の AI チャットと同じ名前。起動した時に読んで、すぐ環境から消す
const TOKEN_ENV = "JA_CLAUDE_OAUTH_TOKEN";
const oauthToken = (process.env[TOKEN_ENV] || "").trim() || null;
delete process.env[TOKEN_ENV];
const MAX_TURNS = 60;   // 1 回の依頼で道具を呼んで進められる回数の上限

// 助手への説明と道具の定義は、画面の側（ブラウザ版）と共通
const { system: SYSTEM, tools: TOOLS } = require("./ai-tools.json");

const keyFile = () => path.join(app.getPath("userData"), "ai-api-key.bin");

function loadKey() {
	try {
		const buf = fs.readFileSync(keyFile());
		return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString("utf8");
	}
	catch {
		return null;
	}
}

function saveKey(key) {
	const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(key) : Buffer.from(key, "utf8");
	fs.mkdirSync(path.dirname(keyFile()), { recursive: true });
	fs.writeFileSync(keyFile(), data, { mode: 0o600 });
}

let sessionId = null;   // 会話の続き（claude の会話の ID）
let abort = null;
let toolSeq = 0;
let sender = null;     // 今の依頼を出した画面
const pendingTools = new Map();

/** 画面の側で道具を実行してもらい、結果を待つ */
function callTool(name, input) {
	const id = ++toolSeq;
	return new Promise(resolve => {
		pendingTools.set(id, resolve);
		sender.send("ai:tool-call", { id, name, input });
	});
}

/** 同梱の claude の場所。asar の中のものは実行できないので、外に出した物（app.asar.unpacked）を指す */
function claudePath() {
	const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
	let dir;
	try { dir = path.dirname(require.resolve(`${pkg}/package.json`)); }
	catch { return undefined; }   // 無ければ SDK に任せる
	dir = dir.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
	for (const name of ["claude.exe", "claude"]) {
		const f = path.join(dir, name);
		if (fs.existsSync(f)) return f;
	}
	return undefined;
}

let sdk = null;
let server = null;
async function loadSdk() {
	if (sdk) return;
	sdk = await import("@anthropic-ai/claude-agent-sdk");
	const { z } = await import("zod");
	const tools = TOOLS.map(({ name, description, inputSchema }) => sdk.tool(name, description, z.fromJSONSchema(inputSchema).shape, async input => {
		sender.send("ai:event", { type: "tool", name, input });
		const r = await callTool(name, input);
		return { content: [{ type: "text", text: r.text }], isError: !!r.isError };
	}));
	server = sdk.createSdkMcpServer({ name: "jsim", version: "1", tools });
}

function options(key) {
	const env = { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false" };
	delete env.ANTHROPIC_API_KEY;
	delete env.CLAUDE_CODE_OAUTH_TOKEN;
	if (oauthToken) env.CLAUDE_CODE_OAUTH_TOKEN = oauthToken;
	else env.ANTHROPIC_API_KEY = key;
	const cwd = path.join(app.getPath("userData"), "ai-work");
	fs.mkdirSync(cwd, { recursive: true });
	return {
		model: MODEL, systemPrompt: SYSTEM,
		pathToClaudeCodeExecutable: claudePath(),
		tools: [], allowedTools: ["mcp__jsim__*"], permissionMode: "dontAsk",
		mcpServers: { jsim: server }, strictMcpConfig: true, settingSources: [],
		cwd, maxTurns: MAX_TURNS, env, includePartialMessages: true,
		abortController: abort, ...(sessionId ? { resume: sessionId } : {}),
	};
}

const AUTH_ERRORS = ["authentication_failed", "oauth_org_not_allowed"];

async function runTurn(text) {
	const key = oauthToken ? null : loadKey();
	if (!oauthToken && !key) {
		sender.send("ai:event", { type: "need_key" });
		return;
	}
	abort = new AbortController();
	sender.send("ai:event", { type: "start" });
	let error = null, authFailed = false;
	try {
		await loadSdk();
		for await (const m of sdk.query({ prompt: text, options: options(key) })) {
			if (m.session_id) sessionId = m.session_id;
			if (m.type === "stream_event" && !m.parent_tool_use_id) {
				const ev = m.event;
				if (ev.type === "content_block_delta" && ev.delta.type === "text_delta")
					sender.send("ai:event", { type: "text", delta: ev.delta.text });
			}
			else if (m.type === "assistant" && m.error) {
				if (AUTH_ERRORS.includes(m.error)) authFailed = true;
				else if (m.error === "rate_limit") error = "使いすぎの制限に当たった。少し待ってから送り直す";
				else if (m.error === "billing_error") error = "API の支払いの設定を確かめる（残高が無いなど）";
				else error = `API の誤り（${m.error}）`;
			}
			else if (m.type === "result") {
				if (m.subtype === "error_max_turns")
					error = `やり取りの回数の上限（${MAX_TURNS} 回）に達したので、途中で止めた。続けるには「続けて」と送る`;
				else if (m.is_error && !error && !authFailed) {
					const t = (m.subtype === "success" ? m.result : "") || m.subtype || "AI の回が失敗した";
					if (/401|authenticat/i.test(t)) authFailed = true;
					else error = t;
				}
			}
		}
	}
	catch (err) {
		if (abort.signal.aborted) error = "止めた";
		else if (/401|authenticat/i.test(String(err && err.message))) authFailed = true;
		else error = String(err && err.message || err);
	}
	finally {
		abort = null;
	}
	if (authFailed && oauthToken)
		error = `長期トークン（${TOKEN_ENV}）が正しくないか、期限が切れています。claude setup-token で発行し直してください`;
	else if (authFailed) sender.send("ai:event", { type: "bad_key" });
	if (error) sender.send("ai:event", { type: "error", text: error });
	sender.send("ai:event", { type: "done" });
}

function stopTools(why) {
	for (const [, resolve] of pendingTools) resolve({ text: why, isError: true });
	pendingTools.clear();
}

function setupAi() {
	ipcMain.handle("ai:status", () => ({ hasKey: !!oauthToken || !!loadKey(), encrypted: safeStorage.isEncryptionAvailable() }));
	ipcMain.handle("ai:set-key", (_e, key) => {
		key = String(key || "").trim();
		if (!key) return false;
		saveKey(key);
		return true;
	});
	ipcMain.handle("ai:delete-key", () => {
		try { fs.unlinkSync(keyFile()); } catch { /* 無ければよい */ }
		return true;
	});
	ipcMain.handle("ai:reset", () => {
		if (abort) abort.abort();
		stopTools("会話を始め直した");
		sessionId = null;
		return true;
	});
	ipcMain.handle("ai:stop", () => {
		if (abort) abort.abort();
		stopTools("止めた");
		return true;
	});
	ipcMain.handle("ai:send", (e, text) => {
		if (abort) return false;   // 走っている間は受けない
		sender = e.sender;
		void runTurn(String(text || ""));
		return true;
	});
	ipcMain.handle("ai:tool-result", (_e, id, result) => {
		const resolve = pendingTools.get(id);
		pendingTools.delete(id);
		if (resolve) resolve(result);
		return true;
	});
}

module.exports = { setupAi };
