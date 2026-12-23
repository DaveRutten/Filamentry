# Changelog

All notable changes to Filamentry are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

- Connection test build: connect a Bambu Lab printer over LAN (MQTT) and see exactly what it sends, including AMS slots, colours, RFID and firmware, plus a raw message viewer.
- FTPS test for the printer's file area (names, sizes and dates only).
- Bambu Lab cloud account login (password, e-mail code or authenticator code) to inspect devices and print history with filament use per slot. The password is never stored.
- Access codes and tokens are encrypted (AES-256-GCM) with a key created on first start, kept in its own keys folder. Twelve recovery words restore it.
- Web interface in English and Dutch, with light, dark and system themes.
- Docker image for Unraid and other hosts, with a health check. SQLite for now; Postgres and MySQL are planned.
- Project started: README, licence (AGPL-3.0).
