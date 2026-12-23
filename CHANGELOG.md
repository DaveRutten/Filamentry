# Changelog

All notable changes to Filamentry are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

- QR labels per spool: a QR code that opens the spool in Filamentry, the spool code, brand, colour with a swatch, material, weight and the FILAMENTRY mark. Formats: TZe tape (9, 12, 18, 24 mm), Brother DK 62 × 29 mm stickers and a plain A4 sheet. Download PNG (180 dpi for tape, 300 dpi for stickers) or SVG, or print through the browser at the exact label size. Black only by default; the colour swatch in colour is an option.
- Select several spools in the inventory and make all their labels in one go.
- Scanning a label opens the app on that spool. The address in the QR code is a setting (Link settings in the label window, and on the About page).
- Inventory: manufacturers, filaments and spools with a code per spool (F-0001), colours, finish, status, location, purchase details and notes. Several identical spools can be added at once.
- Add a spool straight from an AMS slot: material, colour, Bambu line, weight and RFID come from the printer. RFID spools in the AMS show which printer and slot they are in.
- Remaining weight is kept as a history of events (added, weighed, adjusted, emptied). Weigh a spool on a scale and Filamentry subtracts the empty spool weight. A calculation below zero shows 0 and asks you to weigh the spool.
- Inventory page with cards and a table, search, filters and grouping, a side panel per spool with its history, and managed locations (shelves, dry boxes).
- Multi-colour and silk spools are drawn with a smooth colour gradient.
- On a phone the menu is a tab bar at the bottom.
- Connection test build: connect a Bambu Lab printer over LAN (MQTT) and see exactly what it sends, including AMS slots, colours, RFID and firmware, plus a raw message viewer.
- FTPS test for the printer's file area (names, sizes and dates only).
- Bambu Lab cloud account login (password, e-mail code or authenticator code) to inspect devices and print history with filament use per slot. The password is never stored.
- Follow a printer live through the Bambu Lab cloud (no LAN-only or developer mode needed), including AMS humidity, temperature and every slot.
- Sign in with a token from your own browser when Bambu Lab's sign-in is blocked by its browser check; that check is recognised and explained instead of showing its HTML.
- Recovery words: the copy button also works over plain http on the LAN, and all twelve words are shown on one line for password managers.
- Access codes and tokens are encrypted (AES-256-GCM) with a key created on first start, kept in its own keys folder. Twelve recovery words restore it.
- Web interface in English and Dutch, with light, dark and system themes.
- Docker image for Unraid and other hosts, with a health check. SQLite for now; Postgres and MySQL are planned.
- Project started: README, licence (AGPL-3.0).
