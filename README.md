# pr-validator

A Node.js **GitHub App** that acts as a **required status check** on pull
requests. It runs as an Express webhook server, integrates with the
[GitHub Checks API](https://docs.github.com/en/rest/checks), and validates PRs
against business rules before they can be merged.

Each PR gets three independent check runs:

| Check name | What it validates |
|---|---|
| `PR validator / Jira ticket` | PR references a valid, open Jira ticket |
| `PR validator / CircleCI build` | The commit's CI build passed |
| `PR validator / Rules` | Custom rules (not a draft, title length, body present, no `WIP`) |

When a PR is **merged**, the linked Jira ticket is transitioned to **Done**.

> The validators ship as **mocks** that need no external services — clone,
> `npm install`, `node src/index.js`, and the full flow works immediately.
> Real Jira/CircleCI implementations are included but commented out (see
> [Switching mock → real](#5-switching-mock--real)).

---

## 1. Prerequisites

- **Node.js 18+** (uses native `fetch` and ESM)
- A **registered GitHub App** (see settings below)
- **[ngrok](https://ngrok.com/)** (or similar) for local webhook delivery

## 2. GitHub App settings

Create an app at **Settings → Developer settings → GitHub Apps → New GitHub App**.

**Permissions**
- Checks: **Read & write**
- Pull requests: **Read-only**
- Contents: **Read-only**

**Subscribe to events**
- Pull request
- Check suite

**Webhook**
- URL (local): `https://<your-ngrok-id>.ngrok-free.app/webhooks`
- URL (prod): `https://your-domain.com/webhooks`
- Secret: set a strong value and copy it into `GITHUB_WEBHOOK_SECRET`

After creating the app, generate a **private key** (downloads a `.pem`) and note
the **App ID**. Then **install** the app on your target repository.

## 3. Local development

```bash
cp .env.example .env      # fill in App ID, private key, webhook secret
npm install

node src/index.js         # terminal 1 — starts the server on PORT (default 3000)
ngrok http 3000           # terminal 2 — exposes it publicly
# copy the ngrok https URL → GitHub App webhook URL (append /webhooks) → Save
```

Health check: `curl http://localhost:3000/health` → `{"status":"ok"}`.

### Environment variables

| Var | Required | Notes |
|---|---|---|
| `GITHUB_APP_ID` | yes | numeric App ID |
| `GITHUB_PRIVATE_KEY` | yes | full PEM; literal `\n` for newlines is supported |
| `GITHUB_WEBHOOK_SECRET` | yes | must match the value in the App's webhook config |
| `PORT` | no | defaults to `3000` |
| `JIRA_PROJECT_KEY` | for Jira | e.g. `PROJ` — used to extract ticket keys |
| `JIRA_BASE_URL` / `JIRA_EMAIL` / `JIRA_API_TOKEN` | real Jira only | |
| `CIRCLECI_TOKEN` / `CIRCLECI_ORG_SLUG` | real CircleCI only | |

> Storing the private key on one line? Wrap it in quotes and use `\n`:
> `GITHUB_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----\n"`

## 4. Branch protection setup (making the checks *required*)

Repo **Settings → Branches → Add branch ruleset** (or classic branch protection)
for `main`/`master`:

1. Enable **Require status checks to pass before merging**.
2. Search for and add these three checks (they appear after the App has posted
   at least once):
   - `PR validator / Jira ticket`
   - `PR validator / CircleCI build`
   - `PR validator / Rules`

Now a PR cannot be merged until all three pass.

## 5. Switching mock → real

The mock implementations let you test end-to-end with no external accounts.
To go live:

**`src/validators/jira.js`**
1. Set `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY` in `.env`.
2. Comment out the **MOCK** `getTicket` / `transitionTicket` blocks (and the
   `MOCK_DB` / `delay`), and uncomment the **REAL** blocks directly below them.

**`src/validators/circleci.js`**
1. Set `CIRCLECI_TOKEN`, `CIRCLECI_ORG_SLUG` in `.env`.
2. Comment out the **MOCK** `checkBuildStatus` and uncomment the **REAL** one.
   (The real version takes the PR branch as a second arg — pass `pr.head.ref`
   from `runCircleCiValidator` in `src/index.js`.)

`extractTicketKey` and `checkCustomRules` are pure logic and need no changes.

## 6. Testing the mock flow

The mock Jira DB ships with these tickets:

| Ticket | Mock status | Expected Jira check |
|---|---|---|
| `PROJ-101` | In Progress | ✅ success |
| `PROJ-303` | To Do | ✅ success |
| `PROJ-202` | Done | ❌ failure (already closed) |
| `PROJ-999` | (not found) | ❌ failure (does not exist) |
| *(none in title/body)* | — | ❌ failure (no ticket found) |

The mock CircleCI check derives its result from the **last digit of the commit
SHA**: `0–6` → pass, `7–8` → build failed, `9` → build not found.

Open a PR titled e.g. `PROJ-101 Add login button to nav` with a non-empty
description to see all three checks run.

## Project structure

```
pr-validator/
├── src/
│   ├── index.js              # Express server + webhook registration + orchestration
│   ├── github.js             # createCheckRun / completeCheckRun helpers
│   └── validators/
│       ├── jira.js           # extractTicketKey / getTicket / transitionTicket (mock + real)
│       ├── circleci.js       # checkBuildStatus (mock + real)
│       └── rules.js          # checkCustomRules (pure logic)
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

## License

MIT
