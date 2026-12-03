# Watchlist im Kino (Berlin)

Zeigt, welche Filme deiner Letterboxd-Watchlist gerade in Berliner Kinos laufen: Yorck, die kleinen Kinos von Indiekino und die großen Ketten (CineStar, UCI, CinemaxX, Cineplex, Zoo Palast) über berlin.de/kino.

## So funktioniert's
- Jede Nacht holt ein automatischer Job (GitHub Actions, Datei `.github/workflows/update.yml`) das Programm und die Watchlists und speichert sie in `docs/data/`.
- Die Website liegt im Ordner `docs/` und wird über GitHub Pages veröffentlicht.
- Der Abgleich passiert im Browser.

## Freunde hinzufügen
Datei `usernames.txt` auf GitHub öffnen, auf den Stift klicken, den Letterboxd-Namen in eine neue Zeile schreiben und auf „Commit changes“ klicken. Nach ein paar Minuten ist die Watchlist da.
Freunde können auch ohne Eintrag ihre Watchlist-Datei hochladen (Letterboxd → Settings → Data → Export).

## Sofort aktualisieren
Reiter „Actions“ → „Programm aktualisieren“ → „Run workflow“.

## Hinweis
Privates, nicht-kommerzielles Projekt. Programmdaten: yorck.de, indiekino.de. Alle Angaben ohne Gewähr.
