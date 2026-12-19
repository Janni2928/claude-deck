# Claude Deck – Stream Deck Plugin

Dein Stream Deck zeigt an, wenn Claude eine Freigabe braucht. Ein Tastendruck gibt frei, merkt sich die Regel, lehnt ab, stoppt Claude oder holt Claude nach vorne.

## Die Tasten

| Taste | Kurz drücken | Lang drücken |
|---|---|---|
| **Claude Status** | Freigeben (ohne Anfrage: Claude öffnen) | Claude öffnen |
| **Freigeben** | aktuelle Anfrage freigeben | **alle** offenen Anfragen freigeben |
| **Immer erlauben** | freigeben + Regel merken (Claude fragt dafür nie wieder) | – |
| **Ablehnen** | ablehnen | ablehnen **und Claude stoppen** |
| **Claude öffnen** | Claude nach vorne holen, Anfrage dorthin übergeben | – |
| **Anfrage-Details** | zur nächsten Anfrage blättern (zeigt den ganzen Befehl) | Claude öffnen |
| **Pause** | Stream Deck stumm schalten – Claude fragt wieder selbst | – |
| **Statistik** | Zeitraum wechseln (Heute / 7 Tage / Gesamt) | – |
| **Nutzung** | Limit als Ring (5 h außen, Woche innen) → nur 5 h → nur Woche → Tokens heute | – |
| **Drehregler** (Stream Deck +) | drehen = blättern, drücken = freigeben, tippen = ablehnen, lang tippen = öffnen | |

Was kurz und lang drücken machen, kannst du bei jeder Taste im Menü frei einstellen.

**Auf den Tasten:** Countdown-Balken (wie lange du noch Zeit hast), Seitenzähler „2/3“ bei mehreren Anfragen, Projekt und gerade laufendes Werkzeug, 6 Farbthemes (Claude, Ozean, Violett, Mint, Mono, Neon).

## Das Menü (Taste in der Stream Deck App anklicken)

- **Kopf**: Status, Pause-Schalter und auf einen Blick: Tokens heute, Restzeit im 5-Stunden-Fenster, Freigaben heute
- **Taste**: große Vorschau der angeklickten Taste, kurz/lang belegen, Anzeige-Schalter, Live-Vorschau aller Claude-Tasten
- **Nutzung**: Tokens heute / 5 h / 7 Tage / 30 Tage / gesamt mit Balkendiagramm (Maus drüber = genauer Wert), 5-Stunden-Fenster mit Restzeit, Aufteilung nach Projekt, Modell und Token-Art
- **Verlauf**: Statistik (freigegeben / abgelehnt / Ø Reaktionszeit / häufigstes Werkzeug) und die letzten Anfragen
- **Optionen**: Verbindung mit einem Klick, Test-Anfragen, Farbthema, Töne (bei Anfrage, Wiederholung solange sie wartet, wenn Claude fertig ist – mit Vorhören), Ruhezeit, Limit-Warnung, was „Claude öffnen“ startet, Wartezeit und was danach passiert (Claude fragt selbst oder ablehnen)
- **Pro Taste**: Status-Taste kann ohne Anfrage das Claude-Logo, den Limit-Ring oder die Tokens zeigen; Limit wahlweise als „% frei“ oder „% verbraucht“

**Limit in Prozent (Pro/Max-Abo):** Claude Code gibt bei jeder Antwort an die Statuszeile weiter, wie viel vom 5-Stunden- und vom Wochen-Limit verbraucht ist. Beim Verbinden trägt Claude Deck deshalb auch eine Statuszeile ein (nur wenn du keine eigene hast) – sie schickt die Prozente ans Stream Deck und zeigt im Terminal z. B. `Claude Deck · 5h 77 % frei · Woche 59 % frei`.

Die Token-Nutzung wird aus den lokalen Claude-Code-Verläufen (`~/.claude/projects`) gelesen – nichts verlässt deinen PC. Gezählt wird Claude Code auf diesem Rechner, nicht Chats im Browser. Im Terminal geht's auch: `npm run usage`.

## Einrichten (einmalig)

1. Stream Deck neu starten.
2. Die Tasten aus der Kategorie **Claude** aufs Deck ziehen.
3. Eine Taste anklicken → Tab **Setup** → **Installieren**.
4. Claude einmal neu starten.

Danach verbindet sich alles nach jedem PC-Start von selbst: Stream Deck startet mit Windows, das Plugin startet mit Stream Deck und repariert die Verbindung bei Bedarf automatisch.

## So funktioniert's

```
Claude Code ──Hooks──▶ claude-hook.cjs ──HTTP 127.0.0.1:27632──▶ Plugin ──▶ Stream Deck
                        ◀── allow / allow+Regel / deny / deny+Stopp / (nichts = normaler Dialog) ──┘
```

- Freigeben geht **nur per echtem Tastendruck**. Der lokale Server hat keinen Endpunkt zum Freigeben und lehnt Browser-Anfragen ab.
- Läuft das Plugin nicht, ist Pause aktiv oder drückst du nichts innerhalb der Wartezeit, fragt Claude ganz normal selbst.
- Antwortest du direkt in Claude, verschwindet die Anfrage automatisch vom Stream Deck.
- Der Verlauf liegt lokal in `~/.claude-deck/history.json`.

## Installieren aus dem Repo

```powershell
npm install
npm run build
cmd /c mklink /J "%APPDATA%\Elgato\StreamDeck\Plugins\com.claudedeck.approval.sdPlugin" "%CD%\com.claudedeck.approval.sdPlugin"
```

Danach Stream Deck neu starten. Benötigt Stream Deck 7.1+ und Node.js.

## Entwickeln in VS Code

- `Strg+Shift+B` → Plugin bauen
- Task **Bauen + Stream Deck neu starten** nach Code-Änderungen
- `npm test` → Selbsttest (spielt echte Hook-Aufrufe gegen den Plugin-Server durch)
- `npm run ui` → Menü-Vorschau im Browser: http://127.0.0.1:5178/ui/settings.html (Parameter: `?key=deny&tab=history&theme=neon`)
- `npm run icons` → Icons neu erzeugen (`-- --gallery datei.html` erzeugt eine Galerie aller Tasten-Zustände)
- Code: `src/` (Plugin), `hook/claude-hook.cjs` (Hook), `com.claudedeck.approval.sdPlugin/ui/` (Menü)
