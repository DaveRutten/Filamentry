# Filamentry

Self-hosted filament inventory for 3D printing. Filamentry tracks how much filament is left on every spool, using exact per-print usage read from your printers, and imports the spools you buy.

> Status: early development. Sign-in is built in (see below), but this is still a test build: keep it on your LAN or behind an HTTPS reverse proxy.

## Planned for v1

- Inventory of manufacturers, filaments and spools, with real colour swatches.
- Bambu Lab printers (all models, multiple AMS units) over LAN: usage per print calculated from the G-code, including cancelled prints and AMS spool switches.
- Prusa printers via PrusaLink (experimental).
- Import purchases from order e-mails (IMAP), pasted invoice lines, CSV or an existing Spoolman instance.
- QR labels per spool, MQTT output and ntfy notifications.
- One Docker image, data in a single volume, built-in backups.

## What the test build does

- **Overview**: the start page with your printer and AMS, key figures, spools running low, recent prints with their cost, and costs. Pick, size and arrange the tiles yourself.
- **Search and notifications**: search spools, prints, imports and settings from the top bar (Ctrl K); the bell collects finished and failed prints, spools running low, unknown spools in the AMS, imports waiting and printers going offline.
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
- **Settings** live under your profile: appearance (theme, paper grain, gradient, start page, currency), notifications per kind, the Bambu account, labels and about.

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

## Sign-in

Filamentry has one admin user. It is created in the first-start wizard, right after the recovery words: user name, name and a password of at least 10 characters. Installs from before sign-in existed show the same step once on the next visit.

**Who can create the first account.** Until it exists nobody is signed in, so whoever reaches the page first can claim the installation. Filamentry therefore only offers this step to clients on a private network (10.x, 172.16-31.x, 192.168.x, loopback, link-local, fc00::/7), and logs a warning at start while there is no user. On a shared or guest network, create the account right after the first start, before you publish the port anywhere.

**Forgot your password?** On the sign-in page, choose *Forgot your password?* and type the 12 recovery words. You set a new password and see your user name again; every session is signed out. Attempts are rate limited.

**Password sign-in** is set in Profile, Sign-in: *Always*, *Only on my own network* or *Off*. Passwords are hashed with scrypt. Sign-in attempts are limited per address and per user name with growing waits. Sessions are cookies (HttpOnly, SameSite=Lax, Secure when the request came in over https) and last 30 days after your last visit. Profile, Sessions lists them and ends any of them.

**Identity provider (OpenID Connect).** Pocket ID, Authentik, Authelia or Keycloak work. When one is set up, its button is the first choice on the sign-in page and the password sits behind "Sign in with a password".

Pocket ID, step by step:

1. In Pocket ID, add an OIDC client. As callback URL use the redirect URI shown in Filamentry (Profile, Sign-in, Identity provider), for example `https://filamentry.example.com/api/auth/oidc/callback`.
2. Copy the client ID and secret.
3. In Filamentry, fill in the issuer URL (your Pocket ID address), client ID and secret, then Save and *Test connection*.
4. Click *Link Pocket ID* and sign in. Only the identity you link can sign in.
5. Now *Off* becomes available for password sign-in, if you want it. The client secret is stored encrypted and never shown again.

If the redirect URI shows the wrong address or `http://` behind your proxy, set `TRUSTED_PROXIES` (below) or `PUBLIC_URL`.

**Locked out?** Start the server with `FILAMENTRY_PASSWORD_LOGIN=true`: password sign-in is then on whatever the setting says. Remove it again afterwards.

### Settings

| Variable | Meaning |
| --- | --- |
| `TRUSTED_PROXIES` | Comma list of IPs or CIDR ranges of your reverse proxies, e.g. `172.18.0.0/16,10.0.0.2`. Only requests from these may report the real client in `X-Forwarded-For` and the protocol in `X-Forwarded-Proto`. |
| `FILAMENTRY_PASSWORD_LOGIN` | `true` forces password sign-in on (emergency access). |
| `PUBLIC_URL` | Optional public address, used for the OpenID redirect URI. |
| `ALLOWED_HOSTS` | Host names the interface may be reached on (see above). |

### Behind a reverse proxy

- Pass the `Host` header on, add the name to `ALLOWED_HOSTS`, and send `X-Forwarded-For` and `X-Forwarded-Proto`.
- Put the proxy's address in `TRUSTED_PROXIES`. Without it, "Only on my own network" cannot tell your visitors from the proxy: a request that carries forwarding headers from an unlisted address is treated as *not* local, so you are locked out of password sign-in rather than letting the internet in.
- Terminate HTTPS at the proxy. The cookie is marked Secure when the proxy reports https.
- Server-sent events (`/api/events`) need response buffering off (`proxy_buffering off` in nginx).
- A sign-in banner about missing HTTPS shows while password sign-in is *Always* and the connection is plain http.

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
