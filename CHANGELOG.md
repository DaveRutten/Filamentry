# Changelog

All notable changes to Filamentry are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
