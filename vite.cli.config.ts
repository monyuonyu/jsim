import { defineConfig } from "vite";

// コマンド（cli/）を 1 つのファイルにまとめる。部品の定義（resources/inputs）も中に入る
export default defineConfig({
	build: { ssr: "cli/main.ts", outDir: "dist/cli", emptyOutDir: true, target: "node22", rollupOptions: { output: { entryFileNames: "jsim.mjs", codeSplitting: false } } },
	ssr: { noExternal: true, external: ["playwright-core", "occt-import-js"] },
});
