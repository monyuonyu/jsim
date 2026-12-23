/*
 * 資源（部品の定義・アイコン・形）を、ブラウザの中から計算の部分に読ませる。
 * 計算の部分はファイルを URI で読むので、"file:/res/..." を、アプリに同梱した中身に振り向ける。
 */
import { InputAgent, JFile, URI } from "../../src/jaamsim/internal.ts";

const texts = import.meta.glob("../../resources/inputs/*", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const urls = import.meta.glob("../../resources/{images,shapes}/**/*", { query: "?url", import: "default", eager: true }) as Record<string, string>;

const RES = "/res/";
const PREFIX = "../../resources/";

/** 利用者のファイル（開いたモデルなど）。道 → 中身 */
const userFiles = new Map<string, string>();

/** 上のどれにも無い時に読みに行く所（コマンドでは、ディスクのファイル） */
let elsewhere: (path: string) => string | null = () => null;
export function readElsewhere(read: typeof elsewhere): void { elsewhere = read; }

/** Windows の C:\… を、URI の道と同じ /C:/… にする（計算の部分は URI の道で探しに来る） */
const uriPath = (path: string): string => (/^[A-Za-z]:[\\/]/.test(path) ? "/" + path.replace(/\\/g, "/") : path);

export function putUserFile(path: string, text: string): void {
	userFiles.set(uriPath(path), text);
}

/** 資源の画像・形の URL（画面で使う） */
export function resourceUrl(resPath: string): string | undefined {
	return urls[PREFIX + resPath.replace(/^<res>\//, "")];
}

export function installVfs(): void {
	InputAgent.setResRoot(new URI("file", RES, null));
	InputAgent.setFileReader((uri: URI) => {
		const path = (uri.getPath() as string | null) ?? decodeURIComponent(String(uri).replace(/^file:/, ""));
		if (path.startsWith(RES)) {
			const key = PREFIX + path.substring(RES.length);
			if (key in texts) return texts[key];
			if (key in urls) return "";  // 画像などは、あるかどうかだけを見る
		}
		// まだファイルになっていない新しいモデルでは、道が付かない（名前だけになる）
		const u = userFiles.get(path) ?? userFiles.get("/model/" + path.substring(path.lastIndexOf("/") + 1));
		if (u !== undefined) return u;
		const e = elsewhere(JFile.osPath(path));
		if (e !== null) return e;
		throw new Error(`${path} (No such file or directory)`);
	});
}
