link:https://veera-siva-abhiram.onrender.com/
# Abhi Developers — 3D studio website, portals, voice assistant

A multi-page freelance studio website with an animated 3D hero, a visitor gate, projects managed from an admin portal, an employee portal with a contribution map, a freelancer-style client portal with chat, careers, nine languages, a **voice assistant** (left side) and a **query box** (right side).

No build step and no npm packages are needed to run the website — only Node.js 18+.

---

## Quick start (Windows)

Double-click `start.bat`. It checks for Node.js, creates `.env` from `.env.example` on first run, starts the server and opens the site in your browser. Close the window to stop it.

## 1. Run it

```bash
cd abhi-developers
copy .env.example .env        # Windows   (cp on macOS/Linux) — then edit it
node server.js                # → http://localhost:8080
```

First start creates the admin account from `.env`:

| | |
|---|---|
| Admin sign-in | `ADMIN_EMAIL` / `ADMIN_PASSWORD` (default `admin@abhidevelopers.local` / `ChangeMe!2026`) |

**Change the admin password** right away (Admin portal → Account). Data is stored in `data/db.json` (back it up; it's git-ignored).

### Pages
| URL | What |
|---|---|
| `/` | Home: 3D hero (noise-displaced GLSL core, wireframe shell, orbit rings with data packets, particle network, orbiting service objects, bloom, GSAP scroll camera — click the core), services, recent work, process, call-to-action |
| `/services.html` `/projects.html` `/project.html?id=…` `/about.html` `/careers.html` `/contact.html` | Public site. Every visitor fills in name / email / phone / purpose before entering. |
| `/login.html` | One sign-in for admin, employees and clients. Clients can self-register. |
| `/portal/admin.html` | Admin portal |
| `/portal/employee.html` | Employee portal |
| `/portal/client.html` | Client portal |

---

## 2. Portals

**Admin** — everything:
- **Overview**: visitors, page views, clicks, inquiries, active client projects; 30-day traffic chart; project click/view bars; "why visitors came" and "inquiries by service" breakdowns; **live activity feed** (real time).
- **Website projects**: add/edit/delete projects in **Personal** or **Client** sections. Upload a **demo video**, cover, screenshots; add the **live URL** and **GitHub URL** (shown as links). Publish/feature toggles. Changes appear on the public site immediately.
- **Client projects**: every client request; assign employees, send a quote, set status/progress, add milestones, see the timeline.
- **Inquiries & calls**: contact-form messages and call-back requests; assign to an employee, set status, add notes.
- **Visitors**: everyone who passed the entry form, with pages/clicks, first/last seen, IP and time zone. CSV export.
- **Employees**: employees can only sign in after the admin creates them, with exactly the permissions you tick (edit website projects, chat with clients, work on client projects, handle inquiries, post jobs, see visitors, see logs). Per-employee stats + contribution map.
- **Chat**: every conversation.
- **Careers**: post/close jobs, review applications.
- **Logs**: every event (sign-ins, tracking, uploads, edits, chat…) with search, filter and CSV export.

**Employee** — contribution map (GitHub-style, last 12 months), stats and weekly chart, task board (to do / doing / done, hours), assigned client projects, and — only if the admin allowed it — chat, inquiries and website-project editing.

**Client** (freelancer-style) — start a project request (service, budget, deadline, brief), receive and accept the quote, follow progress / milestones / timeline, chat with the assigned team (with file attachments), book a call.

---

## 3. Your example project

`VIRUS — Voice Security Ops Centre` is pre-loaded with your launch video (compressed to 720p), screenshots, `https://github.com/ABHIRAM5744/Virus` and `https://virus-voice-soc.onrender.com/`. Add more from **Admin → Website projects → New project**.

---

## 4. Languages

English (default), العربية (right-to-left layout), 中文, Español, తెలుగు, हिन्दी, Deutsch, Français, 日本語 — switchable from the header and the entry form, remembered per visitor. All interface text lives in `public/js/i18n.js`. Project titles and descriptions you type in the admin are shown as written.

The voice assistant and query box answer in the selected language too (interface text keys `as.*` in `i18n.js`).

---

## 5. Voice assistant and query box

Every public page has a **voice assistant** docked on the left and a **query box** on the right (bottom corners on phones). They share one conversation.

- **Voice**: tap the mic, speak in the site's language (speech recognition runs in the browser — Chrome and Edge support all 9 languages best). The answer is shown and spoken back; the orb reacts to the audio. Spoken answers can be turned off with the 🔊 switch.
- **Query box**: type a question or tap Services / Prices / Projects / Contact. Links in answers are clickable.
- **Leads**: if a visitor types an email or phone number, it becomes an inquiry ("🤖 Assistant lead") in Admin → Inquiries with the conversation attached.
- **Logs**: every question is logged (Admin → Logs → "Assistant questions", and a count on the Overview).

**Brain.** It is connected to your **AssemblyAI LLM Gateway** key (set in `.env`):

```ini
ASSISTANT_PROVIDER=assemblyai          # or anthropic | openai
ASSISTANT_API_KEY=<your AssemblyAI key>
ASSISTANT_MODEL=qwen3.5-4b-32k-fast    # the only gateway model your current AssemblyAI plan allows
```
To use a stronger model (e.g. `claude-haiku-5-5`, `gpt-5-mini`, `gemini-3.5-flash-lite`), enable it on your AssemblyAI account and change `ASSISTANT_MODEL`. Without any key it answers from a built-in knowledge base in all 9 languages.
The model only gets your site's facts, answers in the visitor's language, and falls back to the built-in answers if the provider fails. Edit the facts in `server.js` (`knowledge()` and `BUILTIN`).

**Speaking voice.** AssemblyAI has no text-to-speech, so `VOICE_PROVIDER=browser` uses the browser's built-in voices (free, all 9 languages in Chrome/Edge). For a premium voice, add a TTS service; the key stays on the server:

```ini
VOICE_PROVIDER=elevenlabs    # browser | voicerss | elevenlabs | openai | custom
VOICE_API_KEY=...
VOICE_ID=
VOICE_ENDPOINT=              # custom only: POST {text, voiceId, lang} → audio bytes
```

## 6. GitHub and Render (live site)

**First time:** double-click `publish.bat`. It creates the public GitHub repository `ABHIRAM5744/abhi-developers` and uploads the code. `.env` (passwords, keys) and `data/` (the encrypted database) are never uploaded; the script stops if they ever get staged.

**Every change after that:** double-click `update.bat` (or run `update.bat "what changed"`). It commits, pushes, and Render redeploys the live site in 1–3 minutes.

**Render setup (once):** render.com → New + → Blueprint → pick the `abhi-developers` repo. `render.yaml` sets everything; Render asks for `ADMIN_PASSWORD` (your first admin password) and optionally `SITE_URL`. `DATA_KEY` is generated by Render.

**Free plan = testing only.** Free web services sleep after 15 minutes idle (first visit then takes ~1 minute) and their disk is wiped on every deploy or restart, so accounts, leads and chats reset. For real use: switch the plan to Starter, uncomment the `disk:` block in `render.yaml`, add `DATA_DIR=/var/data`, then add your own domain under Settings → Custom domains and set `SITE_URL` to it.

Other hosts work the same way: start command `node server.js`, env variables in the dashboard, `COOKIE_SECURE=true` behind HTTPS, health check `/healthz`.

## 6b. Leads, sectors and team insights

- **Sectors:** services are grouped into five sectors (web, mobile, AI & chatbots, automation, cybersecurity), defined in `lib/leads.js`. They drive the Services page, the `/start` quote page, the client portal and lead routing.
- **Lead capture:** the contact form, the `/start` page, the assistant chat and voice agent (it asks sector → need → budget → timeline → name → contact), the client portal, the embeddable widget (`<script src="https://your-site/embed.js" async></script>`) and `POST /api/lead` (for Google Forms, Zapier, n8n; send `X-Lead-Key: LEAD_API_KEY` to skip rate limits). Every lead is scored 0–100 (Hot / Warm / Cold) with the reasons, an estimated value from `pricing.json`, and a next step. Repeat contacts merge into one lead. Admin → Leads & inquiries → Capture links gives the share link, QR code and widget code.
- **Team insights (ML):** `lib/ml.js` learns from activity inside the portals only (tasks, hours, chat replies, studio agent, sign-ins): k-means work styles, personal baselines that flag unusual weeks, and a trend/forecast. It retrains daily and whenever someone presses *Train model now*; each run sends a report to Admin → Team insights. Employees see only their own results under *My insights (ML)*.

Optional: self-hosted 3D libraries `npm i three@0.170.0 gsap@3.12.5 --no-save && npm run vendor`; force 3D quality with `?quality=low|medium|high|ultra`.

## 6c. AI agency system (chat agent, estimates, proposals, CRM, meetings, discovery)

**How the AI works.** Every agent asks, in order: **local Ollama** (on your PC), then an optional **hosted provider**, then **built-in rules**. If Ollama is off, slow or missing (for example on Render), the agents switch to rules automatically and nothing breaks. Every generated piece is labelled: *AI · model name*, *Rules*, or *Edited by you*. **Prices, hours and timelines always come from the pricing rules** (Admin → Pricing rules), never from AI.

**Set up Ollama (Windows, free):**
1. Install from https://ollama.com (it runs in the background).
2. In PowerShell: `ollama pull qwen2.5:7b` (4.4 GB, best for an 8 GB GPU) and optionally `ollama pull llama3.2:3b` (faster, lighter).
3. Start the site with `start.bat`. The console shows `[ai] Ollama connected: …`. Admin → AI model settings shows installed models, which model each agent uses, and a Test button.
"auto" picks the best installed model and reuses the one already loaded, so the GPU never holds two models.

**Privacy and safety:** the server only talks to Ollama at `OLLAMA_URL` (default `http://127.0.0.1:11434`). Browsers never see that address, there is no proxy route, and non-local addresses are refused unless `OLLAMA_ALLOW_REMOTE=true`. API keys are only read from `.env` / Render, never stored in the database. Visitor text is treated as untrusted (agents have no tools or secrets).

**Workflow:** visitor chats → taps *See estimate* (requirements + rule-based price range, editable) → gives contact details with consent → *Request a proposal* → you get a notification → Admin → Proposals: review, edit, approve → *Send* (email if SMTP is set, otherwise mailto/WhatsApp + "mark as sent") → client opens a private link and accepts → follow-ups are scheduled at 3 and 7 days → client books a call on `/book` (only your real free slots) → after the signed agreement and verified advance payment you click *Create project* → tasks, dependencies and milestones appear in Client projects and the client portal.

**Admin pages:** AI agency (overview, live agent monitor, notifications), Conversations, Requirements & estimates, Proposals, Follow-ups, Meetings (availability), Client discovery (OpenStreetMap, free), Leads (CRM, 10 stages), Pricing rules, AI model settings, Integrations.

**What needs nothing / what is optional:**
| Works with no keys | Optional, needs setup |
|---|---|
| Built-in rules, pricing engine, PDFs, CRM, follow-up drafts, meetings + .ics, OpenStreetMap discovery, local Ollama | Hosted AI (`AI_API_KEY`), email sending (`SMTP_*`), n8n/automation webhook (`AUTOMATION_WEBHOOK_URL`), Google Calendar (use the .ics or n8n) |

Nothing is ever sent to a client or prospect automatically: proposals need your approval, outreach drafts need your approval and you send them yourself.

## 6d. Free services, CI/CD, speed tools and the agent CLI

**CI/CD (GitHub Actions, free for public repos).** Double-click `enable-ci.bat` once. After that every push runs `.github/workflows/ci.yml`: syntax check, a scan for committed secrets, and `test/smoke.mjs` (33 checks: pages, lead capture, chat agent without AI, prompt-injection block, estimates, admin login, API tokens, pricing). Render deploys only when it passes (`autoDeployTrigger: checksPass`). Run the same tests on your PC with `node test/smoke.mjs`.

**No more 50-second first load.** `.github/workflows/keep-warm.yml` pings `/healthz` every 10 minutes so Render's free instance stays awake (GitHub may delay scheduled runs a little).

**Free AI on the live site.** Render can't reach Ollama on your PC. To get AI there too, create a free key at openrouter.ai (Free Models Router, rate-limited) or aistudio.google.com (Gemini, small daily quota). Put it in Render → Environment as `AI_API_KEY` (and in `.env` on your PC), then Admin → AI model settings → Hosted provider → pick OpenRouter or Gemini → Save → Test. Leave Model empty to use `openrouter/free` or `gemini-flash-latest`. Prices still come from the pricing rules.

**Fast Anything (profiler).** `npm i -g @el4cteo/fast-anything`, then `fast-anything scan --quick -- node test/bench.mjs`. It found that the estimator re-read `pricing.json` on every call; caching it made lead scoring and estimates **4.58× faster** (verified: identical output, same memory). `fast-anything.toml` holds the workload and uses the smoke test as the safety check.

**Agent CLI (CLI-Anything style).** `cli/abhidev.py` (Python 3.10+, no installs) controls the site from a terminal or an AI agent: `status`, `leads`, `lead`, `estimate`, `proposals`, `proposal show|pdf|approve`, `followups`, `meetings`, `discover`, `prospects`, `ai`, `pricing`, `export-public`, `deploy`. Every command takes `--json`; no command opens an interactive shell. Create a token in Admin → Integrations → Agent CLI tokens, then `python cli/abhidev.py config --url http://localhost:8080 --token adk_...`. Agents read `skills/abhidev/SKILL.md`. Changing commands need `--yes`.

**Free domain and email (from the free-for-dev list).**
1. Domain: a free subdomain from DigitalPlat (domain.digitalplat.org), DNSHE or isroot.in. Add it in Render → Settings → Custom Domains, create the CNAME it shows, set `SITE_URL` to the new address. (A real `.in`/`.com` costs about ₹500–900 a year and looks more professional to clients.)
2. Email on that domain: forwarding with ImprovMX or forwardemail.net to your Gmail (free).
3. Sending proposals and reminders from the site: Resend (3,000 emails a month free). Set `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`, `SMTP_USER=resend`, `SMTP_PASS=<Resend API key>`, `SMTP_FROM=you@yourdomain`. Or use Gmail with an app password.

**Rust.** Not used: rewriting the server would take a long time and risk breaking working features, and the code is not what made the site slow (Render's cold start and the pricing-file read were). Fast Anything can test Rust ports of a hot function later if one appears.

## 7. Project structure

```
server.js                 zero-dependency API + static server + SSE + JSON DB + assistant + TTS proxy
public/
  index.html … contact.html, login.html, portal/{admin,employee,client}.html
  css/site.css, css/portal.css, css/assistant.css
  js/site.js  site-config.js (email, phone, team, services)  i18n.js  hero3d.js  assistant.js
  js/portal/{common,admin,employee,client}.js
  uploads/
```

Contact on the site: abhiportfolio7846@gmail.com · +91 93927 47366 (edit `public/js/site-config.js`).

## Security and data

- **Encrypted data:** everything in `data/db.json` (accounts, client chats, projects, visitors, logs) is stored encrypted with AES-256-GCM. The key is `DATA_KEY` in `.env`, created on first run. **Keep a copy of that line somewhere safe** — without it the data cannot be opened.
- **Backups:** one encrypted copy per day in `data/backups/` (last 14 days).
- **Readable export:** `node server.js --export` writes `data/export-<date>.json` (not encrypted, keep it private).
- Passwords are hashed (scrypt), session tokens are stored hashed, cookies are HttpOnly + SameSite, logins are rate limited per network and per account, and every page is sent with strict security headers (CSP, nosniff, frame and referrer rules).
- **No duplicates:** one account per email and per phone number, one visitor record per email, one application per person per job, repeated contact messages and repeated project requests are recognised.
- **Formats:** names, emails, phone numbers (stored as `+91 93927 47366` / `+971 52 881 3637`), links, dates and page counts are checked on the page and again on the server.
- **Roles:** employees use the studio agent and reply to clients; the admin watches agent activity and client chats (set `ADMIN_CAN_CHAT=true` to let the admin reply too); clients only see their own projects and chats.

### Sign-in security

- **Two-step sign-in (required for admin and employees):** after the password, staff enter a 6-digit code from **Microsoft Authenticator** (or any authenticator app). On the first sign-in the page shows a QR code to scan, then 10 one-time recovery codes. Clients can turn it on under **Account**.
- **Starter password:** the first admin sign-in, and any account the admin creates or resets, must choose a new password before anything else opens.
- **Sign in with Microsoft (optional):** fill `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_TENANT_ID` and `SITE_URL` in `.env` (see `.env.example`). Staff whose Microsoft email matches their account can then use the button on the sign-in page; clients keep using email and password.
- **Lost phone:** use a recovery code, or the admin opens the person under **People → Edit → Reset two-step sign-in**. If the admin loses their own phone and codes: `node server.js --reset-2fa admin@abhidevelopers.local` on the server.
- **Sessions** are tied to the browser that signed in, expire after 12 hours of inactivity for staff (7 days for clients), and **Account → Signed-in devices** can sign out every other device. Changing a password or disabling an account signs it out everywhere.
- **Encryption:** the database (AES-256-GCM), authenticator secrets (a separate key derived with HKDF) and project chat attachments (stored encrypted in `data/files/`, readable only by the people in that chat and the admin). `node server.js --rotate-key` re-encrypts everything under a new `DATA_KEY` (stop the server first, then back up the new key).
- **Uploads** are checked by their real file content, not just the name, and served so they cannot run scripts.

### Code protection and speed

- **Server code stays private.** Only the `public` folder is ever sent to browsers; `server.js`, `lib/`, `.env` and `data/` can't be downloaded (the server refuses them).
- **Data is encrypted**, so the database, authenticator secrets and chat files are unreadable without `DATA_KEY`.
- **Website scripts are minified when sent.** Browsers receive compact scripts with comments removed and inner names shortened (done by `lib/minify.js`, which is Terser). The readable source stays in `public/js` for you to edit. A browser has to be able to run the scripts it receives, so they can be made hard to read but never truly encrypted. Never put secrets in `public/`.
- **Fast loading:**
  - The 3D scenes start on the first touch, scroll or mouse move. Until then a still picture of the hero scene shows.
  - Sections below the first screen are laid out only when they come near.
  - The loading screen only appears when loading is actually slow.
