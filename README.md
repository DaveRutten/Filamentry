# Filamentry

Self-hosted filament inventory for 3D printing. Filamentry tracks how much filament is left on every spool, using exact per-print usage read from your printers, and imports the spools you buy.

> Status: early development. Nothing to install yet.

## Planned for v1

- Inventory of manufacturers, filaments and spools, with real colour swatches.
- Bambu Lab printers (all models, multiple AMS units) over LAN: usage per print calculated from the G-code, including cancelled prints and AMS spool switches.
- Prusa printers via PrusaLink (experimental).
- Import purchases from order e-mails (IMAP), pasted invoice lines, CSV or an existing Spoolman instance.
- QR labels per spool, MQTT output and ntfy notifications.
- One Docker image, data in a single volume, built-in backups.

## License

[AGPL-3.0](LICENSE). The bundled filament catalogue comes from [SpoolmanDB](https://github.com/Donkie/SpoolmanDB) (MIT).
