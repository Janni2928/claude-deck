#!/usr/bin/env node
/**
 * Claude Deck – Hook für Claude Code.
 *
 *   node claude-hook.cjs permission <port>        → PermissionRequest: wartet auf deinen Tastendruck
 *   node claude-hook.cjs status <status> <port>   → meldet working / done / input ans Stream Deck
 *   node claude-hook.cjs statusline <port>        → Statuszeile: schickt dein Abo-Limit (5 h / Woche) ans Stream Deck
 *
 * Läuft das Stream-Deck-Plugin nicht, beendet sich der Hook sofort ohne Ausgabe –
 * Claude zeigt dann ganz normal seinen eigenen Freigabe-Dialog.
 */
"use strict";
const http = require("node:http");

const [, , mode, a, b] = process.argv;
const port = Number(mode === "status" ? b : a) || 27632;

function readStdin() {
	return new Promise((resolve) => {
		let data = "";
		if (process.stdin.isTTY) return resolve({});
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (c) => (data += c));
		process.stdin.on("end", () => {
			try {
				resolve(JSON.parse(data || "{}"));
			} catch {
				resolve({});
			}
		});
	});
}

function post(path, body, timeoutMs) {
	return new Promise((resolve) => {
		const payload = JSON.stringify(body);
		const req = http.request(
			{
				host: "127.0.0.1",
				port,
				path,
				method: "POST",
				headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
			},
			(res) => {
				let data = "";
				res.setEncoding("utf8");
				res.on("data", (c) => (data += c));
				res.on("end", () => {
					try {
						resolve(JSON.parse(data));
					} catch {
						resolve(null);
					}
				});
			},
		);
		if (timeoutMs) req.setTimeout(timeoutMs, () => req.destroy());
		req.on("error", () => resolve(null)); // Plugin läuft nicht → nichts tun
		req.end(payload);
	});
}

function out(decision) {
	process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }));
}

(async () => {
	const input = await readStdin();

	if (mode === "status") {
		// Status-Meldungen dürfen Claude nie aufhalten: kurzer Timeout.
		await post(
			"/status",
			{
				status: a,
				event: input.hook_event_name,
				session_id: input.session_id,
				cwd: input.cwd,
				tool_name: input.tool_name,
				tool_input: input.hook_event_name === "PostToolUse" ? input.tool_input : undefined,
			},
			1500,
		);
		process.exit(0);
	}

	if (mode === "statusline") {
		// Claude Code übergibt hier rate_limits (nur mit Pro/Max-Abo). Ans Plugin weiterreichen –
		// und eine kurze Statuszeile ausgeben, damit man es auch im Terminal sieht.
		const rl = input.rate_limits;
		if (rl) await post("/limits", { rate_limits: rl }, 800);
		const part = (name, w) =>
			w && Number.isFinite(Number(w.used_percentage)) ? `${name} ${Math.round(100 - Number(w.used_percentage))} % frei` : "";
		const line = ["Claude Deck", part("5h", rl && rl.five_hour), part("Woche", rl && rl.seven_day)].filter(Boolean).join(" · ");
		process.stdout.write(line);
		process.exit(0);
	}

	if (mode === "permission") {
		const res = await post("/permission", input);
		if (res && res.decision === "allow") {
			const decision = { behavior: "allow" };
			if (Array.isArray(res.updatedPermissions) && res.updatedPermissions.length) {
				decision.updatedPermissions = res.updatedPermissions; // „Immer erlauben“
			}
			out(decision);
		} else if (res && res.decision === "deny") {
			out({
				behavior: "deny",
				message: res.timeout
					? "Keine Antwort am Stream Deck – nach Ablauf der Wartezeit automatisch abgelehnt."
					: res.interrupt
						? "Über das Stream Deck abgelehnt und gestoppt."
						: "Über das Stream Deck abgelehnt.",
				...(res.interrupt ? { interrupt: true } : {}),
			});
		}
		// "ask" oder Fehler: keine Ausgabe → Claude fragt dich wie gewohnt selbst.
		process.exit(0);
	}

	process.exit(0);
})();
