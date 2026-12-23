# Changelog

All notable changes to Filamentry are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

- New look: a sidebar with the Filamentry mark, import counter, printer and account status, version and GitHub link; a top bar that stays in place with search, printer status, an add menu, notifications and your avatar; a tab bar on phones. Paper grain and a soft accent gradient, both optional.
- Overview is the new start page: printer and AMS, key figures, spools running low, recent prints with their cost, costs this month and the value of your stock, imports waiting, stock per material and sealed spools. Choose which tiles you see, make them wide or narrow and drag them into place; the layout follows you to every device.
- Search everything from the top bar (Ctrl K): spools, filaments, prints, imports, pages and settings.
- Notifications: prints finished, failed or waiting for a spool; spools running low; an unknown spool in an AMS slot; imports waiting; a printer going offline and coming back. Turn each kind on or off and set the "running low" weight under Profile › Notifications.
- Settings moved under the profile: Appearance (theme, grain, gradient, start page, currency), Notifications, Connections (Bambu account), Labels and About. Your preferences are stored on the server, so every device shows the same.
- The printer page shows firmware versions with readable names: printer, AMS units, toolhead, motion controller and main board.
- Printer page and Overview in the workshop style: every filled AMS slot shows its spool drawn with brand ring, name, weight left, meter and code, with "Active", "Running low" and "Unknown spool" badges. A tray Filamentry does not know is named by its colour ("White · PETG · No RFID").
- When the printer is idle you see the last print: title, filament used, duration, layers and what each slot used.
- The printer page puts the print status next to the printer's details (model, firmware, connection, serial shown masked), then the filament in the printer, the AMS units with humidity in percent and temperature, and the firmware list.

- Forgot your password? Type the 12 recovery words on the sign-in page to set a new one; it also tells you your user name and signs out every session.
- Creating the account, signing in and resetting the password now offer the password to the browser's password manager.
- Adding a spool: searching your own filaments now leads straight to the catalogue when nothing matches (for example Prusament).

- Spool in slot: Filamentry knows which spool sits in which AMS slot. RFID spools are linked automatically and unlinked when the tray empties or another spool is loaded. For other trays it suggests the closest spools; one clear match is preselected. Choose a spool, or add the tray as a new spool. Inventory shows "In Carbon X1 · AMS A3" and a spool can be put in a slot or taken out from its panel.
- Printers reconnect on their own after Filamentry restarts, once the key is unlocked.
- Usage per print: every print is recorded with its state, progress and the slots it used. When it ends, the filament use per slot is read from the Bambu cloud and booked as a "used" event on the spool, with the print title. Cancelled prints are booked in proportion. Nothing is booked twice.
- Prints page with filters, a detail panel, spool linking, changing grams and moving usage to another spool; totals stay right on both spools.
- Link a spool to a print afterwards: usage from a slot with no spool is booked at the time of the print once you link one. Putting a spool in a slot offers the earlier prints from that slot (same material and colour, last 14 days) to book, per print.
- Import recent prints from the Bambu cloud (7 to 180 days) without touching any spool; book them per print.
- QR labels per spool: a QR code that opens the spool in Filamentry, the spool code, brand, colour with a swatch, material, weight and the FILAMENTRY mark. Formats: TZe tape (9, 12, 18, 24 mm), Brother DK 62 × 29 mm stickers and a plain A4 sheet. Download PNG (180 dpi for tape, 300 dpi for stickers) or SVG, or print through the browser at the exact label size. Black only by default; the colour swatch in colour is an option.
- Select several spools in the inventory and make all their labels in one go.
- Scanning a label opens the app on that spool. The address in the QR code is a setting (Link settings in the label window, and under Profile › Labels).
- Filament catalogue (SpoolmanDB snapshot, about 10,500 filaments): type "bambu pla basic jade" in the add-spool dialog and material, colours, density, weights and finish are filled in. An "Update catalogue" button fetches the latest copy.
- Import page with an inbox: paste invoice text (Bambu Lab order lines recognised), upload a CSV file (example file included) or read a Spoolman once. Lines are matched to your filaments or the catalogue, marked sure or check, and only become spools when you add them.
- Sign-in: one admin user created in the first-start wizard (also once on existing installs), scrypt password hashing, sessions you can list and end, rate limiting without revealing which user names exist.
- Password sign-in can be Always, Only on my own network, or Off. Trusted reverse proxies are set with `TRUSTED_PROXIES`; `FILAMENTRY_PASSWORD_LOGIN=true` gives emergency access.
- Optional sign-in with Pocket ID, Authentik, Authelia or Keycloak (OpenID Connect with PKCE). The client secret is stored encrypted and never shown. Link your identity from the profile.
- Sign-in page with a calm spool animation, user menu in the top bar and a profile page (account, sessions, sign-in). Every API call and the live stream now need a session.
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
