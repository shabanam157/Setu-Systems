# SETU SYSTEMS website
Plain HTML/CSS/JS front end + a zero-dependency Node.js (18+) server for the contact form.

## Run locally (Windows 11)
1. Install Node.js LTS (nodejs.org) and Python 3 (python.org).
2. In PowerShell inside this folder: `python build.py` (regenerates pages) then `node server.js`
3. Open http://localhost:3000

Edit text/placeholders at the top of `build.py` (email, location, domain), then re-run `python build.py`.

## Contact form
Every valid enquiry is saved in a database (`data/setu.db`, needs Node 22.5+; older Node uses `data/enquiries.jsonl`). View them at /admin after setting `ADMIN_PASSWORD` (username `admin`). To also get emails, create a Resend account (resend.com), verify your domain and set:
`RESEND_API_KEY`, `MAIL_TO` (your inbox), `MAIL_FROM` (e.g. "SETU SYSTEMS <hello@yourdomain.com>").
PowerShell: `$env:RESEND_API_KEY="..."; $env:MAIL_TO="..."; $env:MAIL_FROM="..."; node server.js`
Never commit these values. Protections: server validation, honeypot, per-IP rate limit.

## Deploy
Needs a Node host (Render, Railway, Fly.io or a VPS): start command `node server.js`, set the env vars above, then point your domain. Note: free hosts may wipe `data/`, so configure email too.

## Still needed from you
Official email, business location, domain name, email-service credentials, legal entity details, final Privacy/Terms review, logo approval, and confirmation of the phone number (see below).

## Cookies
One essential session cookie (`sid`, httpOnly) is set only after login/sign-up to keep the customer signed in. No tracking cookies. Accounts need Node 22.5+; passwords are stored hashed (scrypt). Signed-up customers appear in /admin.

## Alerts, password reset, admin
- Telegram alert for each new enquiry: create a bot with @BotFather, then set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
- Password reset emails need `RESEND_API_KEY`, `MAIL_FROM` and `BASE_URL` (your site address, e.g. https://yourdomain.com). Without them the reset link is printed in the server log (fine for local testing only).
- /admin: search, change status (New/Contacted/Closed), export CSV, see accounts.
- Customers see their own enquiries at /account.html.
