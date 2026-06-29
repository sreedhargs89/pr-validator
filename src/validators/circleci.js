// src/validators/circleci.js
//
// CircleCI build-status validator.
//
// The default export is a MOCK that derives an outcome from the last digit of
// the commit SHA, so the flow works with no CircleCI account. The real
// CircleCI v2 API implementation is present but commented out below.

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Check the CircleCI build status for a commit.
 *
 * @param {string} commitSha
 * @returns {Promise<{ pass: boolean, message: string, details: string }>}
 */
// ── MOCK IMPLEMENTATION ──────────────────────────────────────────────────────
export async function checkBuildStatus(commitSha) {
  await delay(200); // simulate network latency

  // Find the last numeric digit in the SHA (fall back to 0 if none).
  const digits = String(commitSha).match(/\d/g);
  const lastDigit = digits ? Number(digits[digits.length - 1]) : 0;

  if (lastDigit <= 6) {
    return {
      pass: true,
      message: 'Build passed',
      details: 'All 42 tests passed in 1m 18s. Workflow `build-test-deploy` succeeded.',
    };
  }

  if (lastDigit <= 8) {
    return {
      pass: false,
      message: 'Build failed',
      details:
        '2 tests failed:\n' +
        '- `auth.spec.js › rejects expired token`\n' +
        '- `payments.spec.js › refunds partial amount`',
    };
  }

  // lastDigit === 9
  return {
    pass: false,
    message: 'Build not found',
    details: `No pipeline found for SHA \`${commitSha}\`. Has CI run for this commit yet?`,
  };
}

/*
// ── REAL IMPLEMENTATION ──────────────────────────────────────────────────────
// Requires CIRCLECI_TOKEN and CIRCLECI_ORG_SLUG in .env.
// Pass the PR branch as a second argument from index.js when you switch over.
export async function checkBuildStatus(commitSha, branch) {
  const headers = { 'Circle-Token': process.env.CIRCLECI_TOKEN };
  const base = `https://circleci.com/api/v2/project/${process.env.CIRCLECI_ORG_SLUG}`;

  // List recent pipelines for the branch.
  const url = new URL(`${base}/pipeline`);
  if (branch) url.searchParams.set('branch', branch);

  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`CircleCI pipeline lookup failed: ${res.status}`);

  const { items } = await res.json();

  // Find the pipeline whose revision matches this commit (fall back to latest).
  const pipeline =
    items.find((p) => p.vcs?.revision === commitSha) ?? items[0];

  if (!pipeline) {
    return {
      pass: false,
      message: 'No pipeline found for this commit',
      details: `No CircleCI pipeline found for SHA ${commitSha}.`,
    };
  }

  // Fetch the latest workflow status for that pipeline.
  const wfRes = await fetch(
    `https://circleci.com/api/v2/pipeline/${pipeline.id}/workflow`,
    { headers }
  );
  if (!wfRes.ok) throw new Error(`CircleCI workflow lookup failed: ${wfRes.status}`);
  const { items: workflows } = await wfRes.json();
  const status = workflows[0]?.status;

  switch (status) {
    case 'success':
      return { pass: true, message: 'Build passed', details: `Workflow ${workflows[0].name} succeeded.` };
    case 'failed':
    case 'failing':
    case 'error':
      return { pass: false, message: 'Build failed', details: `Workflow ${workflows[0].name} failed.` };
    case 'running':
    case 'on_hold':
      return { pass: false, message: 'Build still running', details: `Workflow ${workflows[0].name} is ${status}.` };
    default:
      return { pass: false, message: 'No pipeline found for this commit', details: `Unknown status: ${status}` };
  }
}
*/
