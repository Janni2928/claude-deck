// Zeigt deine Claude-Nutzung im Terminal - dieselbe Auswertung wie im Plugin.  Aufruf: npm run usage
import { rollup } from "rollup";
import typescript from "@rollup/plugin-typescript";
import nodeResolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import { rmSync, writeFileSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

mkdirSync(".tmp", { recursive: true });
writeFileSync(
	".tmp/entry.js",
	`import { scanUsage, usageSummary, compact } from "../src/usage.js";
const t = Date.now(); await scanUsage(); const ms = Date.now() - t;
for (const r of ["today", "window", "week", "month", "all"]) {
	const u = usageSummary(r);
	console.log(r.padEnd(7), compact(u.tokens).padStart(9), "Tokens |", String(u.messages).padStart(6), "Antworten |", String(u.sessions).padStart(4), "Sitzungen |", String(u.tools).padStart(5), "Werkzeuge");
}
const all = usageSummary("all");
console.log("\\nTop-Projekte:", all.projects.map((p) => p.name + " " + compact(p.value)).join(", "));
console.log("Modelle:", all.models.map((p) => p.name + " " + compact(p.value)).join(", "));
const w = usageSummary("window").window;
console.log("5-h-Fenster:", w.active ? new Date(w.start).toLocaleTimeString("de-DE") + " - " +new Date(w.end).toLocaleTimeString("de-DE") : "keins aktiv");
console.log("Einlesen:", ms, "ms");`,
);
const bundle = await rollup({
	input: ".tmp/entry.js",
	plugins: [typescript({ include: ["src/**/*.ts"] }), nodeResolve({ preferBuiltins: true }), commonjs()],
	onwarn: () => {},
});
await bundle.write({ file: ".tmp/usage.mjs", format: "es" });
await import(pathToFileURL(path.resolve(".tmp/usage.mjs")).href);
rmSync(".tmp", { recursive: true, force: true });
