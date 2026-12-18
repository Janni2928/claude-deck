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

const s = stats("all");
console.log(`\nStatistik im Test: ${s.allowed} frei, ${s.denied} abgelehnt, ${s.total} gesamt`);
console.log(`\n${passed} Tests bestanden ✓`);
process.exit(0);
