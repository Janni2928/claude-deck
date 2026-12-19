import streamDeck from "@elgato/streamdeck";
import {
	AlwaysAction,
	ApproveAction,
	DenyAction,
	DialControl,
	InfoAction,
	OpenAction,
	PauseAction,
	StatsAction,
	StatusAction,
	UsageAction,
	tick,
	view,
} from "./actions.js";
import { DEFAULT_GLOBALS, hub, type GlobalSettings } from "./state.js";
import { serverInfo, startServer } from "./server.js";
import { ensureHook, hookInstalled, hookScriptPath, installHook, uninstallHook } from "./claude.js";
import { clearHistory, recent, stats } from "./history.js";
import { inQuietHours, playSound, SOUNDS } from "./sound.js";
import * as draw from "./render.js";
import { scanUsage, usageSummary } from "./usage.js";
import { getLimits } from "./limits.js";

type JsonObject = Record<string, any>;

streamDeck.logger.setLevel("info");

for (const a of [
	new StatusAction(),
	new ApproveAction(),
	new AlwaysAction(),
	new DenyAction(),
	new OpenAction(),
	new InfoAction(),
	new PauseAction(),
	new StatsAction(),
	new UsageAction(),
	new DialControl(),
]) {
	streamDeck.actions.registerAction(a);
}

// ---------- Globale Einstellungen ----------

function applyGlobals(raw: Partial<GlobalSettings> | undefined) {
	const g = { ...DEFAULT_GLOBALS, ...(raw ?? {}) } as GlobalSettings;
	g.port = Number(g.port) || DEFAULT_GLOBALS.port;
	g.timeoutSec = Math.min(600, Math.max(5, Number(g.timeoutSec) || DEFAULT_GLOBALS.timeoutSec));
	g.longPressMs = Math.min(3000, Math.max(250, Number(g.longPressMs) || DEFAULT_GLOBALS.longPressMs));
	g.soundRepeat = [0, 15, 30, 60].includes(Number(g.soundRepeat)) ? Number(g.soundRepeat) : 0;
	g.limitWarn = [0, 10, 20, 30].includes(Number(g.limitWarn)) ? Number(g.limitWarn) : DEFAULT_GLOBALS.limitWarn;
	g.quietFrom = Math.min(23, Math.max(0, Math.round(Number(g.quietFrom)))) || 0;
	g.quietTo = Math.min(23, Math.max(0, Math.round(Number(g.quietTo)))) || 0;
	if (g.timeoutAction !== "deny") g.timeoutAction = "ask";
	const portChanged = g.port !== hub.globals.port;
	hub.globals = g;
	draw.setTheme(g.theme);
	startServer(g.port);
	// Automatisch verbunden bleiben: veralteten Hook (anderer Pfad/Port) still reparieren.
	if (ensureHook() === "repaired") streamDeck.logger.info("Claude-Hook automatisch aktualisiert");
	if (portChanged) streamDeck.logger.info(`Port: ${g.port}`);
	hub.emit("change");
}

/** Eine Taste hat globale Einstellungen geändert (z. B. Pause) → dauerhaft speichern. */
hub.on("persist", () => void streamDeck.settings.setGlobalSettings(hub.globals));

// Ton bei neuer Anfrage – und auf Wunsch wiederholen, solange sie wartet.
hub.on("request", () => playSound());
let lastRing = 0;
hub.on("request", () => (lastRing = Date.now()));
setInterval(() => {
	const every = hub.globals.soundRepeat * 1000;
	if (!every || !hub.current || hub.globals.paused) return;
	if (Date.now() - lastRing >= every) {
		lastRing = Date.now();
		playSound();
	}
}, 1000);

// Ton, wenn Claude fertig ist oder auf deine Eingabe wartet.
let prevStatus = hub.status;
hub.on("change", () => {
	if (hub.status !== prevStatus && (hub.status === "done" || hub.status === "input")) playSound(hub.globals.doneSound);
	prevStatus = hub.status;
});

// Limit-Warnung: einmal pro 5-h-Fenster, sobald weniger als X % frei sind.
let warnedFor = 0;
hub.on("limits", () => {
	const w = getLimits().fiveHour;
	const limit = hub.globals.limitWarn;
	if (!w || !limit || w.reset) return;
	if (100 - w.used < limit && warnedFor !== w.resetsAt) {
		warnedFor = w.resetsAt;
		playSound("alert");
		pushStatus({ text: `Achtung: Nur noch ${Math.round(100 - w.used)} % von deinem 5-Stunden-Limit frei.`, ok: false });
	}
	hub.emit("change"); // Status-Taste zeigt evtl. den Limit-Ring
});

// ---------- Live-Status fürs Menü ----------

function previews(): JsonObject {
	const v = view();
	const { pulse, frame } = tick();
	const opts = { hideWhenIdle: false, showDetail: true, pulse, showTimer: true };
	return {
		status: v ? draw.statusPending(v, pulse) : draw.statusIdle(hub.status, frame, hub.activity, { showProject: true, paused: hub.globals.paused }),
		approve: draw.decisionKey("approve", v, opts),
		always: draw.decisionKey("always", v, opts),
		deny: draw.decisionKey("deny", v, opts),
		open: draw.openKey(!!v, pulse),
		info: draw.infoKey(v, hub.activity, hub.status),
		pause: draw.pauseKey(hub.globals.paused),
		stats: draw.statsKey(stats("today"), "Heute"),
		dial: draw.dialCanvas(v, hub.status, hub.activity, hub.globals.paused, frame),
		usage: draw.limitKey(getLimits(), "both"),
	};
}

function pushStatus(message?: { text: string; ok: boolean }) {
	if (!streamDeck.ui.action) return;
	const info = serverInfo();
	const payload: JsonObject = {
		type: "status",
		claude: hub.status,
		activity: hub.activity,
		pending: hub.pending.map((r) => ({ tool: r.tool, detail: r.detail, project: r.project, canAlways: r.canAlways })),
		selected: hub.selected,
		server: info.running,
		port: info.port,
		serverError: info.error,
		lastContact: info.lastContact,
		hookInstalled: hookInstalled(),
		hookPath: hookScriptPath(),
		globals: hub.globals,
		quietNow: inQuietHours(),
		history: recent(40),
		stats: { today: stats("today"), week: stats("week"), all: stats("all") },
		limits: getLimits(),
		usage: {
			today: usageSummary("today"),
			window: usageSummary("window"),
			week: usageSummary("week"),
			month: usageSummary("month"),
			all: usageSummary("all"),
		},
		sounds: Object.fromEntries(Object.entries(SOUNDS).map(([k, v]) => [k, v.label])),
		previews: previews(),
	};
	if (message) payload.message = message;
	void streamDeck.ui.sendToPropertyInspector(payload);
}

let pushQueued = false;
function schedulePush() {
	if (pushQueued) return;
	pushQueued = true;
	setTimeout(() => {
		pushQueued = false;
		pushStatus();
	}, 60);
}

hub.on("change", schedulePush);
hub.on("history", schedulePush);
hub.on("usage", schedulePush);
hub.on("limits", schedulePush);

// Nutzung: beim Start einlesen, dann alle 30 s und sobald Claude fertig ist nachladen.
setTimeout(() => void scanUsage(), 1500);
setInterval(() => void scanUsage(), 30_000);
let lastStatus = hub.status;
hub.on("change", () => {
	if (hub.status !== lastStatus && hub.status === "done") setTimeout(() => void scanUsage(), 1000);
	lastStatus = hub.status;
});
hub.on("tick", () => {
	if (streamDeck.ui.action && (hub.current || hub.status === "working")) {
		void streamDeck.ui.sendToPropertyInspector({ type: "preview", previews: previews() });
	}
});

streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => applyGlobals(ev.settings));
streamDeck.ui.onDidAppear(() => pushStatus());

// ---------- Befehle aus dem Menü ----------

let testCounter = 0;
const TESTS = [
	{ tool: "Bash", detail: "npm run build", project: "mein-projekt" },
	{ tool: "Edit", detail: "src/index.ts", project: "mein-projekt" },
	{ tool: "WebFetch", detail: "docs.claude.com/hooks", project: "recherche" },
	{ tool: "Write", detail: "README.md", project: "claude-deck" },
];

async function sendTest(): Promise<string> {
	const t = TESTS[testCounter++ % TESTS.length];
	const { outcome } = await hub.add(
		{ ...t, matchKey: "test-" + Date.now() + Math.random(), sessionId: "test", isTest: true, canAlways: true },
		hub.globals.timeoutSec,
	);
	return (
		{
			allow: "Test freigegeben ✓",
			always: "Test „immer erlaubt“ ✓",
			deny: "Test abgelehnt ✗",
			stop: "Test abgelehnt + gestoppt",
			ask: "Test an Claude übergeben",
			timeout: "Test abgelaufen",
			claude: "Test beendet",
			paused: "Test – Pause aktiv",
		}[outcome] ?? "Test beendet"
	);
}

streamDeck.ui.onSendToPlugin<JsonObject>(async (ev) => {
	const p = (ev.payload ?? {}) as JsonObject;
	try {
		switch (p.cmd) {
			case "install":
				installHook();
				return pushStatus({ text: "Verbunden! Starte Claude einmal neu.", ok: true });
			case "uninstall":
				uninstallHook();
				return pushStatus({ text: "Verbindung zu Claude entfernt.", ok: true });
			case "test": {
				pushStatus({ text: "Test-Anfrage gesendet – schau aufs Stream Deck!", ok: true });
				return pushStatus({ text: await sendTest(), ok: true });
			}
			case "testMulti": {
				pushStatus({ text: "3 Test-Anfragen gesendet – probier das Blättern!", ok: true });
				const results = await Promise.all([sendTest(), sendTest(), sendTest()]);
				return pushStatus({ text: `Alle 3 Tests erledigt (${results.length})`, ok: true });
			}
			case "sound":
				playSound(String(p.sound ?? hub.globals.sound), true);
				return;
			case "pause":
				hub.globals = { ...hub.globals, paused: !!p.value };
				if (hub.globals.paused) hub.decideAll({ behavior: "ask" }, "paused");
				hub.emit("persist");
				hub.emit("change");
				return;
			case "clearHistory":
				clearHistory();
				return pushStatus({ text: "Verlauf gelöscht.", ok: true });
			default:
				return pushStatus();
		}
	} catch (e) {
		pushStatus({ text: `Fehler: ${(e as Error).message}`, ok: false });
	}
});

await streamDeck.connect();
applyGlobals(await streamDeck.settings.getGlobalSettings<GlobalSettings>());
