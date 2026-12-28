# Running the site on Hostinger (Business / Unlimited web hosting)

The site is one Node.js server with no packages to install, so Hostinger's "Node.js web app" runs it as it is.

## 1. Create the Node.js app
hPanel > Websites > Add website > Node.js web app > Import from GitHub > `ABHIRAM5744/abhi-developers`, branch `main`.

| Setting | Value |
|---|---|
| Node.js version | 22 (or newest offered, 18 or later) |
| Build command | *(leave empty)* |
| Start command / entry file | `npm start` / `server.js` |

## 2. Environment variables (hPanel > the app > Environment variables)
Type the secret values yourself. They never go in GitHub.

| Name | Value |
|---|---|
| `DATA_DIR` | a folder **outside** the app folder, e.g. `/home/<your-user>/abhi-data` (redeploys replace the app folder; the data must live elsewhere) |
| `DATA_KEY` | 64-character random key (copy it from your laptop's `.env` so the copied database can be opened) |
| `ADMIN_PASSWORD` | your admin password |
| `COOKIE_SECURE` | `true` |
| `SITE_URL` | `https://your-domain` |
| `CRON_KEY` | a long random secret (at least 24 characters) |
| `MFA_FOR_STAFF` | `true` |
| `ASSISTANT_PROVIDER` / `AI_API_KEY` | `gemini` / your Google AI Studio key |
| `SMTP_HOST` `SMTP_PORT` `SMTP_USER` `SMTP_PASS` | `smtp.gmail.com`, `465`, your Gmail, its app password |

## 3. Cron job (hPanel > Advanced > Cron jobs), every minute
```
curl -fsS -X POST -H "x-cron-key: YOUR_CRON_KEY" https://your-domain/api/cron/tick > /dev/null
```
This runs the reminders (every minute) and the daily AI model training even when Hostinger restarts or pauses the app.

## 4. Data
Copy `data/db.json` and `data/files/` from the laptop into `DATA_DIR` (File Manager upload). Projects, team and jobs also load from `seed/public-content.json`.

## 5. Publishing changes
Push to GitHub (`update.bat`), then press **Redeploy** in hPanel (or turn on auto-deploy).
