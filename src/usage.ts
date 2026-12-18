import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { hub } from "./state.js";

/**
 * Liest die Claude-Code-Verläufe (~/.claude/projects/**.jsonl) und rechnet daraus deine Nutzung aus.
 * Alles bleibt lokal. Gelesen wird inkrementell: nur was seit dem letzten Mal neu dazukam.
 */

interface Msg {
	t: number;
	input: number;
	output: number;
	cacheWrite: number;
	cacheRead: number;
	model: string;
	project: string;
	session: string;
	tools: number;
}

const ROOT = path.join(os.homedir(), ".claude", "projects");
const offsets = new Map<string, number>();
const byId = new Map<string, Msg>();
let messages: Msg[] = [];
let scanning = false;
let lastScan = 0;
let ready = false;

/** Alle .jsonl-Dateien (auch Unterordner wie subagents/). */
function listFiles(dir: string, out: string[] = []): string[] {
	let entries: fs.Dirent[] = [];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const e of entries) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) listFiles(p, out);
		else if (e.name.endsWith(".jsonl")) out.push(p);
	}
	return out;
}

async function readNew(file: string): Promise<boolean> {
	let size = 0;
	try {
		size = fs.statSync(file).size;
	} catch {
		return false;
	}
	const start = offsets.get(file) ?? 0;
	if (size <= start) {
		if (size < start) offsets.set(file, 0); // Datei wurde neu geschrieben
		return false;
	}

	let consumed = start;
	let added = false;
	const stream = fs.createReadStream(file, { start, end: size - 1, encoding: "utf8" });
	const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
	const lines: string[] = [];
	for await (const line of rl) lines.push(line);

	// Nur vollständige Zeilen zählen – die letzte kann gerade noch geschrieben werden.
	const raw = lines.join("\n");
	const endsComplete = raw.length === 0 || (await lastByteIsNewline(file, size));
	const usable = endsComplete ? lines : lines.slice(0, -1);
	for (const line of usable) {
		consumed += Buffer.byteLength(line, "utf8") + 1;
		if (!line.includes('"usage"')) continue;
		added = ingest(line) || added;
	}
	if (endsComplete) consumed = size;
	offsets.set(file, Math.min(consumed, size));
	return added;
}

function lastByteIsNewline(file: string, size: number): Promise<boolean> {
	return new Promise((resolve) => {
		fs.open(file, "r", (err, fd) => {
			if (err) return resolve(true);
			const b = Buffer.alloc(1);
			fs.read(fd, b, 0, 1, size - 1, () => {
				fs.close(fd, () => {});
				resolve(b[0] === 0x0a);
			});
		});
	});
}

function ingest(line: string): boolean {
	let d: any;
	try {
		d = JSON.parse(line);
	} catch {
		return false;
	}
	const m = d?.message;
	const u = m?.usage;
	if (d?.type !== "assistant" || !u || !m?.id) return false;
	const tools = Array.isArray(m.content) ? m.content.filter((c: any) => c?.type === "tool_use").length : 0;

	// Eine Antwort kann über mehrere Zeilen verteilt sein (gleiche id) – nur einmal zählen.
	const known = byId.get(m.id);
	if (known) {
		known.tools += tools;
		return false;
	}
	const msg: Msg = {
		t: Date.parse(d.timestamp) || Date.now(),
		input: u.input_tokens ?? 0,
		output: u.output_tokens ?? 0,
		cacheWrite: u.cache_creation_input_tokens ?? 0,
		cacheRead: u.cache_read_input_tokens ?? 0,
		model: String(m.model ?? "unbekannt"),
		project: d.cwd ? path.basename(String(d.cwd)) : "–",
		session: String(d.sessionId ?? ""),
		tools,
	};
	if (msg.model === "<synthetic>") return false;
	byId.set(m.id, msg);
	messages.push(msg);
	return true;
}

/** Neue Daten einlesen (schnell, wenn sich nichts geändert hat). */
export async function scanUsage(): Promise<void> {
	if (scanning) return;
	scanning = true;
	try {
		let added = false;
		for (const f of listFiles(ROOT)) added = (await readNew(f)) || added;
		if (added) messages.sort((a, b) => a.t - b.t);
		lastScan = Date.now();
		const first = !ready;
		ready = true;
		if (added || first) hub.emit("usage");
	} finally {
		scanning = false;
	}
}

// ---------- Auswertung ----------

export type UsageRange = "today" | "window" | "week" | "month" | "all";

export interface UsageSummary {
	ready: boolean;
	range: UsageRange;
	tokens: number;
	input: number;
	output: number;
	cacheWrite: number;
	cacheRead: number;
	messages: number;
	sessions: number;
	tools: number;
	series: { label: string; value: number }[];
	projects: { name: string; value: number }[];
	models: { name: string; value: number }[];
	window: { start: number; end: number; tokens: number; messages: number; active: boolean };
	lastScan: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const startOfDay = (t: number) => {
	const d = new Date(t);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const tok = (m: Msg) => m.input + m.output + m.cacheWrite;

/**
 * 5-Stunden-Fenster wie bei Claude-Abos: beginnt zur vollen Stunde der ersten Nachricht
 * und läuft 5 Stunden. Die nächste Nachricht danach startet ein neues Fenster.
 */
export function currentWindow(now = Date.now()) {
	let start = 0;
	for (const m of messages) {
		if (m.t < now - 2 * DAY) continue;
		if (!start || m.t >= start + 5 * HOUR) start = Math.floor(m.t / HOUR) * HOUR;
	}
	const active = !!start && now < start + 5 * HOUR;
	const inWin = active ? messages.filter((m) => m.t >= start && m.t < start + 5 * HOUR) : [];
	return {
		start: active ? start : 0,
		end: active ? start + 5 * HOUR : 0,
		tokens: inWin.reduce((s, m) => s + tok(m), 0),
		messages: inWin.length,
		active,
	};
}

function top(map: Map<string, number>, n: number) {
	return [...map.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, n)
		.map(([name, value]) => ({ name, value }));
}

function prettyModel(id: string): string {
	const m = id.match(/claude-([a-z]+)-(\d+)-(\d+)/i);
	if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}`;
	return id.replace(/^claude-/, "");
}

export function usageSummary(range: UsageRange, now = Date.now()): UsageSummary {
	const win = currentWindow(now);
	const today = startOfDay(now);
	const from =
		range === "today" ? today
		: range === "window" ? (win.active ? win.start : now)
		: range === "week" ? today - 6 * DAY
		: range === "month" ? today - 29 * DAY
		: 0;
	const list = messages.filter((m) => m.t >= from && m.t <= now + HOUR);

	// Zeitreihe passend zum Zeitraum
	let series: { label: string; value: number }[] = [];
	if (range === "today" || range === "window") {
		const hours = range === "today" ? 24 : 5;
		const base = range === "today" ? today : from;
		series = Array.from({ length: hours }, (_, i) => ({ label: `${new Date(base + i * HOUR).getHours()}:00`, value: 0 }));
		for (const m of list) {
			const i = Math.floor((m.t - base) / HOUR);
			if (i >= 0 && i < hours) series[i].value += tok(m);
		}
	} else if (range === "week" || range === "month") {
		const days = range === "week" ? 7 : 30;
		const base = today - (days - 1) * DAY;
		series = Array.from({ length: days }, (_, i) => ({
			label: new Date(base + i * DAY).toLocaleDateString("de-DE", { weekday: days === 7 ? "short" : undefined, day: "2-digit", month: "2-digit" }),
			value: 0,
		}));
		for (const m of list) {
			const i = Math.floor((startOfDay(m.t) - base) / DAY);
			if (i >= 0 && i < days) series[i].value += tok(m);
		}
	} else {
		// Gesamt: letzte 12 Wochen
		const base = today - 83 * DAY;
		series = Array.from({ length: 12 }, (_, i) => ({
			label: "ab " + new Date(base + i * 7 * DAY).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" }),
			value: 0,
		}));
		for (const m of list) {
			const i = Math.floor((m.t - base) / (7 * DAY));
			if (i >= 0 && i < 12) series[i].value += tok(m);
		}
	}

	const projects = new Map<string, number>();
	const models = new Map<string, number>();
	const sessions = new Set<string>();
	let input = 0, output = 0, cacheWrite = 0, cacheRead = 0, tools = 0;
	for (const m of list) {
		input += m.input;
		output += m.output;
		cacheWrite += m.cacheWrite;
		cacheRead += m.cacheRead;
		tools += m.tools;
		sessions.add(m.session);
		projects.set(m.project, (projects.get(m.project) ?? 0) + tok(m));
		const model = prettyModel(m.model);
		models.set(model, (models.get(model) ?? 0) + tok(m));
	}

	return {
		ready,
		range,
		tokens: input + output + cacheWrite,
		input,
		output,
		cacheWrite,
		cacheRead,
		messages: list.length,
		sessions: sessions.size,
		tools,
		series,
		projects: top(projects, 5),
		models: top(models, 4),
		window: win,
		lastScan,
	};
}

/** Kompakte Zahl: 1.234 → „1,2 k“, 3.400.000 → „3,4 M“. */
export function compact(n: number): string {
	const f = (v: number, s: string) => (v >= 100 ? Math.round(v).toString() : v.toFixed(1).replace(".", ",").replace(",0", "")) + s;
	if (n >= 1e9) return f(n / 1e9, " Mrd");
	if (n >= 1e6) return f(n / 1e6, " M");
	if (n >= 1e3) return f(n / 1e3, " k");
	return String(n);
}
