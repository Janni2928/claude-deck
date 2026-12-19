/* Claude Deck – Einstellungsmenü (Property Inspector). Spricht direkt über das Stream-Deck-WebSocket. */
"use strict";

// ---------- Grundwerte (spiegeln src/actions.ts & src/state.ts) ----------

const BASE = {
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
const KIND_DEFAULTS = {
	usage: { pressAction: "none", holdAction: "none" },
	status: { pressAction: "approve", holdAction: "open" },
	approve: { pressAction: "approve", holdAction: "approveAll" },
	always: { pressAction: "always", holdAction: "none" },
	deny: { pressAction: "deny", holdAction: "stop" },
	open: { pressAction: "open", holdAction: "none" },
	info: { pressAction: "next", holdAction: "open" },
	pause: { pressAction: "pause", holdAction: "none" },
	stats: { pressAction: "none", holdAction: "none" },
	dial: {},
};
const GLOBAL_DEFAULTS = {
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

const KEY_INFO = {
	status: ["Status-Taste", "Zeigt, was Claude macht – und blinkt, sobald eine Freigabe wartet."],
	approve: ["Freigeben", "Leuchtet grün auf, sobald Claude fragt. Lang drücken gibt alle offenen Anfragen frei."],
	always: ["Immer erlauben", "Gibt frei und merkt sich die Regel – Claude fragt dafür nicht mehr."],
	deny: ["Ablehnen", "Leuchtet rot auf. Lang drücken lehnt ab und stoppt Claude komplett."],
	open: ["Claude öffnen", "Holt Claude nach vorne – bei offener Anfrage direkt zum Dialog."],
	info: ["Anfrage-Details", "Zeigt den ganzen Befehl. Drücken blättert zur nächsten Anfrage."],
	pause: ["Pause", "Schaltet das Stream Deck stumm – Claude fragt dann wieder selbst."],
	stats: ["Statistik", "Wie oft du freigegeben und abgelehnt hast."],
	usage: ["Nutzung & Limit", "Wie viel Prozent deines Claude-Limits noch frei sind – als Ring, wie im iPhone-Widget. Oder deine Tokens."],
	dial: ["Drehregler", "Für Stream Deck +: Anfragen mit einem Dreh durchblättern und entscheiden."],
};

const COMMANDS = [
	["approve", "Freigeben", "i-check", "#3fb950"],
	["always", "Immer OK", "i-checks", "#1f9e8f"],
	["approveAll", "Alle frei", "i-checks", "#3fb950"],
	["deny", "Ablehnen", "i-x", "#f0524d"],
	["stop", "Stoppen", "i-stop", "#f0524d"],
	["open", "Öffnen", "i-open", null],
	["next", "Nächste", "i-next", null],
	["pause", "Pause", "i-pause", "#f2b33d"],
	["none", "Nichts", "i-dash", null],
];

const THEMES = {
	claude: { a: "#D97757", hi: "#F3A683", lo: "#A94F31", on: "#FFFFFF", label: "Claude" },
	ocean: { a: "#3B82F6", hi: "#93C5FD", lo: "#1D4ED8", on: "#FFFFFF", label: "Ozean" },
	violet: { a: "#8B5CF6", hi: "#C4B5FD", lo: "#5B21B6", on: "#FFFFFF", label: "Violett" },
	forest: { a: "#14B8A6", hi: "#5EEAD4", lo: "#0F766E", on: "#FFFFFF", label: "Mint" },
	mono: { a: "#E7E5E4", hi: "#FFFFFF", lo: "#A8A29E", on: "#111111", label: "Mono" },
	neon: { a: "#FF2BD6", hi: "#5CF6FF", lo: "#A3108A", on: "#FFFFFF", label: "Neon" },
};

const OUTCOME = {
	allow: ["Freigegeben", "i-check"],
	always: ["Immer erlaubt", "i-checks"],
	deny: ["Abgelehnt", "i-x"],
	stop: ["Gestoppt", "i-stop"],
	ask: ["An Claude", "i-open"],
	claude: ["In Claude", "i-open"],
	timeout: ["Abgelaufen", "i-clock"],
	paused: ["Pausiert", "i-moon"],
};

let ws, uuid, actionUUID, kind = "status";
let keySettings = { ...BASE };
let globals = { ...GLOBAL_DEFAULTS };
let last = null; // letzter Status vom Plugin
let statRange = "today";
let uRange = "today";
try { uRange = localStorage.getItem("cd-urange") || "today"; } catch {}
let sounds = { off: "Aus", soft: "Sanft", ping: "Ping", chime: "Glocke", alert: "Hinweis", tada: "Tada" };

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const icon = (id) => `<svg><use href="#${id}"/></svg>`;
const sparkSvg = (color) =>
	[0, 45, 90, 135, 22.5, 67.5, 112.5, 157.5]
		.map((a, i) => {
			const len = i < 4 ? 19 : 13.5;
			const w = i < 4 ? 4.6 : 3.3;
			return `<rect x="${24 - w / 2}" y="${24 - len}" width="${w}" height="${len * 2}" rx="${w / 2}" ${color ? `fill="${color}"` : ""} transform="rotate(${a} 24 24)"/>`;
		})
		.join("");

// ---------- Aufbau ----------

$("#spark").innerHTML = sparkSvg();
$$(".deck figure").forEach((f) => (f.querySelector("img").src = `../imgs/keys/${f.dataset.kind}.svg`));
$("#dialPreview").src = "../imgs/keys/dial.svg";
$$(".seg").forEach((s) => s.style.setProperty("--n", $$("button", s).length));

// Befehls-Auswahl
$$(".cmds").forEach((el) => {
	el.innerHTML = COMMANDS.map(
		([v, t, ic, c]) => `<button data-value="${v}" ${c ? `style="--c:${c}"` : ""}>${icon(ic)}<span>${t}</span></button>`,
	).join("");
});

// Themes
$("#themes").innerHTML = Object.entries(THEMES)
	.map(
		([k, t]) =>
			`<button data-value="${k}" style="--a:${t.a};--d:${t.lo};--o:${t.on}"><span class="sw"><svg viewBox="0 0 48 48">${sparkSvg()}</svg></span>${t.label}</button>`,
	)
	.join("");

function buildSounds() {
	const html = Object.entries(sounds)
		.map(([k, label]) => `<button data-value="${k}">${icon(k === "off" ? "i-x" : "i-sound")}<span>${label}</span></button>`)
		.join("");
	$("#sounds").innerHTML = html;
	$("#doneSounds").innerHTML = html;
}
buildSounds();

// Stunden für die Ruhezeit
const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${String(h).padStart(2, "0")}:00</option>`).join("");
$("#quietFrom").innerHTML = hours;
$("#quietTo").innerHTML = hours;

// ---------- Theme anwenden ----------

function applyTheme(name) {
	const t = THEMES[name] || THEMES.claude;
	const r = document.documentElement.style;
	const rgb = [1, 3, 5].map((i) => parseInt(t.a.slice(i, i + 2), 16)).join(", ");
	r.setProperty("--accent", t.a);
	r.setProperty("--accent-hi", t.hi);
	r.setProperty("--accent-lo", t.lo);
	r.setProperty("--accent-rgb", rgb);
	r.setProperty("--on-accent", t.on);
}

// ---------- Tabs ----------

const TAB_ORDER = ["key", "usage", "history", "options"];
function showTab(name, remember = true) {
	if (!TAB_ORDER.includes(name)) name = "key";
	const i = TAB_ORDER.indexOf(name);
	$("#tabs").style.setProperty("--i", i);
	$$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
	$$(".tab").forEach((p) => p.classList.toggle("on", p.dataset.panel === name));
	if (remember) try { localStorage.setItem("cd-tab", name); } catch {}
}
$("#tabs").addEventListener("click", (e) => {
	const b = e.target.closest("button");
	if (b) showTab(b.dataset.tab);
});
$("#glance").addEventListener("click", (e) => {
	const b = e.target.closest("[data-goto]");
	if (b) showTab(b.dataset.goto);
});
let storedTab = null;
try { storedTab = localStorage.getItem("cd-tab"); } catch {}
showTab(storedTab || "key", false);

// ---------- Verbindung zu Stream Deck ----------

// eslint-disable-next-line no-unused-vars
function connectElgatoStreamDeckSocket(port, inUUID, registerEvent, inInfo, inActionInfo) {
	uuid = inUUID;
	const info = JSON.parse(inActionInfo);
	actionUUID = info.action;
	setKind(actionUUID.split(".").pop());
	keySettings = { ...BASE, ...KIND_DEFAULTS[kind], ...(info.payload.settings || {}) };

	ws = new WebSocket("ws://127.0.0.1:" + port);
	ws.onopen = () => {
		send({ event: registerEvent, uuid });
		send({ event: "getGlobalSettings", context: uuid });
		toPlugin({ cmd: "refresh" });
		renderAll();
	};
	ws.onmessage = (e) => {
		const msg = JSON.parse(e.data);
		if (msg.event === "didReceiveGlobalSettings") {
			globals = { ...GLOBAL_DEFAULTS, ...(msg.payload.settings || {}) };
			renderAll();
		} else if (msg.event === "didReceiveSettings") {
			keySettings = { ...BASE, ...KIND_DEFAULTS[kind], ...(msg.payload.settings || {}) };
			renderAll();
		} else if (msg.event === "sendToPropertyInspector") {
			const p = msg.payload || {};
			if (p.type === "status") onStatus(p);
			if (p.previews) showPreviews(p.previews);
		}
	};
}

function setKind(k) {
	kind = k;
	document.body.className = document.body.className.replace(/\bk-\w+/g, "").trim();
	document.body.classList.add("k-" + k);
	const [title, hint] = KEY_INFO[k] || ["Diese Taste", ""];
	$("#keyTitle").textContent = title;
	$("#keyHint").textContent = hint;
	$("#keyPreview").src = `../imgs/keys/${k}.svg`;
	$$(".deck figure").forEach((f) => f.classList.toggle("me", f.dataset.kind === k));
}

const send = (obj) => ws && ws.readyState === 1 && ws.send(JSON.stringify(obj));
const toPlugin = (payload) => send({ event: "sendToPlugin", action: actionUUID, context: uuid, payload });
const saveKey = () => send({ event: "setSettings", context: uuid, payload: keySettings });
const saveGlobals = () => send({ event: "setGlobalSettings", context: uuid, payload: globals });

// ---------- Darstellung ----------

function renderAll() {
	applyTheme(globals.theme);
	$$("[data-setting]").forEach((el) => setControl(el, keySettings[el.dataset.setting]));
	$$("[data-global]").forEach((el) => setControl(el, globals[el.dataset.global]));
	$("#timeoutOut").textContent = globals.timeoutSec + " s";
	$("#longOut").textContent = (globals.longPressMs / 1000).toFixed(2).replace(".", ",") + " s";
	document.body.classList.toggle("custom", globals.openTarget === "custom");
	document.body.classList.toggle("paused", !!globals.paused);
	const pb = $("#pauseBtn");
	pb.classList.toggle("on", !!globals.paused);
	pb.querySelector("span").textContent = globals.paused ? "Pausiert" : "Pause";
	setControl($("#statRange"), statRange);
	setControl($("#usageRange"), uRange);

	// Neue Einstellungen
	document.body.classList.toggle("quiet-on", !!globals.quietEnabled);
	document.body.classList.toggle("idle-limit", keySettings.idleView === "limit");
	const qs = $("#quietState");
	const quietNow = !!(last && last.quietNow);
	qs.textContent = globals.quietEnabled ? (quietNow ? "Ruhezeit aktiv" : `stumm ${pad(globals.quietFrom)}–${pad(globals.quietTo)} Uhr`) : "";
	qs.className = "state" + (quietNow && globals.quietEnabled ? " moon" : "");
	$("#timeoutNote").textContent =
		globals.timeoutAction === "deny"
			? `Reagierst du ${globals.timeoutSec} s lang nicht, wird die Anfrage abgelehnt – Claude macht dann ohne diesen Schritt weiter.`
			: `Reagierst du ${globals.timeoutSec} s lang nicht, zeigt Claude seinen eigenen Freigabe-Dialog.`;
}
function pad(h) {
	return String(Number(h) || 0).padStart(2, "0");
}

function setControl(el, value) {
	if (el.matches(".seg, .tiles, .cmds, .themes, .sounds")) {
		const buttons = $$("button", el);
		buttons.forEach((b) => b.classList.toggle("on", b.dataset.value === String(value)));
		el.style.setProperty("--i", Math.max(0, buttons.findIndex((b) => b.dataset.value === String(value))));
	} else if (el.type === "checkbox") {
		el.checked = !!value;
	} else {
		if (document.activeElement !== el) el.value = value ?? "";
		if (el.type === "range") el.style.setProperty("--fill", ((el.value - el.min) / (el.max - el.min)) * 100 + "%");
	}
}

function showPreviews(previews) {
	$$(".deck figure").forEach((f) => {
		const src = previews[f.dataset.kind];
		if (src) f.querySelector("img").src = src;
	});
	if (previews.dial) $("#dialPreview").src = previews.dial;
	if (previews[kind]) $("#keyPreview").src = previews[kind];
}

// ---------- Eingaben ----------

function bind(attr, store, save) {
	$$(`[${attr}]`).forEach((el) => {
		const key = el.getAttribute(attr);
		if (el.matches(".seg, .tiles, .cmds, .themes, .sounds")) {
			el.addEventListener("click", (e) => {
				const b = e.target.closest("button");
				if (!b) return;
				store()[key] = b.dataset.value;
				if (key === "sound" || key === "doneSound") {
					toPlugin({ cmd: "sound", sound: b.dataset.value });
					b.classList.remove("playing");
					void b.offsetWidth;
					b.classList.add("playing");
				}
				renderAll();
				save();
			});
		} else if (el.type === "checkbox") {
			el.addEventListener("change", () => {
				store()[key] = el.checked;
				renderAll();
				save();
			});
		} else if (el.type === "range" || el.type === "number") {
			el.addEventListener("input", () => {
				store()[key] = Number(el.value);
				renderAll();
			});
			el.addEventListener("change", save);
		} else {
			el.addEventListener("change", () => {
				store()[key] = el.tagName === "SELECT" ? Number(el.value) : el.value;
				renderAll();
				save();
			});
		}
	});
}
bind("data-setting", () => keySettings, saveKey);
bind("data-global", () => globals, saveGlobals);

$("#statRange").addEventListener("click", (e) => {
	const b = e.target.closest("button");
	if (!b) return;
	statRange = b.dataset.value;
	renderAll();
	if (last) renderStats(last);
});

$("#usageRange").addEventListener("click", (e) => {
	const b = e.target.closest("button");
	if (!b) return;
	uRange = b.dataset.value;
	try { localStorage.setItem("cd-urange", uRange); } catch {}
	renderAll();
	if (last) renderUsage(last);
});

$("#pauseBtn").addEventListener("click", () => {
	globals.paused = !globals.paused;
	renderAll();
	toPlugin({ cmd: "pause", value: globals.paused });
	toast(globals.paused ? "Pausiert – Claude fragt jetzt wieder selbst." : "Wieder aktiv!", true);
});
$("#btnInstall").addEventListener("click", () => toPlugin({ cmd: "install" }));
$("#btnInstallBanner").addEventListener("click", () => toPlugin({ cmd: "install" }));
$("#btnUninstall").addEventListener("click", () => toPlugin({ cmd: "uninstall" }));
$("#btnTest").addEventListener("click", () => toPlugin({ cmd: "test" }));
$("#btnTestMulti").addEventListener("click", () => toPlugin({ cmd: "testMulti" }));
$("#btnClear").addEventListener("click", () => {
	if ($("#btnClear").dataset.armed) {
		toPlugin({ cmd: "clearHistory" });
		delete $("#btnClear").dataset.armed;
	} else {
		$("#btnClear").dataset.armed = "1";
		toast("Nochmal tippen, um den Verlauf zu löschen.", false);
		setTimeout(() => delete $("#btnClear").dataset.armed, 3000);
	}
});

// ---------- Live-Status vom Plugin ----------

function onStatus(p) {
	last = p;
	if (p.globals) {
		globals = { ...GLOBAL_DEFAULTS, ...p.globals };
		renderAll();
	}
	if (p.sounds && Object.keys(p.sounds).join() !== Object.keys(sounds).join()) {
		sounds = p.sounds;
		buildSounds();
		renderAll();
	}
	const pending = p.pending || [];

	// Statuszeile
	let cls = "ok",
		text = "Bereit";
	if (!p.server) [cls, text] = ["err", p.serverError || "Plugin-Server aus"];
	else if (pending.length) [cls, text] = ["warn", pending.length === 1 ? "Freigabe nötig" : pending.length + " Freigaben nötig"];
	else if (globals.paused) [cls, text] = ["warn", "Pausiert"];
	else if (p.claude === "working") [cls, text] = ["work", p.activity && p.activity.tool ? "Claude: " + p.activity.tool : "Claude arbeitet…"];
	else if (p.claude === "input") [cls, text] = ["warn", "Claude wartet auf dich"];
	else if (p.claude === "done") [cls, text] = ["ok", "Fertig"];
	else if (!p.hookInstalled) [cls, text] = ["err", "Noch nicht verbunden"];
	$("#pill").className = "pill " + cls;
	$("#pillText").textContent = text;
	document.body.classList.toggle("pending", pending.length > 0);
	document.body.classList.toggle("working", p.claude === "working");

	// Warteliste
	$("#queueCard").classList.toggle("hidden", !pending.length);
	$("#queueCount").textContent = pending.length;
	$("#queue").innerHTML = pending
		.map(
			(r, i) =>
				`<li class="${i === p.selected ? "sel" : ""}"><div class="q-top"><b>${esc(r.tool)}</b><em>${esc(r.project || "")}</em></div>${r.detail ? `<code>${esc(r.detail)}</code>` : ""}</li>`,
		)
		.join("");

	// Setup
	step("#stepServer", p.server, p.server ? "Läuft auf Port " + p.port : p.serverError || "Nicht erreichbar");
	step("#stepHook", p.hookInstalled, p.hookInstalled ? "Verbunden ✓ – auch nach Neustarts" : "Noch nicht verbunden");
	step("#stepContact", !!p.lastContact, p.lastContact ? "Zuletzt " + ago(p.lastContact) : "Noch kein Kontakt seit dem Start");
	$("#btnInstall").textContent = p.hookInstalled ? "Erneuern" : "Installieren";
	$("#btnInstall").className = "btn sm" + (p.hookInstalled ? "" : " primary");
	const done = [p.server, p.hookInstalled].filter(Boolean).length;
	$("#setupProgress").textContent = done === 2 ? "Bereit" : done + " / 2";
	$("#setupProgress").classList.toggle("done", done === 2);
	$("#optDot").classList.toggle("hidden", done === 2);
	$("#hookPath").textContent = p.hookPath || "";
	$("#connectBanner").classList.toggle("hidden", !p.server || !!p.hookInstalled);

	const td = p.stats && p.stats.today;
	$("#gApproved").textContent = td ? String(td.allowed) : "–";

	renderUsage(p);
	renderLimits(p);
	renderStats(p);
	renderHistory(p.history || []);
	if (p.message) toast(p.message.text, p.message.ok);
}

function renderStats(p) {
	const s = (p.stats && p.stats[statRange]) || { allowed: 0, denied: 0, passed: 0, total: 0, avgMs: 0, topTool: "–" };
	$("#sAllowed").textContent = s.allowed;
	$("#sDenied").textContent = s.denied;
	$("#sAvg").textContent = s.avgMs ? (s.avgMs / 1000).toFixed(1).replace(".", ",") + " s" : "–";
	$("#sTop").textContent = s.topTool || "–";
	const t = Math.max(1, s.total);
	$(".r-ok").style.width = (s.allowed / t) * 100 + "%";
	$(".r-bad").style.width = (s.denied / t) * 100 + "%";
	$(".r-pass").style.width = (s.passed / t) * 100 + "%";
}

// ---------- Nutzung ----------

const USAGE_TITLE = { today: "heute", window: "im 5-h-Fenster", week: "in 7 Tagen", month: "in 30 Tagen", all: "insgesamt" };

function compact(n) {
	const f = (v, s) => (v >= 100 ? Math.round(v).toString() : v.toFixed(1).replace(".", ",").replace(",0", "")) + s;
	if (n >= 1e9) return f(n / 1e9, " Mrd");
	if (n >= 1e6) return f(n / 1e6, " M");
	if (n >= 1e3) return f(n / 1e3, " k");
	return String(n || 0);
}
const full = (n) => Number(n || 0).toLocaleString("de-DE");
const clock = (t) => new Date(t).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
function leftText(end) {
	const min = Math.max(0, Math.round((end - Date.now()) / 60000));
	return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")} h`;
}

function renderUsage(p) {
	const all = p.usage || {};
	const u = all[uRange];
	const today = all.today;

	// Kopfzeile
	$("#gToday").textContent = today && today.ready ? compact(today.tokens) : "–";
	const w = (u || today || {}).window;
	if (w && w.active) {
		$("#gWindow").textContent = leftText(w.end);
		$("#gWindowSub").textContent = "Fenster übrig";
	} else {
		$("#gWindow").textContent = "–";
		$("#gWindowSub").textContent = "kein Fenster aktiv";
	}
	if (!u) return;
	if (!u.ready) {
		$("#uTokens").textContent = "…";
		$("#uSource").textContent = "Lese deine Claude-Verläufe …";
		return;
	}

	// Kennzahlen
	$("#uTokens").textContent = compact(u.tokens);
	$("#uTokens").title = full(u.tokens) + " Tokens";
	$("#uMsgs").textContent = full(u.messages);
	$("#uSessions").textContent = full(u.sessions);
	$("#uTools").textContent = full(u.tools);

	// Balkendiagramm
	const vals = u.series.map((s) => s.value);
	const max = Math.max(0, ...vals);
	const empty = !u.messages;
	$("#uChart").classList.toggle("hidden", empty);
	$("#uEmpty").classList.toggle("hidden", !empty);
	const now = new Date();
	const nowIdx =
		uRange === "today" ? now.getHours()
		: uRange === "window" && w && w.active ? Math.floor((Date.now() - w.start) / 3600000)
		: vals.length - 1;
	$("#uMax").textContent = max ? compact(max) : "";
	$("#uBars").innerHTML = vals
		.map((v, i) => `<div class="col${v ? "" : " zero"}${i === nowIdx ? " now" : ""}" data-i="${i}"><i style="height:${max ? (v / max) * 100 : 0}%"></i></div>`)
		.join("");
	const L = u.series.map((s) => s.label);
	const mid = Math.floor((L.length - 1) / 2);
	$("#uAxis").innerHTML = L.length ? `<span>${esc(L[0])}</span><span>${esc(L[mid])}</span><span>${esc(L[L.length - 1])}</span>` : "";
	$("#uChart").setAttribute("aria-label", `Tokens ${USAGE_TITLE[uRange]}: ${full(u.tokens)}. Höchster Wert ${full(max)}.`);
	renderUsage.series = u.series;

	// 5-Stunden-Fenster
	if (w && w.active) {
		const pct = Math.min(100, ((Date.now() - w.start) / (w.end - w.start)) * 100);
		$("#wState").textContent = "aktiv";
		$("#wState").className = "state on";
		$("#wFill").style.width = pct + "%";
		$("#wStart").textContent = clock(w.start);
		$("#wEnd").textContent = clock(w.end);
		$("#wLeft").textContent = "noch " + leftText(w.end);
		$("#wTokens").textContent = compact(w.tokens);
		$("#wMsgs").textContent = full(w.messages);
	} else {
		$("#wState").textContent = "inaktiv";
		$("#wState").className = "state";
		$("#wFill").style.width = "0%";
		$("#wStart").textContent = "–";
		$("#wEnd").textContent = "–";
		$("#wLeft").textContent = "startet mit deiner nächsten Nachricht";
		$("#wTokens").textContent = "0";
		$("#wMsgs").textContent = "0";
	}

	// Aufschlüsselung
	const total = Math.max(1, u.tokens);
	const blist = (items) =>
		items.length
			? items
					.map((it) => {
						const pct = Math.round((it.value / total) * 100);
						return `<li><span class="n" title="${esc(it.name)}">${esc(it.name)}</span><span class="v">${compact(it.value)}<em>${pct} %</em></span><span class="track"><i style="width:${(it.value / total) * 100}%"></i></span></li>`;
					})
					.join("")
			: `<li><span class="n" style="color:var(--dim)">Keine Daten</span></li>`;
	$("#uProjects").innerHTML = blist(u.projects);
	$("#uModels").innerHTML = blist(u.models);
	$("#uKinds").innerHTML = blist([
		{ name: "Ausgabe (Claude schreibt)", value: u.output },
		{ name: "Eingabe (neu gelesen)", value: u.input },
		{ name: "Cache-Aufbau", value: u.cacheWrite },
	]);
	$("#uCache").textContent = u.cacheRead
		? `Zusätzlich ${compact(u.cacheRead)} Tokens aus dem Cache wiederverwendet – die sind sehr günstig und oben nicht mitgezählt.`
		: "";
	$("#uSource").textContent = `Zählt Claude Code auf diesem PC · aktualisiert ${ago(u.lastScan)} · alles bleibt lokal`;
}

// ---------- Limit-Ringe ----------

const limitColor = (free) => (free >= 50 ? "#3fb950" : free >= 20 ? "#f2b33d" : "#f0524d");

function gaugeSvg(free) {
	const r = 44, len = 2 * Math.PI * r;
	const arc = free === null ? 0 : (Math.max(0, Math.min(100, free)) / 100) * len;
	const track = `<circle cx="55" cy="55" r="${r}" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="11" ${free === null ? 'stroke-dasharray="3 6"' : ""}/>`;
	const fg = free ? `<circle class="arc" cx="55" cy="55" r="${r}" fill="none" stroke="${limitColor(free)}" stroke-width="11" stroke-linecap="round" stroke-dasharray="${arc.toFixed(1)} ${len.toFixed(1)}" transform="rotate(-90 55 55)"/>` : "";
	const txt = (y, s, w, c, t) => `<text x="55" y="${y}" text-anchor="middle" font-size="${s}" font-weight="${w}" fill="${c}" style="font-family:inherit">${t}</text>`;
	const center = free === null ? txt(61, 22, 800, "#6e655f", "–") : txt(60, 25, 800, "#f2ede9", free + "%") + txt(76, 10.5, 600, "#a59a92", "frei");
	return `<svg viewBox="0 0 110 110" role="img" aria-label="${free === null ? "keine Daten" : free + " Prozent frei"}">${track}${fg}${center}</svg>`;
}

function resetText(w) {
	if (!w || !w.resetsAt) return "";
	if (w.reset) return "zurückgesetzt";
	const d = new Date(w.resetsAt);
	const min = Math.round((w.resetsAt - Date.now()) / 60000);
	if (min < 60) return `Reset in ${Math.max(1, min)} min`;
	if (min < 20 * 60) return `Reset um ${clock(w.resetsAt)} (in ${Math.floor(min / 60)} h ${min % 60} min)`;
	return `Reset ${d.toLocaleDateString("de-DE", { weekday: "short" })} ${clock(w.resetsAt)}`;
}

function renderLimits(p) {
	const l = p.limits || { updated: 0 };
	const free = (w) => (w ? Math.round(100 - w.used) : null);
	const f5 = free(l.fiveHour), f7 = free(l.sevenDay);
	const g = (el, f, title, w) => {
		el.innerHTML = gaugeSvg(f) + `<figcaption><b>${title}</b><small>${f === null ? "noch keine Daten" : esc(resetText(w) || Math.round(w.used) + " % verbraucht")}</small></figcaption>`;
	};
	g($("#g5"), f5, "5 Stunden", l.fiveHour);
	g($("#g7"), f7, "Woche", l.sevenDay);
	$("#lHelp").classList.toggle("hidden", !!l.updated);
	$("#lStamp").textContent = l.updated ? "Stand " + ago(l.updated) : "";

	// Kopfzeile: echtes Limit, sobald es da ist
	if (f5 !== null) {
		$("#gWindow").textContent = f5 + " %";
		$("#gWindowSub").textContent = "5-h-Limit frei";
		$("#gRingArc").setAttribute("stroke-dasharray", `${((f5 / 100) * 56.5).toFixed(1)} 57`);
		$("#gRingArc").style.color = limitColor(f5);
		$("#gRingArc").setAttribute("stroke", limitColor(f5));
	} else {
		$("#gRingArc").setAttribute("stroke-dasharray", "0 57");
	}
}

// Tooltip im Diagramm
$("#uBars").addEventListener("mousemove", (e) => {
	const col = e.target.closest(".col");
	const tip = $("#uTip");
	const s = col && renderUsage.series && renderUsage.series[+col.dataset.i];
	if (!s) return tip.classList.remove("show");
	const label = /^\d+:00$/.test(s.label) ? `${s.label} – ${(parseInt(s.label) + 1) % 24}:00` : s.label;
	tip.innerHTML = `<b>${full(s.value)} Tokens</b><span>${esc(label)}</span>`;
	const chart = $("#uChart").getBoundingClientRect();
	const c = col.getBoundingClientRect();
	const half = tip.offsetWidth / 2;
	const x = Math.min(chart.width - half, Math.max(half, c.left - chart.left + c.width / 2));
	tip.style.left = x + "px";
	tip.classList.add("show");
});
$("#uBars").addEventListener("mouseleave", () => $("#uTip").classList.remove("show"));

function renderHistory(list) {
	$("#historyEmpty").classList.toggle("hidden", list.length > 0);
	$("#history").innerHTML = list
		.map((h) => {
			const [label, ic] = OUTCOME[h.outcome] || ["", "i-dash"];
			return `<li><span class="badge ${h.outcome}" title="${label}">${icon(ic)}</span><div class="h-main"><div class="h-top"><b>${esc(h.tool)}</b><time>${ago(h.t)}</time></div><code>${esc(h.detail || label)}</code></div></li>`;
		})
		.join("");
}

function step(sel, ok, text) {
	const li = $(sel);
	li.classList.toggle("ok", !!ok);
	li.classList.toggle("bad", !ok);
	li.querySelector("small").textContent = text;
}

function ago(t) {
	const s = Math.round((Date.now() - t) / 1000);
	if (s < 10) return "gerade eben";
	if (s < 60) return `vor ${s} s`;
	if (s < 3600) return `vor ${Math.round(s / 60)} min`;
	if (s < 86400) return `vor ${Math.round(s / 3600)} h`;
	return new Date(t).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });
}

function toast(text, ok) {
	const t = $("#toast");
	t.textContent = text;
	t.className = "toast show" + (ok ? "" : " bad");
	clearTimeout(toast.t);
	toast.t = setTimeout(() => t.classList.remove("show"), 4500);
}

function esc(s) {
	return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

// Zeitangaben aktuell halten
setInterval(() => {
	if (!last) return;
	renderHistory(last.history || []);
	renderUsage(last);
	renderLimits(last);
}, 30000);

// ---------- Demo-Ansicht (ohne Stream Deck, z. B. „npm run ui“) ----------
function demoUsage(now) {
	const hour = 3600000;
	const winStart = Math.floor((now - 2.2 * hour) / hour) * hour;
	const window = { start: winStart, end: winStart + 5 * hour, tokens: 612000, messages: 64, active: true };
	const mk = (labels, values, k) => {
		const tokens = values.reduce((a, b) => a + b, 0);
		return {
			ready: true, tokens, input: Math.round(tokens * 0.04), output: Math.round(tokens * 0.31), cacheWrite: Math.round(tokens * 0.65),
			cacheRead: tokens * 38, messages: Math.round(tokens / 9500), sessions: Math.max(1, Math.round(k * 2)), tools: Math.round(tokens / 7000),
			series: labels.map((label, i) => ({ label, value: values[i] })),
			projects: [
				{ name: "claude-deck", value: Math.round(tokens * 0.46) },
				{ name: "website", value: Math.round(tokens * 0.27) },
				{ name: "notizen", value: Math.round(tokens * 0.15) },
			],
			models: [
				{ name: "Opus 5.5", value: Math.round(tokens * 0.64) },
				{ name: "Sonnet 5.5", value: Math.round(tokens * 0.33) },
				{ name: "Haiku 5.5", value: Math.round(tokens * 0.03) },
			],
			window, lastScan: now - 12000,
		};
	};
	const h = new Date(now).getHours();
	const todayVals = Array.from({ length: 24 }, (_, i) => (i > h ? 0 : i < 9 ? 0 : [0, 40, 120, 210, 90, 0, 160, 260, 310, 180, 240, 280, 150, 60, 20][i - 9] * 1000 || 0));
	const day = (o) => new Date(now - o * 86400000).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
	return {
		today: mk(Array.from({ length: 24 }, (_, i) => `${i}:00`), todayVals, 0.5),
		window: mk(Array.from({ length: 5 }, (_, i) => `${new Date(winStart + i * hour).getHours()}:00`), [210000, 260000, 142000, 0, 0], 0.5),
		week: mk([6, 5, 4, 3, 2, 1, 0].map(day), [820e3, 0, 1240e3, 560e3, 1910e3, 730e3, 1880e3], 4),
		month: mk(Array.from({ length: 30 }, (_, i) => day(29 - i).slice(4)), Array.from({ length: 30 }, (_, i) => (i % 7 === 1 ? 0 : 300e3 + ((i * 7919) % 13) * 140e3)), 11),
		all: mk(Array.from({ length: 12 }, (_, i) => "W" + (i + 1)), [0, 0, 0, 420e3, 900e3, 1.2e6, 800e3, 2.1e6, 1.6e6, 2.4e6, 3.1e6, 7.1e6], 22),
	};
}

setTimeout(() => {
	if (ws) return;
	const q = new URLSearchParams(location.search);
	setKind(q.get("key") || "status");
	keySettings = { ...BASE, ...KIND_DEFAULTS[kind] };
	if (q.get("theme")) globals.theme = q.get("theme");
	if (q.get("tab")) showTab(q.get("tab"), false);
	renderAll();
	const now = Date.now();
	onStatus({
		server: true,
		port: 27632,
		claude: "working",
		activity: { tool: "Edit", project: "claude-deck" },
		hookInstalled: q.get("hook") !== "0",
		lastContact: now - 40000,
		selected: 0,
		globals,
		pending: [
			{ tool: "Bash", detail: "npm run build", project: "claude-deck" },
			{ tool: "WebFetch", detail: "docs.claude.com/hooks", project: "recherche" },
		],
		stats: {
			today: { allowed: 14, denied: 3, passed: 2, total: 19, avgMs: 2300, topTool: "Bash" },
			week: { allowed: 82, denied: 11, passed: 9, total: 102, avgMs: 2900, topTool: "Edit" },
			all: { allowed: 210, denied: 25, passed: 30, total: 265, avgMs: 3100, topTool: "Bash" },
		},
		usage: demoUsage(now),
		limits: q.get("limits") === "0" ? { updated: 0 } : {
			fiveHour: { used: 23, resetsAt: now + 2.6 * 3600000 },
			sevenDay: { used: 64, resetsAt: now + 3.2 * 86400000 },
			updated: now - 95000,
		},
		history: [
			{ t: now - 20000, tool: "Bash", detail: "git status", outcome: "allow" },
			{ t: now - 90000, tool: "Write", detail: "README.md", outcome: "always" },
			{ t: now - 300000, tool: "Bash", detail: "rm -rf dist", outcome: "deny" },
			{ t: now - 900000, tool: "WebFetch", detail: "github.com", outcome: "claude" },
			{ t: now - 4000000, tool: "Edit", detail: "src/index.ts", outcome: "timeout" },
		],
	});
}, 300);
