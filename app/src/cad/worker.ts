/* 3D のファイルを裏で読む Web Worker（中身は read.ts） */
import { handle, type Request } from "./read.ts";

self.onmessage = async (ev: MessageEvent<Request>) => { (self as unknown as Worker).postMessage(await handle(ev.data)); };
