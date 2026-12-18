import { spawn } from "node:child_process";
import { hub } from "./state.js";

/** Auswahl an Hinweistönen (Windows-Systemklänge bzw. macOS-Sounds). */
export const SOUNDS: Record<string, { win: string; mac: string; label: string }> = {
	off: { win: "", mac: "", label: "Aus" },
	soft: { win: "Windows Notify Calendar.wav", mac: "Glass", label: "Sanft" },
	ping: { win: "Windows Notify System Generic.wav", mac: "Ping", label: "Ping" },
	chime: { win: "chimes.wav", mac: "Hero", label: "Glocke" },
	alert: { win: "Windows Exclamation.wav", mac: "Sosumi", label: "Hinweis" },
	tada: { win: "tada.wav", mac: "Funk", label: "Tada" },
};

let last = 0;

export function playSound(name = hub.globals.sound): void {
	const s = SOUNDS[name];
	if (!s || name === "off") return;
	// Nicht zu oft hintereinander klingeln.
	if (Date.now() - last < 1500) return;
	last = Date.now();

	try {
		if (process.platform === "win32") {
			const file = `C:\\Windows\\Media\\${s.win}`;
			const child = spawn(
				"powershell.exe",
				["-NoProfile", "-NonInteractive", "-Command", `(New-Object Media.SoundPlayer '${file}').PlaySync()`],
				{ windowsHide: true, stdio: "ignore", detached: true },
			);
			child.on("error", () => {});
			child.unref();
		} else if (process.platform === "darwin") {
			const child = spawn("afplay", [`/System/Library/Sounds/${s.mac}.aiff`], { stdio: "ignore", detached: true });
			child.on("error", () => {});
			child.unref();
		}
	} catch {
		/* Ton ist nur Zugabe */
	}
}
