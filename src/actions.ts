import streamDeck, {
	action,
	SingletonAction,
	type KeyAction,
	type DialAction,
	type KeyDownEvent,
	type KeyUpEvent,
	type WillAppearEvent,
	type WillDisappearEvent,
	type DidReceiveSettingsEvent,
	type DialRotateEvent,
	type DialDownEvent,
	type TouchTapEvent,
} from "@elgato/streamdeck";
import { hub, type PendingRequest } from "./state.js";
import * as draw from "./render.js";
import { openClaude } from "./claude.js";
import { stats } from "./history.js";
import { compact, usageSummary } from "./usage.js";
import { getLimits } from "./limits.js";

/** Was eine Taste beim Drücken machen kann. */
export type Command = "approve" | "always" | "deny" | "stop" | "approveAll" | "open" | "next" | "pause" | "none";

/** Einstellungen pro Taste (im Menü der Taste änderbar). */
export type KeySettings = {
	blink: boolean;
	hideWhenIdle: boolean;
	showDetail: boolean;
	showTimer: boolean;
	showProject: boolean;
	pressAction: Command;
	holdAction: Command;
	statsRange: "today" | "week" | "all";
	usageRange: "limit" | "five_hour" | "seven_day" | "today" | "window" | "week";
	/** Status-Taste ohne Anfrage: Claude-Logo, Limit-Ring oder Tokens heute. */
	idleView: "logo" | "limit" | "tokens";
	/** Limit als „frei“ oder „verbraucht“ anzeigen. */
	limitShow: "free" | "used";
};

const BASE: KeySettings = {
	blink: true,
	hideWhenIdle: false,
	showDetail: true,
	showTimer: true,
	showProject: true,
	pressAction: "approve",
	holdAction: "none",
	statsRange: "today",
	usageRange: "limit",
	idleView: "logo",
	limitShow: "free",
};

// ---------- gemeinsame Taktung fürs Blinken & Animationen ----------

let frame = 0;
let pulse = true;
setInterval(() => {
	frame++;
	pulse = !pulse;
	hub.emit("tick");
}, 500);

export const tick = () => ({ frame, pulse });

/** Ansicht der gerade ausgewählten Anfrage für die Zeichenfunktionen. */
export function view(r: PendingRequest | undefined = hub.current): draw.PendingView | undefined {
	if (!r) return undefined;
	return {
		tool: r.tool,
		detail: r.detail,
		project: r.project,
		count: hub.pending.length,
		idx: hub.pending.indexOf(r),
		progress: (r.deadline - Date.now()) / (r.deadline - r.createdAt),
		canAlways: r.canAlways,
	};
}

// ---------- Befehle ----------

/** Merkt sich kurz, dass eine Taste gerade ein Feedback zeigt, damit das Blinken es nicht überschreibt. */
const flashing = new Map<string, NodeJS.Timeout>();

async function showFlash(a: KeyAction<KeySettings>, kind: draw.FlashKind, redraw: () => void, n = 0) {
	clearTimeout(flashing.get(a.id));
	await a.setImage(draw.flash(kind, n));
	flashing.set(
		a.id,
		setTimeout(() => {
			flashing.delete(a.id);
			redraw();
		}, 900),
	);
}

export async function runCommand(cmd: Command, a?: KeyAction<KeySettings>, redraw: () => void = () => {}): Promise<void> {
	const fb = (kind: draw.FlashKind, n = 0) => (a ? showFlash(a, kind, redraw, n) : Promise.resolve());
	switch (cmd) {
		case "approve":
			return fb(hub.decide({ behavior: "allow" }, "allow") ? "approve" : "none");
		case "always": {
			const r = hub.current;
			if (!r) return fb("none");
			// Ohne Regelvorschlag von Claude geht „immer“ nicht – dann normal freigeben.
			hub.decide({ behavior: "allow", always: r.canAlways }, r.canAlways ? "always" : "allow");
			return fb(r.canAlways ? "always" : "approve");
		}
		case "approveAll": {
			const n = hub.decideAll({ behavior: "allow" }, "allow");
			return fb(n ? "all" : "none", n);
		}
		case "deny":
			return fb(hub.decide({ behavior: "deny" }, "deny") ? "deny" : "none");
		case "stop":
			return fb(hub.decide({ behavior: "deny", interrupt: true }, "stop") ? "stop" : "none");
		case "open":
			// Offene Anfrage an den normalen Claude-Dialog übergeben, damit du sie dort siehst.
			if (hub.current && hub.globals.releaseOnOpen) hub.decide({ behavior: "ask" }, "ask");
			await fb("open");
			return openClaude();
		case "next":
			return hub.select(1);
		case "pause": {
			hub.globals = { ...hub.globals, paused: !hub.globals.paused };
			// Beim Pausieren wartende Anfragen sofort an Claude zurückgeben.
			if (hub.globals.paused) hub.decideAll({ behavior: "ask" }, "paused");
			hub.emit("persist");
			hub.emit("change");
			return fb(hub.globals.paused ? "paused" : "resumed");
		}
	}
}

// ---------- Basis: Einstellungen, Neuzeichnen, kurzer/langer Druck ----------

abstract class ClaudeKey extends SingletonAction<KeySettings> {
	protected cache = new Map<string, KeySettings>();
	private holdTimers = new Map<string, NodeJS.Timeout>();
	private held = new Set<string>();

	/** Standardwerte, die von BASE abweichen. */
	protected defaults: Partial<KeySettings> = {};

	constructor() {
		super();
		hub.on("change", () => this.redrawAll());
		hub.on("tick", () => this.animated() && this.redrawAll());
	}

	protected abstract render(s: KeySettings): string;
	/** Nur Tasten, die gerade animiert sind, im Takt neu zeichnen. */
	protected abstract animated(): boolean;

	protected settings(raw?: Partial<KeySettings>): KeySettings {
		return { ...BASE, ...this.defaults, ...(raw ?? {}) };
	}

	protected redraw = () => this.redrawAll();

	protected redrawAll(): void {
		for (const a of this.actions) {
			if (!a.isKey() || flashing.has(a.id)) continue;
			void a.setImage(this.render(this.cache.get(a.id) ?? this.settings()));
		}
	}

	override onWillAppear(ev: WillAppearEvent<KeySettings>): void {
		this.cache.set(ev.action.id, this.settings(ev.payload.settings));
		this.redrawAll();
	}

	override onWillDisappear(ev: WillDisappearEvent<KeySettings>): void {
		this.cache.delete(ev.action.id);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<KeySettings>): void {
		this.cache.set(ev.action.id, this.settings(ev.payload.settings));
		this.redrawAll();
	}

	/** Welcher Befehl beim kurzen Druck läuft (kann vom Zustand abhängen). */
	protected pressCommand(s: KeySettings): Command {
		return s.pressAction;
	}

	override onKeyDown(ev: KeyDownEvent<KeySettings>): void {
		const s = this.settings(ev.payload.settings);
		const id = ev.action.id;
		this.held.delete(id);
		if (s.holdAction === "none") {
			// Ohne Lang-Druck sofort reagieren – fühlt sich am direktesten an.
			this.held.add(id);
			void runCommand(this.pressCommand(s), ev.action as KeyAction<KeySettings>, this.redraw);
			return;
		}
		this.holdTimers.set(
			id,
			setTimeout(() => {
				this.held.add(id);
				void runCommand(s.holdAction, ev.action as KeyAction<KeySettings>, this.redraw);
			}, hub.globals.longPressMs),
		);
	}

	override onKeyUp(ev: KeyUpEvent<KeySettings>): void {
		const id = ev.action.id;
		clearTimeout(this.holdTimers.get(id));
		if (this.held.has(id)) return this.held.delete(id) as unknown as void;
		void runCommand(this.pressCommand(this.settings(ev.payload.settings)), ev.action as KeyAction<KeySettings>, this.redraw);
	}
}

const decisionOpts = (s: KeySettings) => ({
	hideWhenIdle: s.hideWhenIdle,
	showDetail: s.showDetail,
	showTimer: s.showTimer,
	pulse: s.blink ? tick().pulse : true,
});

// ---------- Status ----------

@action({ UUID: "com.claudedeck.approval.status" })
export class StatusAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "approve", holdAction: "open" };
	protected animated() {
		return !!hub.current || hub.status === "working";
	}
	protected override pressCommand(s: KeySettings): Command {
		// Ohne offene Anfrage öffnet ein kurzer Druck einfach Claude.
		return hub.current ? s.pressAction : "open";
	}
	protected render(s: KeySettings) {
		const v = view();
		if (v) return draw.statusPending(v, s.blink ? tick().pulse : true);
		// Ohne Anfrage und solange Claude nicht arbeitet: auf Wunsch Limit oder Tokens zeigen.
		if (hub.status !== "working" && !hub.globals.paused) {
			if (s.idleView === "limit") return draw.limitKey(getLimits(), "both", Date.now(), s.limitShow);
			if (s.idleView === "tokens") return draw.usageKey(usageSummary("today"), "Heute", compact, false);
		}
		return draw.statusIdle(hub.status, tick().frame, hub.activity, { showProject: s.showProject, paused: hub.globals.paused });
	}
}

// ---------- Freigeben / Immer / Ablehnen ----------

@action({ UUID: "com.claudedeck.approval.approve" })
export class ApproveAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "approve", holdAction: "approveAll" };
	protected animated() {
		return !!hub.current;
	}
	protected render(s: KeySettings) {
		return draw.decisionKey("approve", view(), decisionOpts(s));
	}
}

@action({ UUID: "com.claudedeck.approval.always" })
export class AlwaysAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "always", holdAction: "none" };
	protected animated() {
		return !!hub.current;
	}
	protected render(s: KeySettings) {
		return draw.decisionKey("always", view(), decisionOpts(s));
	}
}

@action({ UUID: "com.claudedeck.approval.deny" })
export class DenyAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "deny", holdAction: "stop" };
	protected animated() {
		return !!hub.current;
	}
	protected render(s: KeySettings) {
		return draw.decisionKey("deny", view(), decisionOpts(s));
	}
}

// ---------- Claude öffnen ----------

@action({ UUID: "com.claudedeck.approval.open" })
export class OpenAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "open", holdAction: "none" };
	protected animated() {
		return !!hub.current;
	}
	protected render(s: KeySettings) {
		return draw.openKey(!!hub.current, s.blink ? tick().pulse : true);
	}
}

// ---------- Info / Blättern ----------

@action({ UUID: "com.claudedeck.approval.info" })
export class InfoAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "next", holdAction: "open" };
	protected animated() {
		return !!hub.current;
	}
	protected render() {
		return draw.infoKey(view(), hub.activity, hub.status);
	}
}

// ---------- Pause ----------

@action({ UUID: "com.claudedeck.approval.pause" })
export class PauseAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "pause", holdAction: "none" };
	protected animated() {
		return false;
	}
	protected render() {
		return draw.pauseKey(hub.globals.paused);
	}
}

// ---------- Statistik ----------

const RANGE_LABEL = { today: "Heute", week: "7 Tage", all: "Gesamt" } as const;
const NEXT_RANGE = { today: "week", week: "all", all: "today" } as const;

@action({ UUID: "com.claudedeck.approval.stats" })
export class StatsAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "none", holdAction: "none" };
	constructor() {
		super();
		hub.on("history", () => this.redrawAll());
	}
	protected animated() {
		return false;
	}
	protected render(s: KeySettings) {
		return draw.statsKey(stats(s.statsRange), RANGE_LABEL[s.statsRange]);
	}
	override onKeyDown(ev: KeyDownEvent<KeySettings>): void {
		// Drücken wechselt den Zeitraum: Heute → 7 Tage → Gesamt.
		const s = this.settings(ev.payload.settings);
		const next = { ...s, statsRange: NEXT_RANGE[s.statsRange] };
		this.cache.set(ev.action.id, next);
		void ev.action.setSettings(next);
		this.redrawAll();
	}
	override onKeyUp(): void {}
}

// ---------- Nutzung ----------

const USAGE_LABEL = { today: "Heute", window: "5-h-Fenster", week: "7 Tage" } as const;
/** Drücken wechselt: Limit (beide Ringe) → 5 Stunden → Woche → Tokens heute → … */
const NEXT_USAGE = { limit: "five_hour", five_hour: "seven_day", seven_day: "today", today: "limit", window: "limit", week: "limit" } as const;

@action({ UUID: "com.claudedeck.approval.usage" })
export class UsageAction extends ClaudeKey {
	protected override defaults: Partial<KeySettings> = { pressAction: "none", holdAction: "none" };
	constructor() {
		super();
		hub.on("usage", () => this.redrawAll());
		hub.on("limits", () => this.redrawAll());
	}
	protected animated() {
		// alle 10 s neu zeichnen (Countdown bis zum Reset)
		return tick().frame % 20 === 0;
	}
	protected render(s: KeySettings) {
		const mode = s.usageRange;
		if (mode === "limit" || mode === "five_hour" || mode === "seven_day") {
			return draw.limitKey(getLimits(), mode === "limit" ? "both" : mode, Date.now(), s.limitShow);
		}
		const range = mode in USAGE_LABEL ? mode : "today";
		return draw.usageKey(usageSummary(range), USAGE_LABEL[range], compact, range === "window");
	}
	override onKeyDown(ev: KeyDownEvent<KeySettings>): void {
		const s = this.settings(ev.payload.settings);
		const next = { ...s, usageRange: NEXT_USAGE[s.usageRange] ?? "limit" };
		this.cache.set(ev.action.id, next);
		void ev.action.setSettings(next);
		this.redrawAll();
	}
	override onKeyUp(): void {}
}

// ---------- Drehregler (Stream Deck +) ----------

@action({ UUID: "com.claudedeck.approval.dial" })
export class DialControl extends SingletonAction<KeySettings> {
	constructor() {
		super();
		hub.on("change", () => this.redrawAll());
		hub.on("tick", () => (hub.current || hub.status === "working") && this.redrawAll());
	}

	private redrawAll() {
		const canvas = draw.dialCanvas(view(), hub.status, hub.activity, hub.globals.paused, tick().frame);
		for (const a of this.actions) if (a.isDial()) void (a as DialAction<KeySettings>).setFeedback({ canvas });
	}

	override onWillAppear(): void {
		this.redrawAll();
	}
	override onDialRotate(ev: DialRotateEvent<KeySettings>): void {
		hub.select(ev.payload.ticks > 0 ? 1 : -1);
	}
	override async onDialDown(_ev: DialDownEvent<KeySettings>): Promise<void> {
		await runCommand(hub.current ? "approve" : "open");
	}
	override async onTouchTap(ev: TouchTapEvent<KeySettings>): Promise<void> {
		// Lang tippen = Claude öffnen, kurz tippen = ablehnen.
		if (ev.payload.hold) return runCommand("open");
		if (hub.current) await runCommand("deny");
	}
}

export { streamDeck };
