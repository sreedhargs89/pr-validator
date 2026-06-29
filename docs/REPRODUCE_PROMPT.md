# Reproduction Prompt — rebuild pr-validator end to end on another machine

Paste everything in the fenced block below into an agentic coding assistant
(Claude Code, Cursor, etc.) running on the target computer. It rebuilds the
**pr-validator** GitHub App from scratch, wires it to a fresh GitHub App and a
new test repo, runs it behind a public tunnel, and proves the merge gate with
real PRs.

## Operator prerequisites (have these ready before pasting)
- **Node.js 18+** and **git**
- **GitHub CLI** authenticated: `gh auth status` must show a logged-in account
  with `repo` scope (run `gh auth login` if not).
- **A package manager** to install a tunnel (`brew`, `apt`, etc.).
- A **Chrome/browser session logged into GitHub** as the same account — two
  steps (creating the GitHub App, installing it) require a manual click; there
  is no API for them.

---

```
Build and fully deploy a Node.js GitHub App called "pr-validator" that acts as
a required status check on pull requests, then prove it works end to end.

PART A — BUILD THE APP (plain JS, ESM, no TypeScript, no build step)
Create this structure:
  src/index.js              Express webhook server + orchestration
  src/github.js             createCheckRun / completeCheckRun (GitHub Checks API)
  src/validators/jira.js    extractTicketKey, getTicket, transitionTicket
  src/validators/circleci.js checkBuildStatus(sha)
  src/validators/rules.js   checkCustomRules(pr)
  package.json (type:module; deps: express, @octokit/app, dotenv)
  .env.example, .gitignore (node_modules, .env, .run/), README.md

Requirements:
- POST /webhooks using express.raw({ type:'*/*' }) (raw body for HMAC).
- Verify x-hub-signature-256 via @octokit/app's webhooks.verify(), respond 200
  immediately, then process asynchronously via webhooks.receive().
- Handle pull_request.opened/synchronize/reopened: get an installation octokit
  (app.getInstallationOctokit), run all THREE validators in parallel
  (Promise.all). Each validator creates its own check run (status in_progress)
  then completes it (success|failure|neutral) with a GFM summary. Validators
  are independent; wrap each in try/catch and report unexpected errors as a
  'neutral' check run.
- Handle pull_request.closed where merged===true: extract the Jira key and
  call transitionTicket(key,'Done').
- Check run names exactly: "PR validator / Jira ticket",
  "PR validator / CircleCI build", "PR validator / Rules".

Validator behaviour (MOCKS that work with no external services; include the
real Jira REST v3 / CircleCI v2 implementations commented out beneath each):
- jira.js: extractTicketKey(text, projectKey) matches {KEY}-{digits}
  case-insensitively and returns it uppercased. In-memory MOCK_DB:
    PROJ-101 = {In Progress, "Add OAuth login", alice}
    PROJ-202 = {Done, "Fix payment bug", bob}
    PROJ-303 = {To Do, "Refactor auth", carol}
    PROJ-999 = null  (not found)
  100ms delay; transitionTicket mutates MOCK_DB status. Jira validation logic
  (in index.js): no key→failure; not found→failure; status in
  [Done,Cancelled,Rejected]→failure ("ticket already closed"); else success.
- circleci.js: checkBuildStatus(sha) — by the SHA's LAST NUMERIC DIGIT:
    0-6 pass; 7-8 "Build failed"; 9 "Build not found". 200ms delay.
- rules.js: fail if draft, or title <10 chars, or body empty/null, or title
  starts with "WIP" (case-insensitive); list all violations as a GFM list.

Then: npm install, and smoke-test that `node src/index.js` boots cleanly and
the validator functions return the expected mock results.

PART B — PROVISION GITHUB (use the gh CLI and a public tunnel)
1. Create a public test repo with a README/main branch:
     gh repo create pr-validator-test --public --add-readme
2. Install a tunnel and expose localhost:3000 publicly, capturing the URL:
     (install cloudflared, then) cloudflared tunnel --url http://localhost:3000
3. Create the GitHub App via the MANIFEST FLOW (no API exists to create one):
   - Run a temporary local server that (a) GET /setup serves an
     auto-submitting form POSTing a manifest to
     https://github.com/settings/apps/new?state=... and (b) GET /callback
     exchanges the returned ?code= at
     POST https://api.github.com/app-manifests/{code}/conversions, writing the
     returned id/pem/webhook_secret into .env.
     Manifest: hook_attributes.url = <tunnel>/webhooks;
     redirect_url = http://localhost:4000/callback; public:false;
     default_permissions {checks:write, pull_requests:read, contents:read};
     default_events [pull_request, check_suite].
   - Open http://localhost:4000/setup in the browser; the OPERATOR clicks the
     green "Create GitHub App" button. The callback writes .env.
4. Install the app on the account: open
     https://github.com/apps/<slug>/installations/new ; the OPERATOR clicks
     Install (all repos or just pr-validator-test).
   Verify via the app JWT: GET /app/installations should list one installation.
5. Start the validator: node src/index.js (tunnel already forwards to :3000).
   Confirm reachability: curl https://<tunnel>/health.

PART C — PROVE THE GATE (open real PRs against pr-validator-test)
For each case, push a branch then `gh pr create`, wait ~6s, and read results
with:
  gh api repos/<owner>/pr-validator-test/commits/<branch>/check-runs
  gh pr view <n> --json mergeStateStatus
Helper to control the CircleCI mock: pick a commit whose full SHA's LAST
numeric digit is 0-6 (pass) or >=7 (fail) — amend the commit in a loop until
`git rev-parse HEAD | grep -o '[0-9]' | tail -1` satisfies the target.

1. POSITIVE: branch referencing PROJ-101 (or PROJ-303), SHA last-digit 0-6,
   good title(>=10)/body, not draft → all 3 checks green → mergeStateStatus
   CLEAN → merge it → confirm the merge webhook transitions the Jira ticket
   to Done in the server log.
2. Enable branch protection on main requiring all three check contexts
   (strict:true, enforce_admins:true) via
   `gh api -X PUT repos/<owner>/pr-validator-test/branches/main/protection`.
3. NEGATIVE: branch with SHA last-digit >=7 → CircleCI fails →
   mergeStateStatus BLOCKED → `gh pr merge` is rejected by branch policy.
   (Note: once a ticket has been transitioned to Done, the Jira check will also
   fail for it as "already closed"; restart the server to reset the in-memory
   mock DB before running a fresh positive case.)

Report a table of each PR: ticket, the 3 check conclusions, merge state, and
outcome. Keep secrets only in the gitignored .env. Finally, write these notes
and this prompt under docs/ and commit everything.
```

---

## Notes for the operator
- The two browser clicks (create app, install app) cannot be automated reliably
  and may be blocked by other browser extensions — be ready to click manually.
- The `trycloudflare.com` URL is ephemeral; if the tunnel restarts, update the
  App's webhook URL in its settings.
- App **name** must be globally unique on GitHub; pick a fresh one.
