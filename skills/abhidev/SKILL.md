---
name: abhidev
description: Operate the Abhi Developers website (leads, proposals, estimates, follow-ups, meetings, client discovery, AI status, pricing, deploy) through its agent-native CLI. Use when asked to check leads, prepare or approve proposals, price a project, research prospects or publish site updates.
---

# abhidev CLI

Command-line control of the Abhi Developers website, built to the CLI-Anything conventions: every command
supports `--json`, running with no command opens an interactive shell, and nothing here sends messages to clients.

## Setup (once)
1. Admin portal → Integrations → **Agent CLI tokens** → Create token (shown once).
2. `python cli/abhidev.py config --url http://localhost:8080 --token adk_...`
   (or set `ABHIDEV_URL` and `ABHIDEV_TOKEN`). Check with `python cli/abhidev.py whoami`.

## Commands (add `--json` for structured output)
| Command | Does |
|---|---|
| `status` | KPIs, AI mode (ollama / hosted / rules), recent agent runs |
| `leads [--grade Hot] [--status new]` / `lead L-XXXX` | Leads sorted by score with next step |
| `estimate "project description"` | Price with the pricing rules (deterministic; AI never sets prices) |
| `proposals` / `proposal show|pdf|regenerate P-XXXX` | Review proposals, save the PDF |
| `proposal approve P-XXXX --yes` | Approve (makes it visible to the client): only when the human asked |
| `followups [--due]` / `meetings` | What needs attention |
| `discover --category clinics --city Guntur` then `prospects` | OpenStreetMap research (free, slow at busy hours) |
| `ai [--test chat]` | AI provider status and a live test |
| `pricing [--rate 900 --yes]` | Show or change the hourly rate |
| `export-public` / `deploy -m "msg" --yes` | Publish site content: GitHub Actions tests it, Render deploys if tests pass |

## Rules for agents
- Read-only commands are safe to run any time. `proposal approve`, `pricing --rate` and `deploy` change real things:
  run them only when the human asked, and pass `--yes` explicitly.
- Never put the token in files, commits or chat output.
- Prices come only from `estimate` / the pricing rules; do not invent numbers.
- Exit code 1 with `{"error": ...}` (with `--json`) on failure; 401 means the token is missing, expired or revoked.
