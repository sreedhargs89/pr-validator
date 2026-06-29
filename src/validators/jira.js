// src/validators/jira.js
//
// Jira integration. Exposes three primitives used by the orchestrator in
// index.js: extractTicketKey, getTicket, transitionTicket.
//
// The default export of this module is a MOCK implementation backed by an
// in-memory object, so the whole PR flow works with no external services.
// The real Jira REST v3 implementations are present but commented out
// directly below each mock — see README "Switching mock → real".

/**
 * Extract a Jira ticket key (e.g. PROJ-123) from arbitrary text.
 *
 * @param {string} text       PR title and/or body
 * @param {string} projectKey e.g. "PROJ"
 * @returns {string|null} uppercased key like "PROJ-123", or null if none found
 */
export function extractTicketKey(text, projectKey) {
  if (!text || !projectKey) return null;
  // Match {PROJECT_KEY}-{digits} anywhere, case-insensitively.
  const re = new RegExp(`${escapeRegExp(projectKey)}-(\\d+)`, 'i');
  const match = text.match(re);
  if (!match) return null;
  return `${projectKey.toUpperCase()}-${match[1]}`;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ── MOCK DB ──────────────────────────────────────────────────────────────────
const MOCK_DB = {
  'PROJ-101': { status: 'In Progress', summary: 'Add OAuth login', assignee: 'alice' },
  'PROJ-202': { status: 'Done', summary: 'Fix payment bug', assignee: 'bob' },
  'PROJ-303': { status: 'To Do', summary: 'Refactor auth', assignee: 'carol' },
  'PROJ-999': null, // simulates a non-existent ticket
};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── getTicket (MOCK) ─────────────────────────────────────────────────────────
/**
 * Fetch a ticket's current state.
 *
 * @param {string} ticketKey
 * @returns {Promise<{ status: string, summary: string, assignee: string }|null>}
 */
export async function getTicket(ticketKey) {
  await delay(100); // simulate network latency
  const ticket = MOCK_DB[ticketKey];
  // Unknown keys and explicit nulls both mean "not found".
  return ticket ? { ...ticket } : null;
}

/*
// ── getTicket (REAL) ─────────────────────────────────────────────────────────
export async function getTicket(ticketKey) {
  const auth = Buffer.from(
    `${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`
  ).toString('base64');

  const res = await fetch(
    `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${ticketKey}`,
    {
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
      },
    }
  );

  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Jira getTicket failed: ${res.status}`);

  const data = await res.json();
  return {
    status: data.fields.status.name,
    summary: data.fields.summary,
    assignee: data.fields.assignee?.displayName ?? 'Unassigned',
  };
}
*/

// ── transitionTicket (MOCK) ──────────────────────────────────────────────────
/**
 * Transition a ticket to a target status. Mutates the in-memory DB.
 *
 * @param {string} ticketKey
 * @param {string} targetStatus e.g. "Done"
 * @returns {Promise<{ success: true } | { success: false, reason: string }>}
 */
export async function transitionTicket(ticketKey, targetStatus) {
  await delay(100); // simulate network latency
  const ticket = MOCK_DB[ticketKey];
  if (!ticket) {
    return { success: false, reason: `Ticket ${ticketKey} not found` };
  }
  ticket.status = targetStatus;
  return { success: true };
}

/*
// ── transitionTicket (REAL) ──────────────────────────────────────────────────
export async function transitionTicket(ticketKey, targetStatus) {
  const auth = Buffer.from(
    `${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`
  ).toString('base64');
  const headers = {
    Authorization: `Basic ${auth}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  // Step 1: list available transitions for this issue.
  const listRes = await fetch(
    `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${ticketKey}/transitions`,
    { headers }
  );
  if (!listRes.ok) {
    return { success: false, reason: `Could not list transitions: ${listRes.status}` };
  }
  const { transitions } = await listRes.json();

  // Step 2: find the transition whose name matches the target status.
  const found = transitions.find((t) => t.name === targetStatus);
  if (!found) {
    return { success: false, reason: `No transition named "${targetStatus}" available` };
  }

  // Step 3: perform the transition.
  const postRes = await fetch(
    `${process.env.JIRA_BASE_URL}/rest/api/3/issue/${ticketKey}/transitions`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ transition: { id: found.id } }),
    }
  );

  if (postRes.status === 204) return { success: true };
  return { success: false, reason: `Transition failed: ${postRes.status}` };
}
*/
