// Erzeugt alle statischen Icons (SVG) für das Plugin – aus demselben Zeichencode wie die Live-Tasten.
// Aufruf: npm run icons
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import ts from "typescript";

const out = "com.claudedeck.approval.sdPlugin/imgs";
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/keys`, { recursive: true });
mkdirSync(`${out}/list`, { recursive: true });

// render.ts im Speicher übersetzen und laden
const src = readFileSync("src/render.ts", "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
mkdirSync(".tmp", { recursive: true });
const tmp = path.resolve(".tmp/render.mjs");
writeFileSync(tmp, js);
const draw = await import(pathToFileURL(tmp).href);
rmSync(".tmp", { recursive: true, force: true });

const decode = (uri) => decodeURIComponent(uri.replace(/^data:image\/svg\+xml;charset=utf8,/, ""));
const write = (name, content) => writeFileSync(`${out}/${name}.svg`, content.endsWith("\n") ? content : content + "\n");

// ---------- Tasten-Standardbilder (144×144) ----------
const sample = { tool: "Bash", detail: "npm run build", project: "mein-projekt", count: 1, idx: 0, progress: 0.7, canAlways: true };
const opts = { hideWhenIdle: false, showDetail: true, pulse: true, showTimer: false };

write("keys/status", decode(draw.statusIdle("idle", 0, { tool: "", project: "" }, { showProject: false, paused: false })));
write("keys/approve", decode(draw.decisionKey("approve", sample, opts)));
write("keys/always", decode(draw.decisionKey("always", sample, opts)));
write("keys/deny", decode(draw.decisionKey("deny", sample, opts)));
write("keys/open", decode(draw.openKey(false, true)));
write("keys/info", decode(draw.infoKey(undefined, { tool: "", project: "" }, "idle")));
write("keys/pause", decode(draw.pauseKey(false)));
write("keys/stats", decode(draw.statsKey({ allowed: 12, denied: 3, total: 15, avgMs: 2400 }, "Heute")));
const demoSeries = [2, 5, 3, 8, 6, 9, 4].map((v) => ({ value: v * 1e5 }));
const compactDemo = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(".", ",") + " M" : Math.round(n / 1e3) + " k");
void demoSeries, compactDemo;
write("keys/usage", decode(draw.limitKey({ fiveHour: { used: 23, resetsAt: Date.now() + 9e6 }, sevenDay: { used: 41, resetsAt: Date.now() + 2e8 } }, "both")));
write("keys/dial",Buffer.from(draw.dialCanvas(sample, "working", { tool: "", project: "" }, false, 0).split(",")[1], "base64").toString("utf8"));

// ---------- Galerie aller Zustände (nur zum Anschauen, nicht im Plugin) ----------
if (process.argv.includes("--gallery")) {
	const act = { tool: "Edit", project: "claude-deck" };
	const multi = { ...sample, count: 3, idx: 1, progress: 0.2 };
	const cells = [];
	for (const theme of Object.keys(draw.THEMES)) {
		draw.setTheme(theme);
		const row = [
			draw.statusIdle("idle", 0, act, { showProject: true, paused: false }),
			draw.statusIdle("working", 2, act, { showProject: true, paused: false }),
			draw.statusIdle("done", 0, act, { showProject: true, paused: false }),
			draw.statusIdle("input", 0, act, { showProject: true, paused: true }),
			draw.statusPending(multi, true),
			draw.decisionKey("approve", multi, { ...opts, showTimer: true }),
			draw.decisionKey("always", sample, opts),
			draw.decisionKey("deny", sample, opts),
			draw.openKey(true, true),
			draw.infoKey({ ...multi, detail: "git commit -m 'Claude Deck v2: Themes, Verlauf und Drehregler'" }, act, "working"),
			draw.pauseKey(true),
			draw.statsKey({ allowed: 12, denied: 3, total: 15, avgMs: 2400 }, "Heute"),
			draw.flash("always"),
			draw.flash("stop"),
		];
		cells.push(`<h3>${theme}</h3><div class="row">${row.map((u) => `<img src="${u}">`).join("")}<img class="dial" src="${draw.dialCanvas(multi, "working", act, false, 0)}"></div>`);
	}
	const file = process.argv[process.argv.indexOf("--gallery") + 1];
	writeFileSync(
		file,
		`<!doctype html><meta charset="utf-8"><style>body{background:#111;color:#aaa;font:12px sans-serif;margin:12px}.row{display:flex;flex-wrap:wrap;gap:8px}img{width:96px;height:96px;border-radius:12px}img.dial{width:200px;height:100px}h3{margin:14px 0 6px}</style>${cells.join("")}`,
	);
	console.log("Galerie:", file);
}

// ---------- Icons in der Aktionsliste (weiße Linien, 20×20) ----------
const line = (body) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const spark = (cx, cy, r) =>
	[0, 45, 90, 135]
		.map((a) => `<line x1="${cx}" y1="${cy - r}" x2="${cx}" y2="${cy + r}" transform="rotate(${a} ${cx} ${cy})"/>`)
		.join("");

write("list/status", line(spark(12, 12, 9)));
write("list/approve", line(`<path d="M5 12.5l4.5 4.5L19 7.5"/>`));
write("list/always", line(`<path d="M2 12.5l4 4L14 8.5"/><path d="M10 16.5l1 0L22 6.5"/>`));
write("list/deny", line(`<path d="M6 6l12 12M18 6L6 18"/>`));
write("list/open", line(`<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>`));
write("list/info", line(`<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>`));
write("list/pause", line(`<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>`));
write("list/stats", line(`<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>`));
write("list/usage", line(`<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/>`));
write("list/dial",line(`<circle cx="12" cy="12" r="8"/><path d="M12 4v4"/><path d="M3 12a9 9 0 0 1 2-5.6M21 12a9 9 0 0 0-2-5.6"/>`));

// ---------- Plugin- und Kategorie-Icon ----------
const sparkFill = (cx, cy, r, color) =>
	[0, 45, 90, 135, 22.5, 67.5, 112.5, 157.5]
		.map((a, i) => {
			const len = i < 4 ? r : r * 0.72;
			const w = i < 4 ? r * 0.24 : r * 0.17;
			return `<rect x="${cx - w / 2}" y="${cy - len}" width="${w}" height="${len * 2}" rx="${w / 2}" fill="${color}" transform="rotate(${a} ${cx} ${cy})"/>`;
		})
		.join("");

write(
	"plugin",
	`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="g" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#E58A68"/><stop offset="1" stop-color="#B4583A"/></linearGradient></defs><rect width="256" height="256" rx="58" fill="url(#g)"/><ellipse cx="128" cy="-10" rx="190" ry="110" fill="#fff" opacity="0.12"/>${sparkFill(128, 128, 82, "#FFFFFF")}</svg>`,
);
write("category", `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">${sparkFill(14, 14, 12, "#FFFFFF")}</svg>`);

console.log("Icons erstellt in", out);
