# Filamentry

Self-hosted filament inventory for 3D printing. Filamentry tracks how much filament is left on every spool, using exact per-print usage read from your printers, and imports the spools you buy.

> Status: early development. The current build only tests the connection to your printer and Bambu Lab account. It has no sign-in yet: keep it on your LAN.

## Planned for v1

- Inventory of manufacturers, filaments and spools, with real colour swatches.
- Bambu Lab printers (all models, multiple AMS units) over LAN: usage per print calculated from the G-code, including cancelled prints and AMS spool switches.
- Prusa printers via PrusaLink (experimental).
- Import purchases from order e-mails (IMAP), pasted invoice lines, CSV or an existing Spoolman instance.
- QR labels per spool, MQTT output and ntfy notifications.
- One Docker image, data in a single volume, built-in backups.

## What the test build does

- **Inventory**: add spools by hand or from an AMS slot, see what is left, weigh or adjust them, and keep track of where each one is stored.
- **Spool in slot**: RFID spools are linked to their AMS slot automatically; other trays get suggestions, or you pick the spool. Printers reconnect after a restart.
- **Usage per print**: each print is booked on the spool it used, from the Bambu cloud's per-slot figures. Link a spool to a print afterwards and the history is corrected. Import recent prints too.
- **QR labels**: print or download a label per spool, or for a selection, on TZe tape, Brother DK stickers or an A4 sheet. The QR code opens that spool; set the address it points to under Link settings (for example your reverse-proxy address).
- **Filament catalogue**: search brand, line and colour (about 10,500 filaments) to fill in a new filament, and refresh the catalogue from its source.
- **Import**: paste order lines, upload a CSV file or read a Spoolman. Every line waits in an inbox where you check the match, quantity, price and location; only the lines you confirm become spools.
- **Bambu Lab account**: sign in with e-mail and password, plus the e-mail code or authenticator code if your account asks for one. You see your printers and recent print history, with filament use per AMS slot. The password is passed to Bambu Lab and never stored.
- **Follow a printer live** through the Bambu Lab cloud, with no LAN-only or developer mode needed: print state, progress, layers, AMS units with humidity and temperature, and every slot with material, colour, RFID and remaining percentage (RFID spools only).
- **LAN connection** (optional): MQTT and an FTPS test straight to the printer with its access code. Recent X1 firmware may need LAN-only mode with developer mode for this.
- **Raw messages**: the last messages from the printer, with serial numbers hidden, to see exactly what it sends.

Bambu Lab's cloud interface is not officially documented. Filamentry identifies itself with its own user agent and does not try to get past browser checks. If sign-in is blocked, you can paste the `token` cookie from your own browser session instead.

## Run on Unraid (test build)

There is no published image yet. Build it from this repository on any machine with Docker:

```sh
git clone https://github.com/DaveRutten/Filamentry.git
cd Filamentry
docker build -t filamentry:test .
```

Then run it on the host:

```sh
docker run -d --name filamentry -p 8484:8484 \
  -v /mnt/user/appdata/filamentry/data:/data \
  -v /mnt/user/appdata/filamentry-keys:/keys \
  --user 99:100 --restart unless-stopped filamentry:test
```

Open http://<unraid-ip>:8484. On first start Filamentry creates an encryption key in the keys volume and shows 12 recovery words once. Store them in your password manager.

Open it by IP address. To use a host name (for example behind a reverse proxy), add it with `-e ALLOWED_HOSTS=filamentry.example.com`; other names are refused, which protects the API against DNS rebinding.

If the key file and the recovery words are both lost, the unlock screen offers a reset: stored access codes and the Bambu Lab account are removed, a new key and new words are made, and everything else stays.

The keys volume must be backed up separately from the data volume, together with the recovery words. Anyone with both can read the stored access codes and tokens; without the key or the words, they cannot be read by anyone, including you.

## Development

Needs Node 22 or newer.

```sh
npm install
npm run dev        # server on :8484 (tsx watch) and web on :5173 (proxy to the server)
npm run typecheck
npm test
npm run build
```

Copy `.env.example` to `.env` if you want to change folders or the port. `DATABASE_URL` only accepts `sqlite:` for now.

## Third-party data

The filament catalogue is derived from [SpoolmanDB](https://github.com/Donkie/SpoolmanDB) by Donkie, MIT licensed (Copyright (c) 2024 Donkie). The licence text is kept in `server/catalog/spoolmandb/LICENSE`; the snapshot date and source are in `meta.json` next to it. Rebuild it with `npx tsx scripts/build-catalog.ts` in `server`.

## License

[AGPL-3.0](LICENSE).
