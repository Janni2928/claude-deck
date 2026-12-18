// Zeigt das Einstellungsmenü im Browser (Demo-Modus, ohne Stream Deck).  Aufruf: npm run ui
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("com.claudedeck.approval.sdPlugin");
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png" };
const port = Number(process.env.PORT) || 5178;

http
	.createServer(async (req, res) => {
		const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
		if (url === "/") return res.writeHead(302, { Location: "/ui/settings.html" }).end();
		const file = path.join(root, url);
		if (!file.startsWith(root)) return res.writeHead(403).end();
		try {
			const data = await readFile(file);
			res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" }).end(data);
		} catch {
			res.writeHead(404).end("not found");
		}
	})
	.listen(port, "127.0.0.1", () => console.log(`Menü-Vorschau: http://127.0.0.1:${port}/`));
