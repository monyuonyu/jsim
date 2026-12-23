// 画面から使える、ファイルの開く・保存（Electron で動いている時だけ window.jsimHost がある）
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("jsimHost", {
	openModel: () => ipcRenderer.invoke("open-model"),
	firstModel: () => ipcRenderer.invoke("first-model"),
	saveModel: (path, text, as) => ipcRenderer.invoke("save-model", { path, text, as }),
	saveReport: (name, html) => ipcRenderer.invoke("save-report", { name, html }),
	relaunchSoftGL: () => ipcRenderer.invoke("relaunch-soft-gl"),
	onCloseRequest: fn => ipcRenderer.on("app:close-request", () => { ipcRenderer.invoke("app:close-ack"); fn(); }),
	confirmClose: (message, buttons) => ipcRenderer.invoke("app:confirm-close", message, buttons),
	ask: (message, buttons) => ipcRenderer.invoke("app:ask", message, buttons),
	closeNow: () => ipcRenderer.invoke("app:close-now"),
	cancelClose: () => {},
	// AI チャット（キーは本体の側だけが持つ）
	ai: {
		status: () => ipcRenderer.invoke("ai:status"),
		setKey: key => ipcRenderer.invoke("ai:set-key", key),
		deleteKey: () => ipcRenderer.invoke("ai:delete-key"),
		send: text => ipcRenderer.invoke("ai:send", text),
		stop: () => ipcRenderer.invoke("ai:stop"),
		reset: () => ipcRenderer.invoke("ai:reset"),
		onEvent: fn => ipcRenderer.on("ai:event", (_e, ev) => fn(ev)),
		onToolCall: fn => ipcRenderer.on("ai:tool-call", async (_e, call) => {
			let result;
			try { result = await fn(call.name, call.input); }
			catch (err) { result = { text: String(err && err.message || err), isError: true }; }
			ipcRenderer.invoke("ai:tool-result", call.id, result);
		}),
	},
});
