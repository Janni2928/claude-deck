import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hub, type Outcome, type PendingRequest } from "./state.js";

/**
 * Verlauf aller Anfragen + Statistik, gespeichert in ~/.claude-deck/history.json.
 * Bleibt über Neustarts erhalten.
 */
export interface HistoryEntry {
	t: number;
	tool: string;
	detail: string;
	project: string;
	outcome: Outcome;
	/** Reaktionszeit in ms */
	ms: number;
}

const DIR = path.join(os.homedir(), ".claude-deck");
const FILE = path.join(DIR, "history.json");
const MAX = 200;

let entries: HistoryEntry[] = load();
let saveTimer: NodeJS.Timeout | undefined;

function load(): HistoryEntry[] {
	try {
		const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
		return Array.isArray(data) ? data.slice(-MAX) : [];
	} catch {
		return [];
	}
}

function save() {
	clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		try {
			fs.mkdirSync(DIR, { recursive: true });
			fs.writeFileSync(FILE, JSON.stringify(entries), "utf8");
		} catch {
			/* nicht schlimm */
		}
	}, 500);
}

export function record(req: PendingRequest, outcome: Outcome) {
	if (req.isTest) return;
	entries.push({
		t: Date.now(),
		tool: req.tool,
		detail: req.detail.slice(0, 160),
		project: req.project,
		outcome,
		ms: Date.now() - req.createdAt,
	});
	if (entries.length > MAX) entries = entries.slice(-MAX);
	save();
	hub.emit("history");
}

export function recent(n = 30): HistoryEntry[] {
	return entries.slice(-n).reverse();
}

export function clearHistory() {
	entries = [];
	save();
	hub.emit("history");
	hub.emit("change");
}

export interface Stats {
	allowed: number;
	denied: number;
	passed: number;
	total: number;
	avgMs: number;
	topTool: string;
}

export function stats(range: "today" | "week" | "all"): Stats {
	const now = new Date();
	const start =
		range === "today"
			? new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
			: range === "week"
				? Date.now() - 7 * 86_400_000
				: 0;
	const list = entries.filter((e) => e.t >= start);
	const allowed = list.filter((e) => e.outcome === "allow" || e.outcome === "always").length;
	const denied = list.filter((e) => e.outcome === "deny" || e.outcome === "stop").length;
	const decided = list.filter((e) => ["allow", "always", "deny", "stop"].includes(e.outcome));
	const avgMs = decided.length ? decided.reduce((s, e) => s + e.ms, 0) / decided.length : 0;
	const counts = new Map<string, number>();
	list.forEach((e) => counts.set(e.tool, (counts.get(e.tool) ?? 0) + 1));
	const topTool = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "–";
	return { allowed, denied, passed: list.length - allowed - denied, total: list.length, avgMs, topTool };
}

hub.on("resolved", (req: PendingRequest, outcome: Outcome) => record(req, outcome));
