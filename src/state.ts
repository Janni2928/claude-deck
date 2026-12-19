import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";

/** Was Claude gerade macht. */
export type ClaudeStatus = "idle" | "working" | "done" | "input";

/** Wie eine Anfrage ausgegangen ist. */
export type Outcome = "allow" | "always" | "deny" | "stop" | "ask" | "timeout" | "claude" | "paused";

/** Antwort an den Hook. */
export interface Decision {
	behavior: "allow" | "deny" | "ask";
	/** Regel dauerhaft merken („Immer erlauben“). */
	always?: boolean;
	/** Claude nach dem Ablehnen komplett anhalten. */
	interrupt?: boolean;
}

export interface PendingRequest {
	id: string;
	/** Erkennt dieselbe Werkzeug-Nutzung später im PostToolUse wieder. */
	matchKey: string;
	sessionId: string;
	tool: string;
	detail: string;
	project: string;
	createdAt: number;
	deadline: number;
	isTest: boolean;
	canAlways: boolean;
	resolve: (decision: Decision, outcome: Outcome) => void;
}

export type ThemeName = "claude" | "ocean" | "violet" | "forest" | "mono" | "neon";

export interface GlobalSettings {
	port: number;
	timeoutSec: number;
	openTarget: "desktop" | "vscode" | "custom";
	customTarget: string;
	desktopAppId: string;
	releaseOnOpen: boolean;
	longPressMs: number;
	theme: ThemeName;
	sound: string;
	paused: boolean;
	/** Ton alle N Sekunden wiederholen, solange eine Anfrage wartet (0 = aus). */
	soundRepeat: number;
	/** Ton, wenn Claude fertig ist oder auf dich wartet. */
	doneSound: string;
	/** Ruhezeit: in diesem Zeitraum keine Töne. */
	quietEnabled: boolean;
	quietFrom: number;
	quietTo: number;
	/** Was nach Ablauf der Wartezeit passiert: an Claude zurückgeben oder ablehnen. */
	timeoutAction: "ask" | "deny";
	/** Warnen, wenn vom 5-h-Limit weniger als N % frei sind (0 = aus). */
	limitWarn: number;
	[key: string]: string | number | boolean;
}

export const DEFAULT_GLOBALS: GlobalSettings = {
	port: 27632,
	timeoutSec: 45,
	openTarget: "desktop",
	customTarget: "",
	desktopAppId: "Claude_pzs8sxrjxfjjc!Claude",
	releaseOnOpen: true,
	longPressMs: 600,
	theme: "claude",
	sound: "soft",
	paused: false,
	soundRepeat: 0,
	doneSound: "off",
	quietEnabled: false,
	quietFrom: 22,
	quietTo: 7,
	timeoutAction: "ask",
	limitWarn: 20,
};

/** Infos, an denen Claude gerade arbeitet (für die Status-Taste). */
export interface Activity {
	tool: string;
	project: string;
	since: number;
}

/**
 * Zentrale Ablage für offene Freigaben und den Claude-Status.
 * Feuert "change", sobald sich etwas ändert, damit alle Tasten neu zeichnen.
 */
class Hub extends EventEmitter {
	status: ClaudeStatus = "idle";
	activity: Activity = { tool: "", project: "", since: 0 };
	globals: GlobalSettings = { ...DEFAULT_GLOBALS };
	/** Welche der offenen Anfragen gerade ausgewählt ist (zum Durchblättern). */
	selected = 0;
	private queue: PendingRequest[] = [];
	private doneTimer?: NodeJS.Timeout;

	constructor() {
		super();
		this.setMaxListeners(50);
	}

	get pending(): readonly PendingRequest[] {
		return this.queue;
	}

	get current(): PendingRequest | undefined {
		if (this.selected >= this.queue.length) this.selected = Math.max(0, this.queue.length - 1);
		return this.queue[this.selected];
	}

	/** Zur nächsten / vorherigen offenen Anfrage blättern. */
	select(delta: number): void {
		if (this.queue.length < 2) return;
		const n = this.queue.length;
		this.selected = (((this.selected + delta) % n) + n) % n;
		this.emit("change");
	}

	add(
		input: Omit<PendingRequest, "id" | "createdAt" | "deadline" | "resolve">,
		timeoutSec: number,
	): Promise<{ decision: Decision; outcome: Outcome; request: PendingRequest }> {
		return new Promise((done) => {
			const id = randomUUID();
			const createdAt = Date.now();
			const deadline = createdAt + Math.max(1, timeoutSec) * 1000;
			let settled = false;
			// Zeit abgelaufen: je nach Einstellung an Claude zurückgeben (Standard) oder ablehnen.
			const timer = setTimeout(
				() => finish(this.globals.timeoutAction === "deny" ? { behavior: "deny" } : { behavior: "ask" }, "timeout"),
				deadline - createdAt,
			);
			const request: PendingRequest = { ...input, id, createdAt, deadline, resolve: (d, o) => finish(d, o) };
			const finish = (decision: Decision, outcome: Outcome) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				this.queue = this.queue.filter((r) => r.id !== id);
				done({ decision, outcome, request });
				this.emit("resolved", request, outcome);
				this.emit("change");
			};
			this.queue.push(request);
			this.emit("request", request);
			this.emit("change");
		});
	}

	/** Entscheidet die ausgewählte Anfrage. */
	decide(decision: Decision, outcome: Outcome): PendingRequest | undefined {
		const req = this.current;
		req?.resolve(decision, outcome);
		return req;
	}

	/** Alle offenen Anfragen auf einmal freigeben/ablehnen. */
	decideAll(decision: Decision, outcome: Outcome): number {
		const all = [...this.queue];
		all.forEach((r) => r.resolve(decision, outcome));
		return all.length;
	}

	/** Anfrage wurde in Claude selbst beantwortet (das Werkzeug lief also schon). */
	clearMatch(matchKey: string): void {
		for (const r of [...this.queue]) if (r.matchKey === matchKey) r.resolve({ behavior: "ask" }, "claude");
	}

	/** Alle Anfragen einer Sitzung sind erledigt (neuer Prompt / Claude fertig). */
	clearSession(sessionId: string): void {
		for (const r of [...this.queue]) if (r.sessionId === sessionId) r.resolve({ behavior: "ask" }, "claude");
	}

	setStatus(status: ClaudeStatus, activity?: Partial<Activity>): void {
		clearTimeout(this.doneTimer);
		if (status !== this.status || activity?.tool) {
			this.activity = { ...this.activity, ...activity, since: status !== this.status ? Date.now() : this.activity.since };
		}
		this.status = status;
		// „Fertig“ nur eine Weile zeigen, danach wieder „Bereit“.
		if (status === "done") this.doneTimer = setTimeout(() => this.setStatus("idle"), 90_000);
		this.emit("change");
	}
}

export const hub = new Hub();
