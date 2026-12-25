const crypto = require('crypto');
const fs = require('fs');

const DEFAULT_BASE_URL = 'https://studio.osuite.ai';

function inputNames(name) {
  const actionCoreStyle = `INPUT_${name.replace(/ /g, '_').toUpperCase()}`;
  const shellFriendlyStyle = `INPUT_${name.replace(/[ -]/g, '_').toUpperCase()}`;
  return [...new Set([actionCoreStyle, shellFriendlyStyle])];
}

function getInput(name, defaultValue = '') {
  const envName = inputNames(name).find((candidate) => process.env[candidate] !== undefined);
  const value = envName ? process.env[envName] : undefined;
  if (value === undefined || value === null || value === '') return defaultValue;
  return String(value).trim();
}

function getBooleanInput(name, defaultValue = false) {
  const raw = getInput(name, String(defaultValue));
  return ['true', '1', 'yes', 'y', 'on'].includes(raw.toLowerCase());
}

function getNumberInput(name, defaultValue, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = getInput(name, String(defaultValue));
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return defaultValue;
  return Math.max(min, Math.min(max, parsed));
}

function command(name, payload = {}) {
  const props = Object.entries(payload)
    .map(([key, value]) => `${key}=${String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`)
    .join(',');
  process.stdout.write(`::${name}${props ? ` ${props}` : ''}::\n`);
}

function maskSecret(value) {
  if (!value) return;
  process.stdout.write(`::add-mask::${escapeCommand(value)}\n`);
}

function notice(message) {
  process.stdout.write(`::notice::${escapeCommand(message)}\n`);
}

function warning(message) {
  process.stdout.write(`::warning::${escapeCommand(message)}\n`);
}

function escapeCommand(value) {
  return String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function setOutput(name, value) {
  const normalized = value === undefined || value === null ? '' : String(value);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${normalized.replace(/\n/g, '%0A')}\n`);
  } else {
    process.stdout.write(`${name}=${normalized}\n`);
  }
}

function writeSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  } else {
    process.stdout.write(`\n${markdown}\n`);
  }
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function truncate(value, maxLength) {
  const text = value === undefined || value === null ? '' : String(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1))}…`;
}

function parseJsonInput(name) {
  const raw = getInput(name, '');
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${name} must be a JSON object.`);
    }
    return parsed;
  } catch (error) {
    throw new Error(`Invalid ${name} JSON: ${error.message}`);
  }
}

function readGitHubEvent() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) return {};
  try {
    const raw = fs.readFileSync(eventPath, 'utf8');
    const event = JSON.parse(raw);
    return {
      action: event.action || null,
      deployment: event.deployment
        ? {
            id: event.deployment.id,
            environment: event.deployment.environment,
            task: event.deployment.task,
          }
        : null,
      pull_request: event.pull_request
        ? {
            number: event.pull_request.number,
            title: event.pull_request.title,
            head_ref: event.pull_request.head?.ref,
            base_ref: event.pull_request.base?.ref,
          }
        : null,
      repository: event.repository
        ? {
            full_name: event.repository.full_name,
            private: event.repository.private,
            default_branch: event.repository.default_branch,
          }
        : null,
      sender: event.sender
        ? {
            login: event.sender.login,
            type: event.sender.type,
          }
        : null,
    };
  } catch (error) {
    warning(`Could not read GITHUB_EVENT_PATH: ${error.message}`);
    return {};
  }
}

function githubContext() {
  const serverUrl = process.env.GITHUB_SERVER_URL || 'https://github.com';
  const repository = process.env.GITHUB_REPOSITORY || '';
  const runId = process.env.GITHUB_RUN_ID || '';
  return {
    repository,
    ref: process.env.GITHUB_REF || '',
    ref_name: process.env.GITHUB_REF_NAME || '',
    sha: process.env.GITHUB_SHA || '',
    workflow: process.env.GITHUB_WORKFLOW || '',
    job: process.env.GITHUB_JOB || '',
    run_id: runId,
    run_attempt: process.env.GITHUB_RUN_ATTEMPT || '',
    actor: process.env.GITHUB_ACTOR || '',
    event_name: process.env.GITHUB_EVENT_NAME || '',
    run_url: repository && runId ? `${serverUrl}/${repository}/actions/runs/${runId}` : '',
    event: readGitHubEvent(),
  };
}

function buildSystemsTouched(target, context) {
  const explicit = getInput('systems-touched', '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const defaults = [
    'github',
    'github-actions',
    context.repository ? `repo:${context.repository}` : '',
    context.ref_name ? `ref:${context.ref_name}` : '',
    target ? `target:${target}` : '',
  ].filter(Boolean);
  return [...new Set([...defaults, ...explicit])].slice(0, 50).map((item) => truncate(item, 500));
}

function buildPayload() {
  const context = githubContext();
  const target = getInput('target', '') || [context.repository, context.ref_name || context.ref].filter(Boolean).join('@') || 'github-actions';
  const actionType = truncate(getInput('action-type', 'deploy'), 128);
  const declaredGoal = truncate(
    getInput('declared-goal', '') ||
      `Run governed GitHub Actions ${actionType} for ${target}${context.sha ? ` at ${context.sha.slice(0, 12)}` : ''}.`,
    2000,
  );
  const metadata = parseJsonInput('metadata') || {};
  const policyPosture = parseJsonInput('policy-posture');
  const systemsTouched = buildSystemsTouched(target, context);
  const reversible = getBooleanInput('reversible', false);
  const riskScoreRaw = getInput('risk-score', '');

  const canonicalAction = {
    runtime: 'github-actions',
    repository: context.repository,
    ref: context.ref,
    sha: context.sha,
    workflow: context.workflow,
    run_id: context.run_id,
    actor: context.actor,
    action_type: actionType,
    declared_goal: declaredGoal,
    target,
    systems_touched: systemsTouched,
    reversible,
  };
  const actionHash = sha256(stableStringify(canonicalAction));

  const payload = {
    agent_id: truncate(getInput('agent-id', 'github-actions-runtime'), 128),
    agent_name: truncate(getInput('agent-name', 'GitHub Actions'), 256),
    action_type: actionType,
    declared_goal: declaredGoal,
    reasoning: truncate('GitHub workflow requested a governed action gate before continuing execution.', 4000),
    authorization_scope: truncate(`GitHub Actions workflow ${context.workflow || 'unknown'} in ${context.repository || 'unknown repository'}.`, 1000),
    trigger: truncate(context.event_name || 'github-actions', 1000),
    systems_touched: systemsTouched,
    input_summary: JSON.stringify({
      target,
      repository: context.repository,
      ref: context.ref,
      sha: context.sha,
      workflow: context.workflow,
      run_id: context.run_id,
      actor: context.actor,
      run_url: context.run_url,
      metadata,
    }),
    runtime_type: 'github-actions',
    runtime_family: 'ci_cd',
    adapter_mode: 'github_marketplace_action',
    execution_boundary_kind: 'ci_cd_gate',
    governance_authority: 'osuite_workspace_policy',
    governance_engine: 'pcaa_cava_baf',
    protocol_lane: 'trust_boundary_runtime',
    runtime_identity: {
      provider: 'github',
      repository: context.repository,
      workflow: context.workflow,
      run_id: context.run_id,
      run_attempt: context.run_attempt,
      actor: context.actor,
    },
    trace_context: {
      action_hash: actionHash,
      github_sha: context.sha,
      github_run_id: context.run_id,
      github_run_url: context.run_url,
    },
    workflow_context: {
      github: context,
      osuite_action_hash: actionHash,
      metadata,
    },
    externality_context: {
      target,
      systems_touched: systemsTouched,
      reversible,
      category: 'software_delivery',
    },
    accountability_context: {
      initiated_by: context.actor || 'github-actions',
      run_url: context.run_url,
      repository: context.repository,
    },
    status: 'running',
    reversible,
    timestamp_start: new Date().toISOString(),
  };

  if (riskScoreRaw !== '') payload.risk_score = getNumberInput('risk-score', 0, { min: 0, max: 100 });
  const policyProfileId = getInput('policy-profile-id', '');
  if (policyProfileId) payload.policy_profile_id = truncate(policyProfileId, 128);
  if (policyPosture) payload.policy_posture = policyPosture;
  const decisionScoringProfileId = getInput('decision-scoring-profile-id', '');
  if (decisionScoringProfileId) payload.decision_scoring_profile_id = truncate(decisionScoringProfileId, 128);

  return { payload, context, target, actionHash };
}

async function requestJson(baseUrl, apiKey, path, { method = 'GET', body } = {}) {
  const url = `${baseUrl.replace(/\/$/, '')}${path}`;
  const response = await fetch(url, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      authorization: `Bearer ${apiKey}`,
      'user-agent': 'osuite-governed-action/0.1.1',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!response.ok) {
    const error = new Error(data.error || data.reason || `OSuite request failed with status ${response.status}`);
    error.status = response.status;
    error.response = data;
    throw error;
  }
  return data;
}

function extractActionId(result) {
  return result?.action_id || result?.action?.action_id || result?.action?.id || '';
}

function extractActionStatus(result) {
  return result?.action?.status || result?.status || '';
}

function extractDecision(result) {
  return (
    result?.decision?.decision ||
    result?.contracts?.proof_bundle?.route_decision ||
    result?.contracts?.proof_bundle?.routeDecision ||
    (extractActionStatus(result) === 'pending_approval' ? 'require_approval' : '') ||
    'unknown'
  );
}

function extractRiskScore(result) {
  return (
    result?.contracts?.risk_result?.risk_score ??
    result?.decision?.risk_result?.risk_score ??
    result?.decision?.risk_score ??
    result?.action?.risk_score ??
    ''
  );
}

function makeReplayUrl(baseUrl, actionId) {
  return actionId ? `${baseUrl.replace(/\/$/, '')}/replay/${encodeURIComponent(actionId)}` : '';
}

function makeProofUrl(baseUrl, actionId) {
  return actionId ? `${baseUrl.replace(/\/$/, '')}/api/governance/proof?format=bundle&action_id=${encodeURIComponent(actionId)}` : '';
}

// Reads the review itself. A denial also records who decided and when, so the
// reviewer's name or the time on the action never counts as a yes.
async function waitForApproval({ baseUrl, apiKey, actionId, timeoutSeconds, pollSeconds }) {
  const deadline = Date.now() + timeoutSeconds * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollSeconds * 1000, Math.max(0, deadline - Date.now()))));
    let review;
    try {
      review = await requestJson(baseUrl, apiKey, `/api/actions/${encodeURIComponent(actionId)}/approval-status`);
    } catch (error) {
      // A missed check is not an answer. A refused key will not get better.
      if ([401, 403, 404].includes(error.status)) throw error;
      warning(`OSuite could not be reached: ${error.message}. Checking again.`);
      continue;
    }
    const state = review.approval?.state;
    if (state === 'approved' && review.business?.decision === 'allow') return { approved: true };
    if (state !== 'pending') {
      return { approved: false, reason: review.summary || `The review ended as ${state || 'unknown'}.` };
    }
  }
  return { approved: false, reason: `Timed out after ${timeoutSeconds}s waiting for OSuite approval.` };
}

function emitOutputs({ baseUrl, result, actionHash, decisionOverride, statusOverride }) {
  const actionId = extractActionId(result);
  const decision = decisionOverride || extractDecision(result);
  const status = statusOverride || extractActionStatus(result);
  const riskScore = extractRiskScore(result);
  const replayUrl = makeReplayUrl(baseUrl, actionId);
  const proofUrl = makeProofUrl(baseUrl, actionId);

  setOutput('decision', decision);
  setOutput('status', status);
  setOutput('action-id', actionId);
  setOutput('risk-score', riskScore);
  setOutput('action-hash', actionHash);
  setOutput('replay-url', replayUrl);
  setOutput('proof-url', proofUrl);

  writeSummary(`## OSuite governed action

| Field | Value |
| --- | --- |
| Decision | \`${decision || 'unknown'}\` |
| Status | \`${status || 'unknown'}\` |
| Action ID | \`${actionId || 'n/a'}\` |
| Risk score | \`${riskScore === '' ? 'n/a' : riskScore}\` |
| Action hash | \`${actionHash}\` |
| Replay | ${replayUrl ? `[Open in OSuite](${replayUrl})` : 'n/a'} |
| Proof bundle | ${proofUrl ? `[JSON](${proofUrl})` : 'n/a'} |
`);

  return { actionId, decision, status, riskScore, replayUrl, proofUrl };
}

async function run() {
  const dryRun = getBooleanInput('dry-run', false);
  const mode = getInput('mode', 'enforce').toLowerCase();
  const baseUrl = getInput('osuite-base-url', DEFAULT_BASE_URL).replace(/\/$/, '');
  const apiKey = getInput('osuite-api-key', '');
  if (apiKey) maskSecret(apiKey);
  if (!dryRun && !apiKey) {
    throw new Error('osuite-api-key is required unless dry-run is true.');
  }
  if (!['enforce', 'observe'].includes(mode)) {
    throw new Error('mode must be enforce or observe.');
  }

  const { payload, actionHash } = buildPayload();

  if (dryRun) {
    notice(`OSuite dry-run built action hash ${actionHash}. No network request was made.`);
    emitOutputs({
      baseUrl,
      result: {
        action_id: '',
        status: 'dry_run',
        decision: { decision: 'observe' },
      },
      actionHash,
      decisionOverride: 'observe',
      statusOverride: 'dry_run',
    });
    return;
  }

  let result;
  let blockedByPolicy = false;
  try {
    result = await requestJson(baseUrl, apiKey, '/api/actions', {
      method: 'POST',
      body: payload,
    });
  } catch (error) {
    if (error.status === 403 && error.response?.decision) {
      blockedByPolicy = true;
      result = error.response;
    } else {
      throw error;
    }
  }

  let emitted = emitOutputs({ baseUrl, result, actionHash });
  let approved = false;
  let refusal = 'OSuite approval is required before this GitHub action can continue.';
  const shouldWait = getBooleanInput('wait-for-approval', true);

  const needsReview = ['require_approval', 'require_dual_approval'].includes(emitted.decision);

  if (needsReview && emitted.actionId && shouldWait && mode === 'enforce') {
    notice(`OSuite approval required for ${emitted.actionId}. Waiting for operator decision.`);
    const approval = await waitForApproval({
      baseUrl,
      apiKey,
      actionId: emitted.actionId,
      timeoutSeconds: getNumberInput('approval-timeout-seconds', 900, { min: 1, max: 21600 }),
      pollSeconds: getNumberInput('approval-poll-seconds', 10, { min: 1, max: 300 }),
    });
    approved = approval.approved;
    if (approved) {
      emitted = emitOutputs({ baseUrl, result, actionHash, decisionOverride: 'approved', statusOverride: 'running' });
    }
    if (!approved) refusal = approval.reason;
  }

  if (mode === 'observe') {
    notice(`OSuite observe mode recorded decision ${emitted.decision}; workflow will continue.`);
    return;
  }

  if ((blockedByPolicy || emitted.decision === 'block') && getBooleanInput('fail-on-block', true)) {
    throw new Error(`OSuite blocked this GitHub action. Replay: ${emitted.replayUrl || 'unavailable'}`);
  }

  if (needsReview && !approved && getBooleanInput('fail-on-require-approval', true)) {
    throw new Error(`${refusal} Replay: ${emitted.replayUrl || 'unavailable'}`);
  }

  if (needsReview && !approved) {
    // The workflow asked to continue and to read the review in a later step.
    notice(`OSuite is waiting for a review. This step does not permit anything: ${emitted.replayUrl || 'unavailable'}`);
    return;
  }
  if (!approved && emitted.decision !== 'block' && !['allow', 'warn', 'allow_with_evidence'].includes(emitted.decision)) {
    throw new Error(`OSuite did not permit this GitHub action (${emitted.decision}). Replay: ${emitted.replayUrl || 'unavailable'}`);
  }

  if (emitted.decision === 'block') warning('OSuite blocked this action. The workflow continues because fail-on-block is false.');
  else notice(`OSuite decision ${approved ? 'approved' : emitted.decision} permits workflow continuation.`);
}

if (require.main === module) {
  run().catch((error) => {
    process.stderr.write(`OSuite governed action failed: ${error.message}\n`);
    if (error.response) {
      process.stderr.write(`${JSON.stringify(error.response, null, 2)}\n`);
    }
    process.exitCode = 1;
  });
}

module.exports = {
  buildPayload,
  stableStringify,
  sha256,
  extractDecision,
  extractActionId,
};
