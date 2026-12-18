// Baut den Selbsttest und führt ihn aus – mit einem leeren Test-Benutzerordner,
// damit dein echter Verlauf und deine Claude-Einstellungen unberührt bleiben.  Aufruf: npm test
import { rollup } from "rollup";
import typescript from "@rollup/plugin-typescript";
import nodeResolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const bundle = await rollup({
	input: "test/selftest.ts",
	plugins: [typescript({ include: ["src/**/*.ts", "test/**/*.ts"], noEmitOnError: true }), nodeResolve({ preferBuiltins: true, exportConditions: ["node"] }), commonjs()],
	onwarn: () => {},
});
await bundle.write({ file: ".tmp/selftest.mjs", format: "es" });

const home = mkdtempSync(path.join(os.tmpdir(), "claude-deck-test-"));
const res = spawnSync(process.execPath, [".tmp/selftest.mjs", path.resolve("hook/claude-hook.cjs")], {
	stdio: "inherit",
	env: { ...process.env, USERPROFILE: home, HOME: home },
});
rmSync(home, { recursive: true, force: true });
rmSync(".tmp", { recursive: true, force: true });
process.exit(res.status ?? 1);
