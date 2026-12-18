import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import streamDeck from "@elgato/streamdeck";
import { hub } from "./state.js";

// ---------- Claude öffnen ----------

function run(cmd: string, args: string[], shell = false): void {
	const child = spawn(cmd, args, { detached: true, stdio: "ignore", shell, windowsHide: true });
	child.on("error", (e) => streamDeck.logger.error(`Konnte ${cmd} nicht starten: ${e.message}`));
	child.unref();
}

export async function openClaude(): Promise<void> {
	const g = hub.globals;
	const isWin = process.platform === "win32";

	if (g.openTarget === "custom" && g.customTarget.trim()) {
		const t = g.customTarget.trim();
		if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return streamDeck.system.openUrl(t);
		return run(isWin ? `"${t}"` : t, [], true);
	}

	if (g.openTarget === "vscode") {
		return isWin ? run("cmd.exe", ["/c", "code"]) : run("open", ["-a", "Visual Studio Code"]);
	}

	// Claude Desktop: ein zweiter Start holt das laufende Fenster nach vorne.
	if (isWin) return run("explorer.exe", [`shell:AppsFolder\\${g.desktopAppId}`]);
	return run("open", ["-a", "Claude"]);
}

// ---------- Claude-Code-Hook installieren ----------

const SETTINGS = path.join(os.homedir(), ".claude", "settings.json");
const MARK = "claude-hook.cjs";

/** Pfad zum Hook-Skript, das neben plugin.js im bin-Ordner liegt. */
export function hookScriptPath(): string {
	return path.join(path.dirname(fileURLToPath(import.meta.url)), "claude-hook.cjs").replace(/\\/g, "/");
}

type HookEntry = { matcher?: string; hooks: { type: string; command: string; timeout?: number }[] };
type StatusLine = { type: string; command: string; padding?: number };
type Settings = { hooks?: Record<string, HookEntry[]>; statusLine?: StatusLine; [k: string]: unknown };

const statusLineCmd = () => `node "${hookScriptPath()}" statusline ${hub.globals.port}`;
const statusLineIsOurs = (s: Settings) => !!s.statusLine?.command?.includes(MARK);
/** Statuszeile nur übernehmen, wenn keine fremde da ist – deine eigene Statuszeile wird nie überschrieben. */
const statusLineFree = (s: Settings) => !s.statusLine || statusLineIsOurs(s);

function readSettings(): Settings {
	if (!fs.existsSync(SETTINGS)) return {};
	return JSON.parse(fs.readFileSync(SETTINGS, "utf8"));
}

function isOurs(entry: HookEntry): boolean {
	return entry.hooks?.some((h) => h.command?.includes(MARK));
}

export function hookInstalled(): boolean {
	try {
		return !!readSettings().hooks?.PermissionRequest?.some(isOurs);
	} catch {
		return false;
	}
}

function writeSettings(s: Settings): void {
	fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
	if (fs.existsSync(SETTINGS)) fs.copyFileSync(SETTINGS, SETTINGS + ".claudedeck-backup");
	fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2) + "\n", "utf8");
}

function stripOurs(s: Settings): Settings {
	if (statusLineIsOurs(s)) delete s.statusLine;
	if (!s.hooks) return s;
	for (const [event, entries] of Object.entries(s.hooks)) {
		const rest = entries.filter((e) => !isOurs(e));
		if (rest.length) s.hooks[event] = rest;
		else delete s.hooks[event];
	}
	if (!Object.keys(s.hooks).length) delete s.hooks;
	return s;
}

/** Trägt die Hooks in ~/.claude/settings.json ein (vorher wird eine Sicherung angelegt). */
export function installHook(): void {
	const s = stripOurs(readSettings());
	const port = hub.globals.port;
	const cmd = (args: string) => `node "${hookScriptPath()}" ${args} ${port}`;
	const add = (event: string, args: string, timeout: number, matcher?: string) => {
		s.hooks ??= {};
		s.hooks[event] ??= [];
		s.hooks[event].push({ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: cmd(args), timeout }] });
	};

	// Wartet auf deinen Tastendruck – höchstens so lange wie in den Einstellungen angegeben.
	// Die echte Wartezeit regelt das Plugin (max. 600 s) – der Hook darf also etwas länger laufen.
	for (const [event, args, timeout, matcher] of HOOKS) add(event, args, timeout, matcher);
	// Statuszeile: liefert die Limit-Prozente (5 h / Woche) für die Nutzungs-Taste.
	if (statusLineFree(s)) s.statusLine = { type: "command", command: statusLineCmd(), padding: 0 };
	writeSettings(s);
}

/** Alle Hooks, die Claude Deck einträgt. */
const HOOKS: [string, string, number, string?][] = [
	["PermissionRequest", "permission", 615],
	["UserPromptSubmit", "status working", 5],
	["PreToolUse", "status working", 5],
	["PostToolUse", "status working", 5],
	["Stop", "status done", 5],
	["Notification", "status input", 5, "idle_prompt"],
];

/**
 * Wird bei jedem Plugin-Start aufgerufen: Ist der Hook schon eingerichtet, aber zeigt er auf
 * einen alten Pfad oder Port, wird er still repariert. Ein erstes Einrichten passiert nur per Knopf im Menü.
 */
export function ensureHook(): "ok" | "repaired" | "missing" {
	try {
		const s = readSettings();
		const hooks = s.hooks ?? {};
		if (!hooks.PermissionRequest?.some(isOurs)) return "missing";
		// Jeder Hook muss da sein und auf das aktuelle Skript + Port zeigen (sonst z. B. nach Update reparieren).
		const allGood =
			HOOKS.every(([event, args]) => {
				const expected = `node "${hookScriptPath()}" ${args} ${hub.globals.port}`;
				return hooks[event]?.some((e) => e.hooks?.some((h) => h.command === expected));
			}) &&
			// Statuszeile fehlt noch (z. B. Update von 2.1) → nachrüsten; eine fremde bleibt unangetastet.
			(!statusLineFree(s) || s.statusLine?.command === statusLineCmd());
		if (allGood) return "ok";
		installHook();
		return "repaired";
	} catch (e) {
		streamDeck.logger.error(`Hook-Prüfung fehlgeschlagen: ${(e as Error).message}`);
		return "missing";
	}
}

export function uninstallHook(): void {
	writeSettings(stripOurs(readSettings()));
}
