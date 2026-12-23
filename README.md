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

## Run on Unraid (test build)

```sh
docker run -d --name filamentry -p 8484:8484 \
  -v /mnt/user/appdata/filamentry/data:/data \
  -v /mnt/user/appdata/filamentry-keys:/keys \
  --user 99:100 filamentry:test
```

Open http://<unraid-ip>:8484. On first start Filamentry creates an encryption key in the keys volume and shows 12 recovery words once. Store them in your password manager.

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

## License

[AGPL-3.0](LICENSE). The bundled filament catalogue comes from [SpoolmanDB](https://github.com/Donkie/SpoolmanDB) (MIT).
