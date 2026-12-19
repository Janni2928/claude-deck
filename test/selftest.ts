/**
 * Selbsttest ohne Stream Deck: startet den Plugin-Server auf einem Testport und spielt
 * echte Hook-Aufrufe durch (node test/run.mjs).
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { hub } from "../src/state.js";
import { startServer } from "../src/server.js";
import { recent, stats } from "../src/history.js";
import { compact, scanUsage, usageSummary } from "../src/usage.js";
import { getLimits } from "../src/limits.js";
import { inQuietHours } from "../src/sound.js";
import { ensureHook, installHook, uninstallHook } from "../src/claude.js";
import * as draw from "../src/render.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 27699;
const HOOK = process.argv[2];

function hook(args: string[], input: object): Promise<string> {
	return new Promise((resolve) => {
		const p = spawn(process.execPath, [HOOK, ...args], { stdio: ["pipe", "pipe", "inherit"] });
		let out = "";
		p.stdout.on("data", (d) => (out += d));
		p.on("close", () => resolve(out.trim()));
		p.stdin.end(JSON.stringify(input));
	});
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond: () => boolean) => {
	for (let i = 0; i < 100 && !cond(); i++) await wait(20);
	assert.ok(cond(), "Zeitüberschreitung beim Warten");
};

const req = (cmd: string, extra: object = {}) => ({
	session_id: "s1",
	cwd: "C:/Projekte/demo",
	hook_event_name: "PermissionRequest",
	tool_name: "Bash",
	tool_input: { command: cmd },
	permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: cmd }], behavior: "allow", destination: "localSettings" }],
	...extra,
});

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
	await fn();
	passed++;
	console.log("  ✓ " + name);
}

hub.globals = { ...hub.globals, port: PORT, timeoutSec: 3, paused: false };
startServer(PORT);
await wait(200);

await test("Freigeben", async () => {
	const p = hook(["permission", String(PORT)], req("echo 1"));
	await waitFor(() => hub.pending.length === 1);
	assert.equal(hub.current?.detail, "echo 1");
	assert.equal(hub.current?.project, "demo");
	hub.decide({ behavior: "allow" }, "allow");
	assert.deepEqual(JSON.parse(await p), { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
});

await test("Immer erlauben gibt Regelvorschlag weiter", async () => {
	const p = hook(["permission", String(PORT)], req("npm test"));
	await waitFor(() => hub.pending.length === 1);
	assert.equal(hub.current?.canAlways, true);
	hub.decide({ behavior: "allow", always: true }, "always");
	const out = JSON.parse(await p);
	assert.equal(out.hookSpecificOutput.decision.behavior, "allow");
	assert.equal(out.hookSpecificOutput.decision.updatedPermissions[0].rules[0].ruleContent, "npm test");
});

await test("Ablehnen + Stoppen", async () => {
	const p = hook(["permission", String(PORT)], req("rm -rf x"));
	await waitFor(() => hub.pending.length === 1);
	hub.decide({ behavior: "deny", interrupt: true }, "stop");
	const d = JSON.parse(await p).hookSpecificOutput.decision;
	assert.equal(d.behavior, "deny");
	assert.equal(d.interrupt, true);
});

await test("Blättern + mehrere Anfragen", async () => {
	const a = hook(["permission", String(PORT)], req("eins"));
	const b = hook(["permission", String(PORT)], req("zwei", { session_id: "s2" }));
	await waitFor(() => hub.pending.length === 2);
	hub.select(1);
	const second = hub.current?.detail;
	hub.decide({ behavior: "deny" }, "deny");
	assert.equal(hub.pending.length, 1);
	hub.decideAll({ behavior: "allow" }, "allow");
	const outs = [await a, await b].map((o) => JSON.parse(o).hookSpecificOutput.decision.behavior).sort();
	assert.deepEqual(outs, ["allow", "deny"]);
	assert.ok(second === "eins" || second === "zwei");
});

await test("In Claude beantwortet → PostToolUse räumt nur die passende Anfrage ab", async () => {
	const a = hook(["permission", String(PORT)], req("ls"));
	const b = hook(["permission", String(PORT)], req("pwd"));
	await waitFor(() => hub.pending.length === 2);
	await hook(["status", "working", String(PORT)], { hook_event_name: "PostToolUse", session_id: "s1", tool_name: "Bash", tool_input: { command: "ls" } });
	await waitFor(() => hub.pending.length === 1);
	assert.equal(hub.current?.detail, "pwd");
	assert.equal(await a, ""); // keine Ausgabe = Claude entscheidet selbst
	hub.decideAll({ behavior: "allow" }, "allow");
	await b;
});

await test("Zeitablauf → Claude fragt selbst", async () => {
	const out = await hook(["permission", String(PORT)], req("sleep"));
	assert.equal(out, "");
	assert.equal(recent(1)[0].outcome, "timeout");
});

await test("Pause → sofort an Claude", async () => {
	hub.globals = { ...hub.globals, paused: true };
	const t = Date.now();
	assert.equal(await hook(["permission", String(PORT)], req("x")), "");
	assert.ok(Date.now() - t < 2000);
	hub.globals = { ...hub.globals, paused: false };
});

await test("Status & Aktivität", async () => {
	await hook(["status", "working", String(PORT)], { hook_event_name: "PreToolUse", session_id: "s1", cwd: "C:/x/claude-deck", tool_name: "mcp__github__create_issue" });
	assert.equal(hub.status, "working");
	assert.equal(hub.activity.tool, "create_issue");
	assert.equal(hub.activity.project, "claude-deck");
	await hook(["status", "done", String(PORT)], { hook_event_name: "Stop", session_id: "s1" });
	assert.equal(hub.status, "done");
});

await test("Browser-Anfragen werden abgelehnt", async () => {
	const r = await fetch(`http://127.0.0.1:${PORT}/permission`, { method: "POST", headers: { Origin: "http://evil.example" }, body: "{}" });
	assert.equal(r.status, 403);
});

await test("Plugin aus → Hook beendet sich sofort ohne Ausgabe", async () => {
	const p = spawn(process.execPath, [HOOK, "permission", "1"], { stdio: ["pipe", "pipe", "inherit"] });
	let out = "";
	p.stdout.on("data", (d) => (out += d));
	p.stdin.end("{}");
	await new Promise((r) => p.on("close", r));
	assert.equal(out, "");
});

await test("Nutzung: zählt Tokens, entfernt Doppelte, liest nur Neues nach", async () => {
	const dir = path.join(os.homedir(), ".claude", "projects", "C--demo");
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, "s1.jsonl");
	const now = new Date().toISOString();
	const line = (id: string, out: number, tools = 0) =>
		JSON.stringify({
			type: "assistant",
			timestamp: now,
			sessionId: "s1",
			cwd: "C:/Projekte/demo",
			message: {
				id,
				model: "claude-opus-5-5",
				content: Array.from({ length: tools }, () => ({ type: "tool_use" })),
				usage: { input_tokens: 10, output_tokens: out, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000 },
			},
		});
	// msg_a kommt zweimal vor (zwei Inhaltsblöcke derselben Antwort), dazu eine halbe Zeile am Ende
	fs.writeFileSync(file, [line("msg_a", 100, 1), line("msg_a", 100, 1), line("msg_b", 50)].join("\n") + "\n" + '{"type":"assis');
	await scanUsage();
	let u = usageSummary("today");
	assert.equal(u.messages, 2);
	assert.equal(u.tokens, 10 + 100 + 5 + 10 + 50 + 5);
	assert.equal(u.cacheRead, 2000);
	assert.equal(u.tools, 2);
	assert.equal(u.projects[0].name, "demo");
	assert.equal(u.models[0].name, "Opus 5.5");
	assert.ok(u.window.active);

	// Rest der halben Zeile + neue Antwort anhängen → nur das Neue wird gezählt
	fs.writeFileSync(file, [line("msg_a", 100, 1), line("msg_a", 100, 1), line("msg_b", 50), line("msg_c", 7)].join("\n") + "\n");
	await scanUsage();
	u = usageSummary("today");
	assert.equal(u.messages, 3);
	assert.equal(compact(3_456_789), "3,5 M");
	assert.equal(compact(12_300), "12,3 k");
});

await test("Limit: Statuszeile → Plugin → Ring-Daten", async () => {
	const in2h = Math.floor(Date.now() / 1000) + 7200;
	const out = await hook(["statusline", String(PORT)], {
		model: { display_name: "Opus" },
		rate_limits: { five_hour: { used_percentage: 23.5, resets_at: in2h }, seven_day: { used_percentage: 41.2, resets_at: in2h + 86400 } },
	});
	assert.equal(out, "Claude Deck · 5h 77 % frei · Woche 59 % frei");
	const l = getLimits();
	assert.equal(l.fiveHour?.used, 23.5);
	assert.equal(l.sevenDay?.resetsAt, (in2h + 86400) * 1000);
	assert.ok(l.updated > 0);
	// Nach dem Reset zählt das Fenster wieder als frei
	assert.equal(getLimits(Date.now() + 3 * 3600_000).fiveHour?.used, 0);
	// Ohne Abo-Daten: Statuszeile bleibt ruhig, alter Stand bleibt
	assert.equal(await hook(["statusline", String(PORT)], { model: {} }), "Claude Deck");
	assert.equal(getLimits().fiveHour?.used, 23.5);
	assert.ok(draw.limitKey(l, "both").startsWith("data:image/svg+xml"));
});

await test("Verbinden trägt Statuszeile ein – eine eigene bleibt unangetastet", async () => {
	const file = path.join(os.homedir(), ".claude", "settings.json");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify({ theme: "dark" }));
	installHook();
	let s = JSON.parse(fs.readFileSync(file, "utf8"));
	assert.match(s.statusLine.command, /claude-hook\.cjs" statusline 27699$/);
	assert.equal(s.theme, "dark");
	assert.equal(ensureHook(), "ok");
	// Fremde Statuszeile: wird nicht ersetzt, und ensureHook meldet trotzdem ok
	s.statusLine = { type: "command", command: "my-statusline.sh" };
	fs.writeFileSync(file, JSON.stringify(s));
	assert.equal(ensureHook(), "ok");
	installHook();
	assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).statusLine.command, "my-statusline.sh");
	// Alte Version ohne Statuszeile → wird still nachgerüstet
	delete s.statusLine;
	fs.writeFileSync(file, JSON.stringify(s));
	assert.equal(ensureHook(), "repaired");
	assert.ok(JSON.parse(fs.readFileSync(file, "utf8")).statusLine);
	uninstallHook();
	s = JSON.parse(fs.readFileSync(file, "utf8"));
	assert.equal(s.statusLine, undefined);
	assert.equal(s.hooks, undefined);
});

await test("Zeitablauf → auf Wunsch ablehnen (mit Hinweis an Claude)", async () => {
	hub.globals = { ...hub.globals, timeoutSec: 1, timeoutAction: "deny" };
	const out = JSON.parse(await hook(["permission", String(PORT)], req("sleep 1")));
	assert.equal(out.hookSpecificOutput.decision.behavior, "deny");
	assert.match(out.hookSpecificOutput.decision.message, /automatisch abgelehnt/);
	hub.globals = { ...hub.globals, timeoutSec: 3, timeoutAction: "ask" };
});

await test("Ruhezeit: auch über Mitternacht", async () => {
	const g = { ...hub.globals, quietEnabled: true, quietFrom: 22, quietTo: 7 };
	const at = (h: number) => new Date(2026, 0, 1, h, 30);
	assert.equal(inQuietHours(at(23), g), true);
	assert.equal(inQuietHours(at(3), g), true);
	assert.equal(inQuietHours(at(7), g), false);
	assert.equal(inQuietHours(at(12), g), false);
	assert.equal(inQuietHours(at(13), { ...g, quietFrom: 12, quietTo: 14 }), true);
	assert.equal(inQuietHours(at(23), { ...g, quietEnabled: false }), false);
});

const s = stats("all");
console.log(`\nStatistik im Test: ${s.allowed} frei, ${s.denied} abgelehnt, ${s.total} gesamt`);
console.log(`\n${passed} Tests bestanden ✓`);
process.exit(0);
