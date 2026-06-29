// src/index.js
//
// Express webhook server for the "pr-validator" GitHub App.
//
// Flow:
//   1. GitHub POSTs a webhook to /webhooks (raw body).
//   2. We verify the x-hub-signature-256 HMAC via Octokit, then ack 200.
//   3. Event handlers run asynchronously (GitHub has a 10s delivery timeout).
//   4. On PR opened/synchronize/reopened we run three independent validators,
//      each backed by its own GitHub check run.
//   5. On PR merge we transition the linked Jira ticket to "Done".

import 'dotenv/config';
import express from 'express';
import { App } from '@octokit/app';

import { createCheckRun, completeCheckRun } from './github.js';
import {
  extractTicketKey,
  getTicket,
  transitionTicket,
} from './validators/jira.js';
import { checkBuildStatus } from './validators/circleci.js';
import { checkCustomRules } from './validators/rules.js';

// ── Config ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
const JIRA_PROJECT_KEY = process.env.JIRA_PROJECT_KEY || 'PROJ';

// Statuses that mean a ticket is closed and must not be merged against.
const CLOSED_STATUSES = ['Done', 'Cancelled', 'Rejected'];

// Check run names (must match exactly in branch-protection settings).
const CHECK_NAMES = {
  jira: 'PR validator / Jira ticket',
  circleci: 'PR validator / CircleCI build',
  rules: 'PR validator / Rules',
};

// Normalise the private key: allow it to be stored with literal "\n".
const privateKey = (process.env.GITHUB_PRIVATE_KEY || '').replace(/\\n/g, '\n');

const app = new App({
  appId: process.env.GITHUB_APP_ID,
  privateKey,
  webhooks: { secret: process.env.GITHUB_WEBHOOK_SECRET },
});

// ── Webhook handlers ───────────────────────────────────────────────────────

// Run all three validators for a PR. Each is independent: a failure in one
// must never block the others.
async function runValidators(payload) {
  const octokit = await app.getInstallationOctokit(payload.installation.id);
  const { repository, pull_request: pr } = payload;
  const owner = repository.owner.login;
  const repo = repository.name;
  const sha = pr.head.sha;

  console.log(
    `[webhook] running validators for ${owner}/${repo}#${pr.number} @ ${sha.slice(0, 7)}`
  );

  await Promise.all([
    runJiraValidator(octokit, { owner, repo, sha, pr }),
    runCircleCiValidator(octokit, { owner, repo, sha }),
    runRulesValidator(octokit, { owner, repo, sha, pr }),
  ]);
}

// ── Validator 1: Jira ──────────────────────────────────────────────────────
async function runJiraValidator(octokit, { owner, repo, sha, pr }) {
  let checkRunId;
  try {
    checkRunId = await createCheckRun(octokit, {
      owner,
      repo,
      sha,
      name: CHECK_NAMES.jira,
    });

    const haystack = `${pr.title}\n${pr.body || ''}`;
    const key = extractTicketKey(haystack, JIRA_PROJECT_KEY);
    console.log(`[jira] ticket key found: ${key ?? 'none'}`);

    if (!key) {
      console.log('[jira] result: failure (no ticket key)');
      return completeCheckRun(octokit, {
        owner,
        repo,
        checkRunId,
        conclusion: 'failure',
        title: 'No Jira ticket found',
        summary: `Add a \`${JIRA_PROJECT_KEY}-123\` reference to the PR title.`,
      });
    }

    const ticket = await getTicket(key);

    if (!ticket) {
      console.log(`[jira] result: failure (${key} not found)`);
      return completeCheckRun(octokit, {
        owner,
        repo,
        checkRunId,
        conclusion: 'failure',
        title: 'Jira ticket does not exist',
        summary: `Ticket \`${key}\` was not found. Check the key is correct.`,
      });
    }

    if (CLOSED_STATUSES.includes(ticket.status)) {
      console.log(`[jira] result: failure (${key} already ${ticket.status})`);
      return completeCheckRun(octokit, {
        owner,
        repo,
        checkRunId,
        conclusion: 'failure',
        title: 'Ticket already closed',
        summary: `Cannot merge against a ticket that is already \`${ticket.status}\`.`,
      });
    }

    console.log(`[jira] result: success (${key} ${ticket.status})`);
    return completeCheckRun(octokit, {
      owner,
      repo,
      checkRunId,
      conclusion: 'success',
      title: 'Jira ticket valid',
      summary: `\`${key}\` — ${ticket.summary} | Status: ${ticket.status} | Assignee: ${ticket.assignee}`,
    });
  } catch (err) {
    return handleValidatorError(octokit, { owner, repo, checkRunId, err, name: '[jira]' });
  }
}

// ── Validator 2: CircleCI ────────────────────────────────────────────────────
async function runCircleCiValidator(octokit, { owner, repo, sha }) {
  let checkRunId;
  try {
    checkRunId = await createCheckRun(octokit, {
      owner,
      repo,
      sha,
      name: CHECK_NAMES.circleci,
    });

    const result = await checkBuildStatus(sha);
    console.log(`[circle] sha ${sha.slice(0, 7)} → ${result.message}`);

    return completeCheckRun(octokit, {
      owner,
      repo,
      checkRunId,
      conclusion: result.pass ? 'success' : 'failure',
      title: result.message,
      summary: result.message,
      details: result.details,
    });
  } catch (err) {
    return handleValidatorError(octokit, { owner, repo, checkRunId, err, name: '[circle]' });
  }
}

// ── Validator 3: Custom rules ────────────────────────────────────────────────
async function runRulesValidator(octokit, { owner, repo, sha, pr }) {
  let checkRunId;
  try {
    checkRunId = await createCheckRun(octokit, {
      owner,
      repo,
      sha,
      name: CHECK_NAMES.rules,
    });

    const result = checkCustomRules({
      title: pr.title,
      body: pr.body,
      user: { login: pr.user?.login },
      draft: pr.draft,
    });
    console.log(`[rules] ${result.pass ? 'all passed' : result.message}`);

    return completeCheckRun(octokit, {
      owner,
      repo,
      checkRunId,
      conclusion: result.pass ? 'success' : 'failure',
      title: result.pass ? 'All rules passed' : 'Rule violations',
      summary: result.message,
      details: result.details,
    });
  } catch (err) {
    return handleValidatorError(octokit, { owner, repo, checkRunId, err, name: '[rules]' });
  }
}

// On any unexpected validator error, surface it as a neutral check run so it
// neither blocks nor silently passes the PR.
async function handleValidatorError(octokit, { owner, repo, checkRunId, err, name }) {
  console.error(`[error] ${name} validator failed:`, err.message);
  if (!checkRunId) return; // check run was never created — nothing to update
  try {
    await completeCheckRun(octokit, {
      owner,
      repo,
      checkRunId,
      conclusion: 'neutral',
      title: 'Validator error',
      summary: err.message,
    });
  } catch (patchErr) {
    console.error(`[error] ${name} could not record neutral result:`, patchErr.message);
  }
}

// ── Merge → Jira transition ──────────────────────────────────────────────────
async function handleMerge(payload) {
  const pr = payload.pull_request;
  const haystack = `${pr.title}\n${pr.body || ''}`;
  const key = extractTicketKey(haystack, JIRA_PROJECT_KEY);

  if (!key) {
    console.log('[jira] merge: no ticket key to transition');
    return;
  }

  console.log(`[jira] merge: transitioning ${key} → Done`);
  const result = await transitionTicket(key, 'Done');
  if (result.success) {
    console.log(`[jira] merge: ${key} transitioned to Done`);
  } else {
    console.log(`[jira] merge: transition of ${key} failed — ${result.reason}`);
  }
}

// ── Register webhook event handlers ──────────────────────────────────────────
for (const action of ['opened', 'synchronize', 'reopened']) {
  app.webhooks.on(`pull_request.${action}`, async ({ payload }) => {
    console.log(`[webhook] incoming pull_request.${payload.action}`);
    try {
      await runValidators(payload);
    } catch (err) {
      console.error('[error] runValidators failed:', err.message);
    }
  });
}

app.webhooks.on('pull_request.closed', async ({ payload }) => {
  console.log('[webhook] incoming pull_request.closed');
  if (!payload.pull_request.merged) {
    console.log('[webhook] PR closed without merge — skipping Jira transition');
    return;
  }
  try {
    await handleMerge(payload);
  } catch (err) {
    console.error('[error] handleMerge failed:', err.message);
  }
});

// Log webhook delivery errors (including signature failures surfaced here).
app.webhooks.onError((err) => {
  console.error('[error] webhook processing error:', err.message);
});

// ── Express server ───────────────────────────────────────────────────────────
const server = express();

// IMPORTANT: raw body is required for HMAC signature verification.
// Do NOT use express.json() on the webhook route.
server.post(
  '/webhooks',
  express.raw({ type: '*/*' }),
  async (req, res) => {
    const id = req.headers['x-github-delivery'];
    const name = req.headers['x-github-event'];
    const signature = req.headers['x-hub-signature-256'];

    const body = req.body.toString('utf8');

    // Verify the HMAC signature first. A bad signature → 400.
    let valid = false;
    try {
      valid = await app.webhooks.verify(body, signature);
    } catch (err) {
      console.error('[error] webhook signature check threw:', err.message);
    }
    if (!valid) {
      console.error('[error] invalid webhook signature');
      return res.status(400).send('invalid webhook signature');
    }

    // Ack immediately (GitHub enforces a ~10s delivery timeout), then process
    // the event asynchronously without blocking the response.
    res.status(200).send('ok');

    app.webhooks
      .receive({ id, name, payload: JSON.parse(body) })
      .catch((err) => console.error('[error] webhook receive failed:', err.message));
  }
);

// Simple health check.
server.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

server.listen(PORT, () => {
  console.log(`[webhook] pr-validator listening on port ${PORT}`);
  console.log(`[webhook] POST webhooks to /webhooks`);
});
