import http from "node:http";
import path from "node:path";
import { createHash } from "node:crypto";
import streamDeck from "@elgato/streamdeck";
import { hub, type ClaudeStatus } from "./state.js";
import { setLimits } from "./limits.js";

/**
 * Kleiner lokaler Server, über den das Hook-Skript von Claude Code mit dem Plugin spricht.
 *
 * Sicherheit: Der Server lauscht nur auf 127.0.0.1 und nimmt keine Anfragen aus dem Browser an
 * (alles mit Origin-Header wird abgelehnt). Es gibt bewusst KEINEN Endpunkt zum Freigeben –
 * freigeben kann man nur mit einem echten Tastendruck auf dem Stream Deck.
 */
let server: http.Server | undefined;
let runningPort = 0;
let lastError = "";
let retryTimer: NodeJS.Timeout | undefined;
let lastContact = 0;

export function serverInfo() {
	return { running: !!server?.listening, port: runningPort, error: lastError, lastContact };
}

export function startServer(port: number): void {
	if (server?.listening && runningPort === port) return;
	clearTimeout(retryTimer);
	server?.close();
	lastError = "";

	const srv = http.createServer(handle);
	server = srv;
	srv.on("error", (err: NodeJS.ErrnoException) => {
		lastError = err.code === "EADDRINUSE" ? `Port ${port} belegt – neuer Versuch…` : err.message;
		streamDeck.logger.error(`Server-Fehler: ${err.message}`);
		hub.emit("change");
		// Beim Hochfahren kann der Port kurz belegt sein: einfach erneut versuchen.
		if (server === srv) retryTimer = setTimeout(() => server === srv && startServer(port), 5000);
	});
	srv.listen(port, "127.0.0.1", () => {
		runningPort = port;
		streamDeck.logger.info(`Claude Deck lauscht auf 127.0.0.1:${port}`);
		hub.emit("change");
	});
}

/** Fingerabdruck einer Werkzeug-Nutzung, um sie im PostToolUse wiederzuerkennen. */
function matchKey(session: unknown, tool: unknown, input: unknown): string {
	return createHash("sha1")
		.update(`${session}|${tool}|${JSON.stringify(input ?? {})}`)
		.digest("hex");
}

function handle(req: http.IncomingMessage, res: http.ServerResponse): void {
	if (req.headers.origin) return send(res, 403, { error: "forbidden" });

	if (req.method === "GET" && req.url === "/health") {
		return send(res, 200, { ok: true, app: "claude-deck", paused: hub.globals.paused });
	}
	if (req.method !== "POST") return send(res, 404, { error: "not found" });

	readJson(req)
		.then(async (body) => {
			lastContact = Date.now();

			if (req.url === "/permission") {
				// Pausiert: sofort an Claude zurückgeben – du antwortest dort ganz normal.
				if (hub.globals.paused) return send(res, 200, { decision: "ask" });

				const tool = String(body.tool_name ?? "Werkzeug");
				const suggestions = Array.isArray(body.permission_suggestions) ? body.permission_suggestions : [];
				const pending = hub.add(
					{
						matchKey: matchKey(body.session_id, body.tool_name, body.tool_input),
						sessionId: String(body.session_id ?? ""),
						tool: prettyTool(tool, body),
						detail: describe(tool, body.tool_input),
						project: body.cwd ? path.basename(String(body.cwd)) : "",
						isTest: false,
						canAlways: suggestions.length > 0,
					},
					hub.globals.timeoutSec,
				);
				// Bricht der Hook ab (z. B. weil du in Claude selbst geantwortet hast), Anfrage entfernen.
				const reqId = hub.pending[hub.pending.length - 1]?.id;
				res.on("close", () => {
					if (res.writableEnded) return;
					hub.pending.find((r) => r.id === reqId)?.resolve({ behavior: "ask" }, "claude");
				});
				const { decision, outcome } = await pending;
				return send(res, 200, {
					decision: decision.behavior,
					...(outcome === "timeout" ? { timeout: true } : {}),
					...(decision.behavior === "allow" && decision.always ? { updatedPermissions: suggestions } : {}),
					...(decision.behavior === "deny" && decision.interrupt ? { interrupt: true } : {}),
				});
			}

			if (req.url === "/limits") {
				return send(res, 200, { ok: setLimits(body.rate_limits) });
			}

			if (req.url === "/status") {
				const status = String(body.status) as ClaudeStatus;
				const event = String(body.event ?? "");
				const sid = String(body.session_id ?? "");

				// Werkzeug ist gelaufen → passende Anfrage wurde in Claude beantwortet.
				if (event === "PostToolUse") hub.clearMatch(matchKey(body.session_id, body.tool_name, body.tool_input));
				// Neuer Prompt oder Claude fertig → alles dieser Sitzung ist erledigt.
				if ((event === "UserPromptSubmit" || event === "Stop") && sid) hub.clearSession(sid);

				if (["idle", "working", "done", "input"].includes(status)) {
					hub.setStatus(status, {
						tool: body.tool_name ? prettyTool(String(body.tool_name), body) : event === "UserPromptSubmit" ? "denkt nach" : "",
						project: body.cwd ? path.basename(String(body.cwd)) : hub.activity.project,
					});
				}
				return send(res, 200, { ok: true });
			}

			send(res, 404, { error: "not found" });
		})
		.catch(() => send(res, 400, { error: "bad request" }));
}

/** MCP-Werkzeuge haben lange Namen wie mcp__server__tool – kürzen. */
function prettyTool(tool: string, body: Record<string, any>): string {
	if (tool.startsWith("mcp__")) {
		const parts = tool.split("__");
		return parts[parts.length - 1] || tool;
	}
	return tool;
}

/** Kurze, lesbare Beschreibung dessen, was Claude tun möchte. */
export function describe(tool: string, input: unknown): string {
	if (!input || typeof input !== "object") return "";
	const i = input as Record<string, unknown>;
	const pick = (...keys: string[]) => {
		for (const k of keys) if (typeof i[k] === "string" && i[k]) return String(i[k]);
		return "";
	};
	if (tool === "Bash" || tool === "PowerShell") return pick("command");
	if (["Edit", "Write", "Read", "MultiEdit", "NotebookEdit"].includes(tool)) {
		const file = pick("file_path", "notebook_path");
		return file ? path.basename(file) : "";
	}
	if (tool === "WebFetch") return pick("url").replace(/^https?:\/\//, "");
	if (tool === "WebSearch") return pick("query");
	return pick("description", "command", "url", "path", "query", "prompt");
}

function readJson(req: http.IncomingMessage): Promise<Record<string, any>> {
	return new Promise((resolve, reject) => {
		let data = "";
		req.setEncoding("utf8");
		req.on("data", (chunk) => {
			data += chunk;
			if (data.length > 5_000_000) req.destroy();
		});
		req.on("end", () => {
			try {
				resolve(data ? JSON.parse(data) : {});
			} catch (e) {
				reject(e);
			}
		});
		req.on("error", reject);
	});
}

function send(res: http.ServerResponse, code: number, body: unknown): void {
	if (res.writableEnded || res.destroyed) return;
	res.writeHead(code, { "Content-Type": "application/json" });
	res.end(JSON.stringify(body));
}
