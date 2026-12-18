import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";
import { copyFileSync } from "node:fs";

const sdPlugin = "com.claudedeck.approval.sdPlugin";
const isWatching = !!process.env.ROLLUP_WATCH;

export default {
	input: "src/plugin.ts",
	output: {
		file: `${sdPlugin}/bin/plugin.js`,
		format: "es",
		sourcemap: isWatching,
		sourcemapPathTransform: (p, map) => new URL(p, "file://" + map).href,
	},
	plugins: [
		{
			name: "watch-externals",
			buildStart() {
				this.addWatchFile(`${sdPlugin}/manifest.json`);
				this.addWatchFile("hook/claude-hook.cjs");
			},
		},
		typescript({ mapRoot: isWatching ? "./" : undefined }),
		nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
		commonjs(),
		{
			name: "emit-module-package-file-and-hook",
			generateBundle() {
				this.emitFile({ fileName: "package.json", source: `{ "type": "module" }`, type: "asset" });
			},
			writeBundle() {
				// Das Hook-Skript liegt neben dem Plugin, damit Claude Code es immer findet.
				copyFileSync("hook/claude-hook.cjs", `${sdPlugin}/bin/claude-hook.cjs`);
			},
		},
	],
};
