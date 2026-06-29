# pr-validator — Implementation & Deployment Notes

End-to-end record of what was built, deployed, and verified for the
**pr-validator** GitHub App (a required status check that gates PR merges on
Jira, CircleCI, and custom business rules).

> Secrets (private key, webhook secret) live only in the gitignored `.env` and
> are **not** reproduced here. IDs below are for a throwaway test setup.

---

## 1. What was built

A Node.js (ESM) GitHub App with three independent PR validators, each posting
its own GitHub **Check Run** via the Checks API.

```
src/
  index.js              Express webhook server + orchestration
  github.js             createCheckRun / completeCheckRun helpers
  validators/
    jira.js             extractTicketKey / getTicket / transitionTicket (mock + commented real)
    circleci.js         checkBuildStatus (mock + commented real)
    rules.js            checkCustomRules (pure logic)
package.json            ESM, deps: express, @octokit/app, dotenv
.env.example  .gitignore  README.md
```

**Key mechanics**
- `express.raw({ type: '*/*' })` on `/webhooks` (raw body required for HMAC).
- Signature verified with `app.webhooks.verify()` → **200 ack first**, then
  `app.webhooks.receive()` runs handlers async (GitHub's ~10s delivery limit).
- Three validators run in parallel via `Promise.all`; each wrapped in
  try/catch → unexpected errors become a `neutral` check run, so one failure
  never blocks the others.
- On `pull_request.closed` with `merged === true`, the linked Jira ticket is
  transitioned to **Done**.

**Mock behaviour (works with zero external services)**
| Validator | Mock logic |
|-----------|-----------|
| Jira | In-memory DB: `PROJ-101` In Progress, `PROJ-202` Done, `PROJ-303` To Do, `PROJ-999` not found. `transitionTicket` mutates the in-memory status. |
| CircleCI | Outcome from the commit SHA's **last numeric digit**: `0–6` pass, `7–8` build failed, `9` not found. |
| Rules | Pure logic: not draft, title ≥10 chars, body non-empty, title not starting with `WIP`. |

Real Jira REST v3 / CircleCI v2 implementations are present but commented out
directly beneath each mock.

---

## 2. Infrastructure provisioned

| Thing | Value |
|-------|-------|
| Test repo | `github.com/sreedhargs89/pr-validator-test` (public, `main` default) |
| Public tunnel | `cloudflared` quick tunnel → `https://<random>.trycloudflare.com` → `localhost:3000` (ephemeral) |
| GitHub App | id `4171823`, name `merge-guard-atko` (originally `pr-validator-q83rax`) |
| App permissions | Checks: read+write, Pull requests: read, Contents: read |
| App events | `pull_request`, `check_suite` |
| Installation | id `143249301`, account `sreedhargs89` |
| Branch protection on `main` | Requires all 3 checks; `strict=true`, `enforce_admins=true` |

### How the GitHub App was created (manifest flow)
Because there is no API to *create* a GitHub App, the **App Manifest flow** was
automated with a temporary local server (`.run/setup-app.mjs`):
1. `GET /setup` serves an auto-submitting form POSTing a manifest to
   `github.com/settings/apps/new`.
2. The user clicks **"Create GitHub App"** (browser, one click).
3. GitHub redirects to `localhost:4000/callback?code=…`; the server exchanges
   the code at `POST /app-manifests/{code}/conversions`, which returns
   `id`, `pem`, `webhook_secret`, `slug` — written straight into `.env`.

Installing the app on the account and renaming it were the only manual
browser steps (no API for either).

---

## 3. Verification — the gate proven both ways

All PRs were opened against `pr-validator-test`.

| PR | Ticket | Jira | Rules | CircleCI | Merge state | Outcome |
|----|--------|------|-------|----------|-------------|---------|
| #1 | PROJ-101 | ✅ | ✅ | ❌ (SHA) | (pre-protection) | merged → PROJ-101 → **Done** |
| #2 | PROJ-303 | ✅ | ✅ | ✅ | `CLEAN` | merged → PROJ-303 → **Done** |
| #3 | PROJ-101 | ❌ (already Done) | ✅ | ❌ (SHA) | `BLOCKED` | **merge rejected** by branch policy |
| #4 | PROJ-101 | ✅ | ✅ | ✅ | `CLEAN` | all green, mergeable (positive case) |

**Observations**
- PR #3 proved the negative path: `gh pr merge` returned
  *"not mergeable: the base branch policy prohibits the merge."*
- PR #3's Jira check failed because PR #1's merge had transitioned `PROJ-101`
  to **Done** in the running process's in-memory mock DB — i.e. the
  "ticket already closed" rule fired correctly.
- To run a fresh positive case (PR #4), the server was **restarted** to reset
  the in-memory mock DB to seed state (`PROJ-101` → In Progress).
- A green ✓ on a single check (e.g. `Rules`) does **not** unblock merge — the
  gate requires *all three* required checks green.

---

## 4. Running / operating

```bash
npm install
node src/index.js                                   # listens on :3000
cloudflared tunnel --url http://localhost:3000      # public HTTPS → :3000
# set the App's webhook URL to https://<tunnel>/webhooks
```

Background processes during the session were logged to `.run/*.log`.
Tear down:
```bash
pkill -f "node src/index.js"; pkill -f "cloudflared tunnel"
```

> The `trycloudflare.com` URL is **ephemeral** — restarting the tunnel yields a
> new URL, which must be updated in the App's webhook settings.

---

## 5. Going to real Jira / CircleCI
Fill the relevant `.env` values, then in each validator comment out the MOCK
block and uncomment the REAL block (see `README.md` §"Switching mock → real").
`extractTicketKey` and `checkCustomRules` need no changes.
