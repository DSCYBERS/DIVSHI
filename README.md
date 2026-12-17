<div align="center">

# DIVSHI

**Part of DSCYBER · Developed by KASHYAP DIVYANSH**

*Local-first Autonomous GenAI Job Search, ATS Discovery, Tailored CV & Assisted Application Copilot.*

</div>

---

**DIVSHI** is a local-first AI career automation platform and part of the **DSCYBER** ecosystem, developed by **KASHYAP DIVYANSH**. Your CV, targeting profile, evaluation reports, and application tracker stay on your own machine while you run job discovery, A–H role scoring, ATS-tailored PDF generation, and assisted form prefill from either a modern Next.js web dashboard (`web/`) or local CLI workflows.

## Organization & Credits

- **Platform:** **DIVSHI**
- **Ecosystem:** **DSCYBER**
- **Developed by:** **KASHYAP DIVYANSH**
- **Built on open-source core foundations:** Local-first pipeline scripts, ATS scanners, and markdown/YAML data contracts (`cv.md`, `config/profile.yml`, `portals.yml`, `data/pipeline.md`, `data/applications.md`) — MIT License.

---

## Core Capabilities

### 1. GenAI Autopilot Copilot (`/autopilot`)
- **Queue Ranking:** Ranks pending URLs in `data/pipeline.md` against your CV and target criteria in `config/profile.yml` & `modes/_profile.md`.
- **A–H Evaluation:** Scores each posting (`0.0–5.0`) across fit, gaps, strategy, compensation intelligence, interview STAR stories, and posting legitimacy (Block G), saving structured Markdown reports in `reports/`.
- **Auto Application Kit (`>= 4.0/5`):** Automatically builds a tailored CV PDF (`output/`), cover letter, screening question drafts, hiring manager cold email draft, LinkedIn outreach notes, and post-application follow-up draft.
- **Human-in-the-Loop Control:** Pauses every ready kit in the Review Drawer (`mailto:` draft links + copy actions + one-click Playwright Apply launch) so you always review and click Submit yourself.

### 2. Multi-Engine AI & Free/Cloud LLM API Setup (`/config`)
Connect either local AI CLIs or direct HTTP LLM endpoints across the entire platform (`evaluate`, `pdf`, `cover`, `autopilot`, `apply` prefill/drive, `/workspace`, and the Ask assistant):
- **Local AI CLIs:** Claude Code (`claude -p`), GitHub Copilot CLI (`copilot -p`), Codex, Gemini CLI, OpenCode, Kimi Code CLI, Qwen CLI, Grok Build CLI, and more.
- **Free / Open / Local APIs:** OpenRouter (`openrouter/free` & free/paid models), Google Gemini API, Groq (`llama-3.3-70b-versatile`), local Ollama (`http://127.0.0.1:11434/v1`), or any Custom OpenAI-compatible URL (e.g., FreeLLMAPI, LM Studio, vLLM).
- **Premium Direct APIs:** Anthropic (`claude-*`), OpenAI (`gpt-4.1`, `gpt-4o`, `o3`, `o4-mini`, `gpt-5`), DeepSeek, Mistral AI, and Together AI.
- **Test & Security:** Built-in `Test Connection` button and server-side API key storage (`config/ai-provider.json`) separate from browser state.

### 3. Free ATS Network Discovery & 24/7 Scheduled Scans (`/explore`, `/scheduled-scans`, `/portals`)
- **Zero-Token Reverse ATS Discovery:** Sweeps Greenhouse, Lever, Ashby, Workday, SmartRecruiters, and custom company boards configured in `portals.yml` with strict location, experience, country-eligibility, and negative title filters.
- **Recurring Background Scheduler:** Run automated portal and full ATS sweeps (`web/scripts/scheduled-jobs-runner.mjs`) on a schedule (`data/scheduled-jobs.json`), wired to Windows Task Scheduler / launchd / cron.
- **Portal Health Checks:** Validate company career endpoints via `node verify-portals.mjs`.

### 4. Assisted Playwright Form Prefill (`/apply`)
- Opens live application forms (Ashby, Lever, Greenhouse, SmartRecruiters, and custom boards) in a Playwright browser controlled on your machine (`web/src/lib/apply/`).
- Extracts real form fields, drafts CV-grounded answers, attaches the tailored CV PDF, fills fields locally, and hands control back to you for final review.

### 5. What DIVSHI Will Never Do
- **Never** auto-submits an application form or clicks final Submit/Apply.
- **Never** auto-sends emails or recruiter messages without your confirmation.
- **Never** invents unverified metrics, job history, or project authorship outside `cv.md` and `config/profile.yml`.
- **Never** bypasses CAPTCHAs or third-party authentication/assessment gates.

---

## Quick Start

### Prerequisites
- **Node.js:** `^22.13.0 || >=23.4.0` (Node `22.18+` recommended for `--experimental-strip-types`)
- **Playwright Chromium** (for PDF rendering and assisted Apply prefill): `npx playwright install chromium`

### Start the DIVSHI Web Platform

```bash
cd web
npm ci
npm run build
npm start
```

Open **`http://127.0.0.1:3000`** in your browser.

1. Go to **`/config`** to select an installed CLI (e.g., `claude` signed in via `claude login`) **or** connect an API key (e.g., OpenRouter, Gemini, Groq, Anthropic, OpenAI, or Ollama).
2. Review **`/cv`** and **`portals.yml`** for your target roles, location policy, and exclusions.
3. Run scans from **`/explore`** or **`/scheduled-scans`**, then launch batches in **`/autopilot`**.

---

## Common Commands

From the repository root:

```bash
node doctor.mjs --json          # Check workspace setup, CV, profile, and portals
node validate-portals.mjs       # Validate portals.yml syntax and filter rules
node verify-pipeline.mjs        # Check tracker, reports, and pipeline integrity
node scan.mjs                   # Run tracked-portal discovery scan
node scan-ats-full.mjs          # Run full reverse-ATS network scan
```

From `web/`:

```bash
npm run typecheck               # TypeScript check across Next.js app & API routes
npm test                        # Run unit & API contract tests
npm run build                   # Build production bundle
npm start                       # Start local server on 127.0.0.1:3000
```

---

## Project Architecture

```text
├── README.md                  # DIVSHI / DSCYBER platform overview
├── package.json               # Core CLI scripts, validators, PDF & ATS scanners
├── cv.md                      # Canonical candidate CV (ground truth for facts)
├── portals.yml                # Tracked companies, title filters, and location rules
├── config/
│   ├── profile.yml            # Target roles, comp targets, remote/relocation policy
│   └── ai-provider.json       # Local API provider configuration (keys stay local)
├── data/
│   ├── pipeline.md            # Pending job inbox queue
│   ├── applications.md        # Canonical tracked applications table
│   └── scheduled-jobs.json    # Recurring 24/7 scan definitions and run history
├── reports/                   # Generated A–H Markdown role evaluations
├── output/                    # Tailored CV PDFs and cover letters
├── modes/                     # Evaluation, PDF, cover letter, and discovery rules
└── web/                       # DIVSHI Next.js web application
    ├── src/app/autopilot/     # GenAI Autopilot Copilot
    ├── src/app/config/        # CLI & Multi-Provider AI API configuration
    ├── src/app/explore/       # Zero-token ATS & AI job discovery
    ├── src/app/scheduled-scans/ # Recurring scan scheduler & logs
    ├── src/app/apply/         # Playwright form reader & CV prefill
    └── tests/                 # Automated test suite
```

---

<div align="center">

**DIVSHI** · Part of **DSCYBER** · Developed by **KASHYAP DIVYANSH**

</div>
