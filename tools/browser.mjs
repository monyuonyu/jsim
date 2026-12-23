// 画面の試験で使うブラウザ: GPU があれば GPU で、無ければソフトウェアで描く（JSIM_SOFT_GL=1 でソフトウェアに固定）
import { existsSync, readdirSync } from "node:fs";
import { chromium } from "playwright-core";

function chrome() {
	if (process.env.JSIM_CHROME) return process.env.JSIM_CHROME;
	const base = process.env.HOME + "/.cache/ms-playwright/";
	const found = existsSync(base) ? readdirSync(base).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => b.slice(9) - a.slice(9)) : [];
	return found.map(n => base + n + "/chrome-linux64/chrome").find(existsSync);
}

const soft = process.env.JSIM_SOFT_GL === "1" || !existsSync("/dev/dri/renderD128");
const args = soft ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
	: ["--headless=new", "--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist"];

export const URL_DEV = "http://localhost:5199/";
export const launch = () => chromium.launch({ executablePath: chrome(), args });
