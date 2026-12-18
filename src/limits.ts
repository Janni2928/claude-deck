import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hub } from "./state.js";

/**
 * Dein Abo-Limit (Pro / Max): Claude Code gibt die Prozente bei jeder Antwort an die Statuszeile.
 * Unser Statuszeilen-Skript (claude-hook.cjs statusline) schickt sie hierher.
 */

export interface LimitWindow {
	/** verbraucht in Prozent (0–100) */
	used: number;
	/** Zeitpunkt des Resets in ms */
	resetsAt: number;
	/** true, wenn der Reset seit der letzten Meldung schon vorbei ist */
	reset?: boolean;
}
export interface Limits {
	fiveHour?: LimitWindow;
	sevenDay?: LimitWindow;
	/** wann Claude zuletzt Zahlen geliefert hat (ms), 0 = noch nie */
	updated: number;
}

const FILE = path.join(os.homedir(), ".claude-deck", "limits.json");
let stored: Limits = load();

function load(): Limits {
	try {
		const d = JSON.parse(fs.readFileSync(FILE, "utf8"));
		return { fiveHour: d.fiveHour, sevenDay: d.sevenDay, updated: Number(d.updated) || 0 };
	} catch {
		return { updated: 0 };
	}
}

function win(raw: any): LimitWindow | undefined {
	const used = Number(raw?.used_percentage);
	const resets = Number(raw?.resets_at);
	if (!Number.isFinite(used)) return undefined;
	return { used: Math.max(0, Math.min(100, used)), resetsAt: Number.isFinite(resets) ? resets * 1000 : 0 };
}

/** Nimmt rate_limits aus der Statuszeile entgegen. Gibt false zurück, wenn nichts Brauchbares drin war. */
export function setLimits(rateLimits: unknown, now = Date.now()): boolean {
	if (!rateLimits || typeof rateLimits !== "object") return false;
	const r = rateLimits as Record<string, unknown>;
	const fiveHour = win(r.five_hour);
	const sevenDay = win(r.seven_day);
	if (!fiveHour && !sevenDay) return false;
	// Fehlt ein Fenster, ist es laut Claude abgelaufen – dann den alten Stand nicht weiterzeigen.
	stored = { fiveHour, sevenDay, updated: now };
	try {
		fs.mkdirSync(path.dirname(FILE), { recursive: true });
		fs.writeFileSync(FILE, JSON.stringify(stored));
	} catch {
		/* egal – dann eben nur im Speicher */
	}
	hub.emit("limits");
	return true;
}

/** Aktueller Stand – ein Fenster, dessen Reset vorbei ist, zählt wieder als 0 % verbraucht. */
export function getLimits(now = Date.now()): Limits {
	const fix = (w?: LimitWindow): LimitWindow | undefined => {
		if (!w) return undefined;
		if (w.resetsAt && w.resetsAt <= now) return { used: 0, resetsAt: w.resetsAt, reset: true };
		return w;
	};
	return { fiveHour: fix(stored.fiveHour), sevenDay: fix(stored.sevenDay), updated: stored.updated };
}
