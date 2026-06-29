// src/validators/rules.js
//
// Custom business-rules validator. Pure logic — no mock/real split, no
// external services.

/**
 * Enforce repository PR rules.
 *
 * @param {{ title: string, body: string|null, user: { login: string }, draft: boolean }} pr
 * @returns {{ pass: boolean, message: string, details: string }}
 */
export function checkCustomRules(pr) {
  const violations = [];
  const title = pr.title ?? '';
  const body = pr.body ?? '';

  // Rule 1: PR must not be a draft.
  if (pr.draft) {
    violations.push('PR is a **draft** — mark it ready for review before merging.');
  }

  // Rule 2: Title must be at least 10 characters.
  if (title.trim().length < 10) {
    violations.push('PR title must be at least **10 characters** long.');
  }

  // Rule 3: Body (description) must not be empty or null.
  if (body.trim().length === 0) {
    violations.push('PR description must **not be empty** — explain what and why.');
  }

  // Rule 4: Title must not start with "WIP" (case-insensitive).
  if (/^wip/i.test(title.trim())) {
    violations.push('PR title must **not start with `WIP`**.');
  }

  if (violations.length > 0) {
    return {
      pass: false,
      message: `${violations.length} rule violation${violations.length > 1 ? 's' : ''} found`,
      details: violations.map((v) => `- ${v}`).join('\n'),
    };
  }

  return {
    pass: true,
    message: 'All rules passed',
    details: [
      '- Not a draft',
      '- Title is at least 10 characters',
      '- Description is present',
      '- Title does not start with `WIP`',
    ].join('\n'),
  };
}
