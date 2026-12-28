// Plan governance as code: what AGENTS.md used to ask reviewers to check by
// hand in docs/ai-planning. Each problem has a stable code so a test can allow
// a recorded, owner-visible known violation without hiding new ones.

// The statuses the global planning rule allows. Phases: 🔵 Not Started,
// 🟡 In Progress, 🟢 Complete, 🔴 Failed, 🟣 Other. Steps: ✅ Complete,
// ❌ Failed, ⏳ In Progress, ⛔ Blocked, ⏸️ On Hold, 🔎 Under Review,
// 🧪 Testing, 📝 Pending Approval, 🟪 Other. Grouped by what each means here.
const STATUS = {
  complete: /^(✅|🟢) Complete\b/,
  progress: /^((🟡|⏳) In Progress|🔎 Under Review|🧪 Testing)\b/,
  failed: /^(❌|🔴) Failed\b/,
  pending: /^📝 Pending Approval\b/,
  notStarted: /^🔵 Not Started\b/,
  hold: /^⏸️ On Hold\b/,
  blocked: /^⛔ Blocked\b/,
  other: /^(🟣|🟪) Other\b/,
}
// Other always needs its reason: "🟪 Other: <why>".
// The reason must contain a word: a separator alone is not one.
const OTHER_EXPLAINED = /^(🟣|🟪) Other(\s*[:—–-])?\s+[\p{L}\p{N}]/u
const STEP_FIELDS = ['Status', 'Implementation action', 'Verification action', 'Evidence']
const UNSET = /^(_?pending_?|pending\b.*|not completed|tbd|none yet|)$/i

// Archived before the plan rules were code; left for the owner to settle.
// Each entry names the plan and the problem codes it is allowed to have.
export const KNOWN_PLAN_VIOLATIONS = {
  // Issue #342: archived while unfinished; the owner decides how to close it.
  'docs/ai-planning/complete/encore_phase_6_aws_terraform.md': ['archived-unfinished'],
  // Issue #342: archived without approval, steps still pending approval.
  'docs/ai-planning/complete/encore_phase_7_submission.md': [
    'archived-unapproved',
    'archived-unfinished',
  ],
}

const field = (text, name) => {
  const line = text.match(new RegExp(`^\\s*${name}:\\s*(.*?)\\\\?\\s*$`, 'mi'))
  if (line) return line[1].trim()
  const row = text.match(new RegExp(`^\\|\\s*${name}\\s*\\|\\s*([^|]*?)\\s*\\|`, 'mi'))
  return row ? row[1].trim() : undefined
}

const kindOf = (status) =>
  Object.entries(STATUS).find(([, pattern]) => pattern.test(status))?.[0] ?? 'unknown'

// Every status a plan states: `Status:` lines, `### Status` sections and the
// `Phase status` table row.
function statuses(text) {
  const found = []
  for (const match of text.matchAll(/^\s*(?:- )?\**Status:?\**:?\s*(\S.*)$/gm))
    found.push(match[1].replace(/\*\*/g, '').trim())
  for (const match of text.matchAll(/^#+\s*Status\s*\n+\s*(\S.*)$/gm)) found.push(match[1].trim())
  const row = field(text, 'Phase status')
  if (row) found.push(row)
  return found
}

function steps(text) {
  const blocks = []
  const lines = text.split('\n')
  let current = null
  for (const line of lines) {
    if (/^\s*- Step:/.test(line)) {
      current = { header: line.trim(), body: [] }
      blocks.push(current)
    } else if (/^#/.test(line)) current = null
    else if (current) current.body.push(line)
  }
  return blocks.map(({ header, body }) => {
    const fields = {}
    for (const line of body) {
      const match = line.match(/^\s*(?:- )?([A-Z][A-Za-z ]+):\s*(.*)$/)
      if (match) fields[match[1].trim()] = match[2].trim()
    }
    return { header, fields }
  })
}

export function lintPlan(path, text) {
  const problems = []
  const add = (code, detail) => problems.push({ code, detail })
  const archived = path.includes('/complete/')
  const approver = field(text, 'Approved by')
  const date = field(text, 'Approved date')
  const isApproved =
    approver !== undefined && date !== undefined && !UNSET.test(approver) && !UNSET.test(date)
  if (approver === undefined || date === undefined)
    add('missing-approval', 'no "Approved by" and "Approved date" record')

  const kinds = statuses(text).map((status) => [status, kindOf(status)])
  for (const [status, kind] of kinds) {
    if (kind === 'unknown') add('unknown-status', status)
    if (kind === 'other' && !OTHER_EXPLAINED.test(status)) add('other-without-explanation', status)
  }

  const started = kinds.some(([, kind]) => ['complete', 'progress', 'failed'].includes(kind))
  if (approver !== undefined && date !== undefined && !isApproved) {
    if (archived) add('archived-unapproved', 'archived, but never approved')
    else if (started)
      add('work-before-approval', 'a step is in progress or complete before approval')
  }
  if (archived && kinds.some(([, kind]) => !['complete', 'failed', 'hold'].includes(kind)))
    add('archived-unfinished', 'archived with a status that is not complete, failed or on hold')

  const completed = field(text, 'Completed')
  if (!archived && completed !== undefined && !UNSET.test(completed))
    add(
      'finished-not-archived',
      `marked completed (${completed}) but not in docs/ai-planning/complete/`,
    )

  for (const { header, fields } of steps(text)) {
    for (const name of STEP_FIELDS)
      if (!(name in fields)) add('step-missing-field', `${header}: no "${name}"`)
    if (fields.Status && kindOf(fields.Status) === 'complete' && UNSET.test(fields.Evidence ?? ''))
      add('complete-without-evidence', `${header}: complete without evidence`)
  }
  return problems
}
