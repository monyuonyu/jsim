// 配布物の仕上げ: アプリの実行ファイルを、コマンドとしても使えるようにする
const fs = require("node:fs");
const path = require("node:path");

exports.default = async ({ appOutDir, electronPlatformName }) => {
	if (electronPlatformName === "win32") {
		// Windows の jsim.exe は画面用で、文字を出す窓とつながらない。bin/jsim.cmd がコマンドの入口
		fs.mkdirSync(path.join(appOutDir, "bin"), { recursive: true });
		fs.copyFileSync(path.join(__dirname, "jsim.cmd"), path.join(appOutDir, "bin", "jsim.cmd"));
	}
	else if (electronPlatformName === "linux") {
		const app = path.join(appOutDir, "jsim");
		fs.renameSync(app, app + ".bin");
		fs.copyFileSync(path.join(__dirname, "launch.sh"), app);
		fs.chmodSync(app, 0o755);
	}
};
