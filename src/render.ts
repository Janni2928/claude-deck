/**
 * Zeichnet alle Tasten als SVG (144×144) und das Display des Drehreglers (200×100).
 * Stream Deck nimmt SVG direkt als Data-URL.
 */
import type { ThemeName } from "./state.js";

// ---------- Farbthemes ----------

export interface Theme {
	accent: string;
	light: string;
	dark: string;
	bg: string;
	bg2: string;
	/** Textfarbe auf Akzent-Hintergrund */
	on: string;
	label: string;
}

export const THEMES: Record<ThemeName, Theme> = {
	claude: { accent: "#D97757", light: "#F3A683", dark: "#A94F31", bg: "#161311", bg2: "#2A211C", on: "#FFFFFF", label: "Claude" },
	ocean: { accent: "#3B82F6", light: "#93C5FD", dark: "#1D4ED8", bg: "#0C1220", bg2: "#18243A", on: "#FFFFFF", label: "Ozean" },
	violet: { accent: "#8B5CF6", light: "#C4B5FD", dark: "#5B21B6", bg: "#120E1C", bg2: "#231A36", on: "#FFFFFF", label: "Violett" },
	forest: { accent: "#14B8A6", light: "#5EEAD4", dark: "#0F766E", bg: "#0B1614", bg2: "#13261F", on: "#FFFFFF", label: "Mint" },
	mono: { accent: "#E7E5E4", light: "#FFFFFF", dark: "#A8A29E", bg: "#111111", bg2: "#232323", on: "#111111", label: "Mono" },
	neon: { accent: "#FF2BD6", light: "#5CF6FF", dark: "#A3108A", bg: "#0B0614", bg2: "#1E0D2C", on: "#FFFFFF", label: "Neon" },
};

let T: Theme = THEMES.claude;
export function setTheme(name: string) {
	T = THEMES[name as ThemeName] ?? THEMES.claude;
}

const C = {
	green: "#2EA043",
	greenDark: "#17692B",
	greenLight: "#6EE787",
	teal: "#1F9E8F",
	tealDark: "#0E5F56",
	red: "#DA3633",
	redDark: "#86191A",
	redLight: "#FF7B72",
	amber: "#E3A008",
	text: "#FFFFFF",
	muted: "#8C8580",
	dim: "#4A4440",
};

const FONT = `font-family="Segoe UI, SF Pro Display, Helvetica, Arial, sans-serif"`;

const esc = (s: string) =>
	s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

/** Kürzt Text passend für eine Taste. */
export function clip(s: string, max: number): string {
	const clean = s.replace(/\s+/g, " ").trim();
	return clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
}

/** Bricht Text in Zeilen um (hart, falls nötig). */
function wrap(s: string, width: number, maxLines: number): string[] {
	const words = s.replace(/\s+/g, " ").trim().split(" ");
	const lines: string[] = [];
	let line = "";
	for (let w of words) {
		while (w.length > width) {
			if (line) {
				lines.push(line);
				line = "";
			}
			lines.push(w.slice(0, width));
			w = w.slice(width);
		}
		if ((line + " " + w).trim().length > width) {
			lines.push(line);
			line = w;
		} else line = (line + " " + w).trim();
	}
	if (line) lines.push(line);
	if (lines.length > maxLines) {
		const cut = lines.slice(0, maxLines);
		cut[maxLines - 1] = clip(cut[maxLines - 1] + " …", width);
		return cut;
	}
	return lines;
}

function svg(body: string, w = 144, h = 144): string {
	const xml = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
	return "data:image/svg+xml;charset=utf8," + encodeURIComponent(xml);
}

/** Für den Drehregler (Pixmap) lieber Base64. */
function svg64(body: string, w: number, h: number): string {
	const xml = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
	return "data:image/svg+xml;base64," + Buffer.from(xml, "utf8").toString("base64");
}

let gid = 0;
function background(from: string, to: string, w = 144, h = 144): string {
	const id = "bg" + gid++;
	return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#${id})"/>`;
}

/** Sanfter Lichtschein oben – lässt die Tasten „gläsern“ wirken. */
const shine = (w = 144) => `<ellipse cx="${w / 2}" cy="-20" rx="${w * 0.75}" ry="60" fill="#FFFFFF" opacity="0.07"/>`;

/** Claude-artiger Stern aus abgerundeten Strahlen. */
export function sparkle(cx: number, cy: number, r: number, color: string, rotation = 0): string {
	const rays = [0, 45, 90, 135, 22.5, 67.5, 112.5, 157.5];
	return rays
		.map((a, i) => {
			const len = i < 4 ? r : r * 0.72;
			const w = i < 4 ? r * 0.24 : r * 0.17;
			return `<rect x="${cx - w / 2}" y="${cy - len}" width="${w}" height="${len * 2}" rx="${w / 2}" fill="${color}" transform="rotate(${a + rotation} ${cx} ${cy})"/>`;
		})
		.join("");
}

function label(text: string, y: number, size: number, color = C.text, weight = 700, x = 72, anchor = "middle"): string {
	return `<text x="${x}" y="${y}" ${FONT} font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(text)}</text>`;
}

/** Kleine Plakette „2/3“ oben rechts, wenn mehrere Anfragen warten. */
function pager(idx: number, count: number, dark = false): string {
	if (count < 2) return "";
	const t = `${idx + 1}/${count > 9 ? "9+" : count}`;
	const w = 14 + t.length * 10;
	return `<rect x="${136 - w}" y="8" width="${w}" height="24" rx="12" fill="${dark ? "#000" : "#FFF"}" opacity="${dark ? 0.55 : 0.95}"/>` +
		label(t, 26, 16, dark ? "#FFF" : "#111", 800, 136 - w / 2);
}

/** Countdown-Balken am unteren Rand: wie lange du noch Zeit hast. */
function timerBar(progress: number | undefined, color = "#FFFFFF"): string {
	if (progress === undefined) return "";
	const p = Math.max(0, Math.min(1, progress));
	const warn = p < 0.25;
	return `<rect x="0" y="137" width="144" height="7" fill="#000" opacity="0.35"/>` +
		`<rect x="0" y="137" width="${(144 * p).toFixed(1)}" height="7" fill="${warn ? C.amber : color}" opacity="0.9"/>`;
}

const check = (cx: number, cy: number, s: number, color: string) =>
	`<path d="M ${cx - s} ${cy} L ${cx - s / 3} ${cy + s * 0.7} L ${cx + s} ${cy - s * 0.7}" fill="none" stroke="${color}" stroke-width="${s * 0.38}" stroke-linecap="round" stroke-linejoin="round"/>`;

const doubleCheck = (cx: number, cy: number, s: number, color: string) =>
	check(cx - s * 0.45, cy, s * 0.8, color) + check(cx + s * 0.45, cy, s * 0.8, color);

const cross = (cx: number, cy: number, s: number, color: string) =>
	`<path d="M ${cx - s} ${cy - s} L ${cx + s} ${cy + s} M ${cx + s} ${cy - s} L ${cx - s} ${cy + s}" stroke="${color}" stroke-width="${s * 0.42}" stroke-linecap="round"/>`;

const stopIcon = (cx: number, cy: number, s: number, color: string) =>
	`<rect x="${cx - s}" y="${cy - s}" width="${s * 2}" height="${s * 2}" rx="${s * 0.35}" fill="${color}"/>`;

const arrowOut = (cx: number, cy: number, color: string) =>
	`<rect x="${cx - 26}" y="${cy - 20}" width="44" height="40" rx="9" fill="none" stroke="${color}" stroke-width="7"/>` +
	`<path d="M ${cx - 2} ${cy + 2} L ${cx + 26} ${cy - 26} M ${cx + 8} ${cy - 27} L ${cx + 27} ${cy - 27} L ${cx + 27} ${cy - 8}" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`;

const moon = (cx: number, cy: number, r: number, color: string, bg: string) =>
	`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/><circle cx="${cx + r * 0.45}" cy="${cy - r * 0.35}" r="${r * 0.85}" fill="${bg}"/>`;

const bell = (cx: number, cy: number, color: string) =>
	`<path d="M ${cx - 20} ${cy + 12} L ${cx - 20} ${cy - 4} A 20 20 0 0 1 ${cx + 20} ${cy - 4} L ${cx + 20} ${cy + 12} L ${cx + 26} ${cy + 18} L ${cx - 26} ${cy + 18} Z" fill="${color}"/><circle cx="${cx}" cy="${cy + 25}" r="6" fill="${color}"/>`;

/** Komplett schwarze Taste („unsichtbar“, bis eine Anfrage kommt). */
export const blank = () => svg(`<rect width="144" height="144" fill="#000"/>`);

// ---------- gemeinsame Typen ----------

export interface PendingView {
	tool: string;
	detail: string;
	project: string;
	count: number;
	idx: number;
	/** verbleibende Zeit 0..1 */
	progress?: number;
	canAlways: boolean;
}

// ---------- Status-Taste ----------

export function statusIdle(
	status: "idle" | "working" | "done" | "input",
	frame: number,
	activity: { tool: string; project: string },
	opts: { showProject: boolean; paused: boolean },
): string {
	const pausedBadge = opts.paused ? `<circle cx="122" cy="22" r="14" fill="#000" opacity="0.6"/>` + moon(122, 22, 8, C.amber, "#000") : "";
	switch (status) {
		case "working": {
			const sub = opts.showProject && activity.tool ? clip(activity.tool, 12) : "arbeitet" + ".".repeat((frame % 3) + 1);
			return svg(
				background(T.bg2, T.bg) + shine() +
					`<circle cx="72" cy="56" r="44" fill="${T.accent}" opacity="${0.08 + (frame % 2) * 0.05}"/>` +
					sparkle(72, 56, 32, T.accent, frame * 15) +
					label(sub, 118, 19, T.light, 700) +
					(opts.showProject && activity.project ? label(clip(activity.project, 15), 136, 13, C.muted, 500) : "") +
					pausedBadge,
			);
		}
		case "done":
			return svg(
				background("#12301C", T.bg) + shine() +
					`<circle cx="72" cy="56" r="34" fill="${C.green}"/>` +
					check(72, 56, 17, C.text) +
					label("Fertig", 118, 22, C.greenLight) +
					(opts.showProject && activity.project ? label(clip(activity.project, 15), 136, 13, C.muted, 500) : "") +
					pausedBadge,
			);
		case "input":
			return svg(
				background("#33270C", T.bg) + shine() +
					bell(72, 46, C.amber) +
					label("Wartet auf", 110, 19, C.text, 700) +
					label("dich", 132, 19, C.amber, 700) +
					pausedBadge,
			);
		default:
			return svg(
				background(T.bg2, T.bg) + shine() +
					sparkle(72, 58, 34, opts.paused ? C.dim : T.accent) +
					label(opts.paused ? "Pausiert" : "Bereit", 124, 20, opts.paused ? C.amber : C.muted, 600) +
					pausedBadge,
			);
	}
}

export function statusPending(p: PendingView, on: boolean): string {
	return svg(
		background(on ? T.accent : T.dark, on ? T.dark : T.bg) + shine() +
			`<rect x="4" y="4" width="136" height="136" rx="20" fill="none" stroke="${on ? T.on : T.accent}" stroke-width="5" opacity="${on ? 0.85 : 0.6}"/>` +
			sparkle(72, 42, 21, on ? T.on : T.light) +
			label("FREIGABE?", 92, 22, on ? T.on : C.text, 800) +
			label(clip(p.tool, 11), 116, 18, on ? T.on : T.light, 600) +
			(p.project ? label(clip(p.project, 15), 132, 12, on ? T.on : C.muted, 500) : "") +
			pager(p.idx, p.count, true) +
			timerBar(p.progress, on ? T.on : T.light),
	);
}

// ---------- Freigeben / Immer erlauben / Ablehnen ----------

export type DecisionKind = "approve" | "always" | "deny";

const DECISION_STYLE: Record<DecisionKind, { word: string; a: string; b: string; light: string }> = {
	approve: { word: "Freigeben", a: C.green, b: C.greenDark, light: C.greenLight },
	always: { word: "Immer OK", a: C.teal, b: C.tealDark, light: "#7FE3D6" },
	deny: { word: "Ablehnen", a: C.red, b: C.redDark, light: C.redLight },
};

function decisionIcon(kind: DecisionKind, cx: number, cy: number, s: number, color: string) {
	if (kind === "approve") return check(cx, cy, s, color);
	if (kind === "always") return doubleCheck(cx, cy, s, color);
	return cross(cx, cy, s * 0.95, color);
}

export function decisionKey(
	kind: DecisionKind,
	p: PendingView | undefined,
	opts: { hideWhenIdle: boolean; showDetail: boolean; pulse: boolean; showTimer: boolean },
): string {
	const st = DECISION_STYLE[kind];

	// „Immer erlauben“ geht nur, wenn Claude eine Regel dafür vorschlägt.
	const unavailable = kind === "always" && p && !p.canAlways;

	if (!p || unavailable) {
		if (opts.hideWhenIdle && !unavailable) return blank();
		return svg(
			`<rect width="144" height="144" fill="${T.bg}"/>` +
				`<circle cx="72" cy="56" r="32" fill="none" stroke="#2E2A27" stroke-width="5"/>` +
				decisionIcon(kind, 72, 56, 15, "#3E3833") +
				label(st.word, 120, 20, "#4E4743", 600) +
				(unavailable ? label("nicht möglich", 138, 12, C.dim, 500) : ""),
		);
	}

	const sub = opts.showDetail ? clip(p.detail || p.tool, 13) : clip(p.tool, 12);
	return svg(
		background(st.a, st.b) + shine() +
			`<rect x="4" y="4" width="136" height="136" rx="20" fill="none" stroke="${st.light}" stroke-width="5" opacity="${opts.pulse ? 0.95 : 0.35}"/>` +
			`<circle cx="72" cy="48" r="29" fill="#FFFFFF" opacity="0.17"/>` +
			decisionIcon(kind, 72, 48, 14, C.text) +
			label(st.word, 100, 21, C.text, 800) +
			label(sub, 123, 15, "#FFFFFF", 500).replace('fill="#FFFFFF"', 'fill="#FFFFFF" opacity="0.85"') +
			pager(p.idx, p.count, true) +
			(opts.showTimer ? timerBar(p.progress) : ""),
	);
}

// ---------- Claude öffnen ----------

export function openKey(hasPending: boolean, pulse: boolean): string {
	if (hasPending) {
		return svg(
			background(T.bg2, T.bg) + shine() +
				`<rect x="4" y="4" width="136" height="136" rx="20" fill="none" stroke="${T.accent}" stroke-width="5" opacity="${pulse ? 1 : 0.35}"/>` +
				arrowOut(68, 52, T.accent) +
				label("Ansehen", 108, 21, C.text, 800) +
				label("in Claude", 128, 15, T.light, 500),
		);
	}
	return svg(
		background(T.bg2, T.bg) + shine() +
			sparkle(72, 52, 30, T.accent) +
			label("Claude", 110, 21, C.text, 700) +
			label("öffnen", 130, 15, C.muted, 500),
	);
}

// ---------- Pause ----------

export function pauseKey(paused: boolean): string {
	if (paused) {
		return svg(
			background("#3A2A08", "#160F04") + shine() +
				moon(72, 54, 28, C.amber, "#2A1E07") +
				label("Pausiert", 112, 21, C.amber, 800) +
				label("Claude fragt selbst", 131, 12, "#B89A60", 500),
		);
	}
	return svg(
		background(T.bg2, T.bg) + shine() +
			`<rect x="50" y="32" width="14" height="44" rx="5" fill="${T.accent}"/><rect x="80" y="32" width="14" height="44" rx="5" fill="${T.accent}"/>` +
			label("Aktiv", 112, 21, C.text, 800) +
			label("drücken = Pause", 131, 12, C.muted, 500),
	);
}

// ---------- Info: zeigt die ganze Anfrage ----------

export function infoKey(p: PendingView | undefined, activity: { tool: string; project: string }, status: string): string {
	if (!p) {
		return svg(
			background(T.bg2, T.bg) + shine() +
				`<circle cx="72" cy="48" r="26" fill="none" stroke="${T.accent}" stroke-width="5"/>` +
				label("i", 60, 34, T.accent, 800) +
				label(status === "working" && activity.tool ? clip(activity.tool, 12) : "Keine Anfrage", 106, 17, C.muted, 600) +
				(activity.project ? label(clip(activity.project, 15), 126, 13, C.dim, 500) : ""),
		);
	}
	const lines = wrap(p.detail || "(keine Details)", 15, 4);
	return svg(
		`<rect width="144" height="144" fill="#0D0C0B"/>` +
			`<rect width="144" height="34" fill="${T.accent}"/>` +
			label(clip(p.tool, 10), 24, 18, T.on, 800, 10, "start") +
			pager(p.idx, p.count, true).replace(/y="8"/, 'y="5"').replace(/y="26"/, 'y="23"') +
			lines.map((l, i) => `<text x="10" y="${58 + i * 20}" font-family="Cascadia Mono, Consolas, Menlo, monospace" font-size="15" fill="#E8E2DD">${esc(l)}</text>`).join("") +
			(p.project ? label(clip(p.project, 17), 138, 12, C.muted, 500, 10, "start") : "") +
			timerBar(p.progress, T.light),
	);
}

// ---------- Statistik ----------

export function statsKey(s: { allowed: number; denied: number; total: number; avgMs: number }, rangeLabel: string): string {
	const max = Math.max(1, s.allowed, s.denied);
	const bar = (x: number, v: number, color: string) => {
		const h = Math.max(3, (v / max) * 52);
		return `<rect x="${x}" y="${80 - h}" width="30" height="${h}" rx="6" fill="${color}"/>` + label(String(v), 98, 17, C.text, 800, x + 15);
	};
	const avg = s.avgMs ? (s.avgMs / 1000).toFixed(1).replace(".", ",") + " s" : "–";
	return svg(
		background(T.bg2, T.bg) + shine() +
			label(rangeLabel, 22, 14, T.light, 700) +
			bar(30, s.allowed, C.green) +
			bar(84, s.denied, C.red) +
			label("Ø " + avg, 124, 15, C.muted, 600) +
			label(s.total + " gesamt", 140, 11, C.dim, 500),
	);
}

// ---------- Nutzung (Tokens) ----------

export function usageKey(
	u: { tokens: number; messages: number; series: { value: number }[]; window: { active: boolean; end: number } },
	rangeLabel: string,
	compactNum: (n: number) => string,
	isWindow: boolean,
): string {
	const vals = u.series.map((s) => s.value);
	const max = Math.max(1, ...vals);
	const n = vals.length;
	const gap = 2;
	const w = (120 - gap * (n - 1)) / n;
	const bars = vals
		.map((v, i) => {
			const h = Math.max(v ? 3 : 1.5, (v / max) * 30);
			return `<rect x="${(12 + i * (w + gap)).toFixed(1)}" y="${(132 - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(2, w / 2)}" fill="${T.accent}" opacity="${v ? 0.95 : 0.3}"/>`;
		})
		.join("");
	let sub = `${u.messages} Antworten`;
	if (isWindow) {
		if (u.window.active) {
			const min = Math.max(0, Math.round((u.window.end - Date.now()) / 60000));
			sub = `noch ${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")} h`;
		} else sub = "kein Fenster aktiv";
	}
	return svg(
		background(T.bg2, T.bg) + shine() +
			label(rangeLabel, 22, 14, T.light, 700) +
			label(compactNum(u.tokens), 62, compactNum(u.tokens).length > 6 ? 28 : 34, C.text, 800) +
			label("Tokens", 80, 12, C.muted, 600) +
			label(sub, 97, 13, C.muted, 500) +
			bars,
	);
}

// ---------- Limit als Ring ----------

type LimitWin = { used: number; resetsAt: number; reset?: boolean } | undefined;

/** Farbe nach Rest: viel frei = grün, wird knapp = gelb, fast leer = rot. */
export function limitColor(free: number): string {
	return free >= 50 ? "#3FB950" : free >= 20 ? "#F2B33D" : "#F0524D";
}

/** free bestimmt die Farbe, fill (Standard = free) wie weit der Ring gefüllt ist. */
function ring(cx: number, cy: number, r: number, width: number, free: number | null, fill = free): string {
	const len = 2 * Math.PI * r;
	const track = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="${width}"/>`;
	if (free === null || fill === null) return track.replace("/>", ` stroke-dasharray="3 5"/>`);
	const f = Math.max(0, Math.min(100, fill)) / 100;
	if (f <= 0) return track;
	return (
		track +
		`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${limitColor(free)}" stroke-width="${width}" stroke-linecap="round" stroke-dasharray="${(len * f).toFixed(1)} ${len.toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>`
	);
}

function resetText(w: LimitWin, now: number): string {
	if (!w || !w.resetsAt) return "";
	if (w.reset) return "zurückgesetzt";
	const d = new Date(w.resetsAt);
	const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
	const min = Math.round((w.resetsAt - now) / 60000);
	if (min < 60) return `Reset in ${Math.max(1, min)} min`;
	if (w.resetsAt - now < 20 * 3600_000) return `Reset ${hm}`;
	return `Reset ${["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][d.getDay()]} ${hm}`;
}

/**
 * Runde Limit-Anzeige wie im iPhone-Widget.
 * mode "both": außen 5 Stunden, innen Woche. Sonst ein großer Ring für ein Fenster.
 */
export function limitKey(
	l: { fiveHour?: LimitWin; sevenDay?: LimitWin },
	mode: "both" | "five_hour" | "seven_day",
	now = Date.now(),
	show: "free" | "used" = "free",
): string {
	const free = (w: LimitWin) => (w ? Math.round(100 - w.used) : null);
	// Angezeigter Wert: frei oder verbraucht. Die Farbe richtet sich immer nach dem Rest.
	const val = (f: number | null) => (f === null ? null : show === "used" ? 100 - f : f);
	const word = show === "used" ? "verbraucht" : "frei";
	const bg = background(T.bg2, T.bg) + shine();
	if (mode === "both") {
		const f5 = free(l.fiveHour);
		const f7 = free(l.sevenDay);
		const main = f5 ?? f7;
		return svg(
			bg +
				ring(72, 72, 61, 9, f5, val(f5)) +
				ring(72, 72, 45, 8, f7, val(f7)) +
				(main === null
					? label("–", 74, 30, C.muted, 800) + label("warte auf", 92, 11, C.muted, 600) + label("Claude", 104, 11, C.muted, 600)
					: label(`${val(main)}%`, 72, 26, C.text, 800) +
						label(f5 !== null ? (show === "used" ? "5 h verbr." : "5 h frei") : `Woche ${word}`, 87, 10.5, C.muted, 600) +
						(f5 !== null && f7 !== null ? label(`Woche ${val(f7)}%`, 100, 9.5, limitColor(f7), 700) : "")),
		);
	}
	const w = mode === "five_hour" ? l.fiveHour : l.sevenDay;
	const f = free(w);
	return svg(
		bg +
			ring(72, 72, 58, 12, f, val(f)) +
			label(mode === "five_hour" ? "5 STUNDEN" : "WOCHE", 50, 10, T.light, 800) +
			(f === null
				? label("–", 84, 32, C.muted, 800) + label("warte auf Claude", 102, 10, C.muted, 600)
				: label(`${val(f)}%`, 86, 32, C.text, 800) + label(resetText(w, now) || word, 104, 10.5, C.muted, 600)),
	);
}

// ---------- Drehregler-Display (Stream Deck +) ----------

export function dialCanvas(
	p: PendingView | undefined,
	status: string,
	activity: { tool: string; project: string },
	paused: boolean,
	frame: number,
): string {
	const W = 200;
	const H = 100;
	if (!p) {
		const text = paused ? "Pausiert" : status === "working" ? clip(activity.tool || "arbeitet", 13) : status === "done" ? "Fertig" : status === "input" ? "Wartet auf dich" : "Bereit";
		return svg64(
			background(T.bg2, T.bg, W, H) + shine(W) +
				sparkle(40, 50, 24, paused ? C.dim : T.accent, status === "working" ? frame * 15 : 0) +
				label("Claude", 44, 18, C.text, 800, 78, "start") +
				label(text, 68, 14, status === "done" ? C.greenLight : status === "input" || paused ? C.amber : C.muted, 600, 78, "start") +
				(activity.project ? label(clip(activity.project, 16), 86, 11, C.dim, 500, 78, "start") : ""),
			W,
			H,
		);
	}
	const lines = wrap(p.detail || "", 22, 2);
	return svg64(
		background(T.accent, T.dark, W, H) + shine(W) +
			label(clip(p.tool, 12), 24, 17, T.on, 800, 12, "start") +
			(p.count > 1 ? label(`${p.idx + 1}/${p.count}`, 24, 14, T.on, 700, 188, "end") : "") +
			lines.map((l, i) => `<text x="12" y="${48 + i * 17}" font-family="Cascadia Mono, Consolas, monospace" font-size="13" fill="${T.on}" opacity="0.92">${esc(l)}</text>`).join("") +
			label("Drehen: blättern · Drücken: OK · Tippen: Nein", 90, 9, T.on, 600, 12, "start").replace(`fill="${T.on}"`, `fill="${T.on}" opacity="0.7"`) +
			(p.progress !== undefined ? `<rect x="0" y="96" width="${W * Math.max(0, p.progress)}" height="4" fill="${T.on}" opacity="0.8"/>` : ""),
		W,
		H,
	);
}

// ---------- Kurze Rückmeldung nach dem Drücken ----------

export type FlashKind = "approve" | "always" | "deny" | "stop" | "open" | "none" | "paused" | "resumed" | "all";

export function flash(kind: FlashKind, n = 0): string {
	switch (kind) {
		case "approve":
			return svg(background(C.green, C.greenDark) + check(72, 60, 26, C.text) + label("Freigegeben", 122, 18, C.text, 800));
		case "always":
			return svg(background(C.teal, C.tealDark) + doubleCheck(72, 58, 24, C.text) + label("Gemerkt", 116, 20, C.text, 800) + label("immer erlaubt", 134, 12, C.text, 500));
		case "all":
			return svg(background(C.green, C.greenDark) + doubleCheck(72, 58, 24, C.text) + label(`${n}× frei`, 122, 20, C.text, 800));
		case "deny":
			return svg(background(C.red, C.redDark) + cross(72, 58, 22, C.text) + label("Abgelehnt", 122, 20, C.text, 800));
		case "stop":
			return svg(background(C.red, "#4A0C0C") + stopIcon(72, 56, 22, C.text) + label("Gestoppt", 122, 20, C.text, 800));
		case "open":
			return svg(background(T.accent, T.dark) + arrowOut(68, 56, T.on) + label("Öffne…", 122, 20, T.on, 800));
		case "paused":
			return svg(background("#3A2A08", "#160F04") + moon(72, 56, 26, C.amber, "#2A1E07") + label("Pause an", 122, 20, C.amber, 800));
		case "resumed":
			return svg(background(T.accent, T.dark) + sparkle(72, 56, 28, T.on) + label("Wieder aktiv", 122, 18, T.on, 800));
		default:
			return svg(`<rect width="144" height="144" fill="${T.bg}"/>` + label("Keine", 66, 20, C.muted, 600) + label("Anfrage", 92, 20, C.muted, 600));
	}
}
