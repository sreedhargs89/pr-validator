// src/github.js
//
// Thin wrappers around the GitHub Checks API. Both helpers take an
// installation-scoped Octokit instance (obtained via
// app.getInstallationOctokit(installationId) in index.js).

/**
 * Create an in-progress check run on a commit.
 *
 * @param {import('octokit').Octokit} octokit installation-scoped client
 * @param {{ owner: string, repo: string, sha: string, name: string }} params
 * @returns {Promise<number>} the created check run id (needed for the PATCH later)
 */
export async function createCheckRun(octokit, { owner, repo, sha, name }) {
  const { data } = await octokit.request(
    'POST /repos/{owner}/{repo}/check-runs',
    {
      owner,
      repo,
      name,
      head_sha: sha,
      status: 'in_progress',
      started_at: new Date().toISOString(),
    }
  );
  return data.id;
}

/**
 * Mark a check run as completed with a conclusion and rich output.
 *
 * @param {import('octokit').Octokit} octokit installation-scoped client
 * @param {object} params
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {number} params.checkRunId  id returned by createCheckRun
 * @param {'success'|'failure'|'neutral'} params.conclusion
 * @param {string} params.title    short headline (shown in the checks UI)
 * @param {string} params.summary  GitHub Flavored Markdown summary
 * @param {string} [params.details] optional longer GFM body
 */
export async function completeCheckRun(
  octokit,
  { owner, repo, checkRunId, conclusion, title, summary, details }
) {
  await octokit.request(
    'PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}',
    {
      owner,
      repo,
      check_run_id: checkRunId,
      status: 'completed',
      conclusion,
      completed_at: new Date().toISOString(),
      output: {
        title,
        summary,
        text: details ?? '',
      },
    }
  );
}
