# OSuite Governed Action

Gate GitHub Actions with OSuite governed action records, approval checks, and replayable proof.

This action is for teams that already use GitHub Actions for deployments, releases, migrations, infrastructure changes, or AI-assisted engineering workflows, and want those actions to pass through the same OSuite governance layer used for AI agents.

Instead of treating CI/CD as a plain script log, the action creates an OSuite action envelope with GitHub runtime context: repository, ref, commit, workflow, actor, run id, target system, reversibility, and declared goal. OSuite then applies workspace policy, PCAA, CAVA, BAF, and Decision Score logic before the workflow continues.

## What It Does

- Creates an OSuite governed action record from a GitHub workflow.
- Routes the action through OSuite policy, risk scoring, and approval logic.
- Waits when OSuite asks for one person or two people, and continues only after the last approval.
- Fails the workflow when a reviewer denies the request, when it expires, or when the decision is one it does not know.
- Fails the workflow when OSuite returns `block`, unless `mode: observe` is used.
- Emits GitHub outputs for `decision`, `action-id`, `risk-score`, `action-hash`, `replay-url`, and `proof-url`.
- Adds a GitHub job summary with the OSuite decision and replay link.

## Quick Start

Store your OSuite API key in GitHub repository or organization secrets:

```text
OSUITE_API_KEY=...
```

Add the action before a production deployment, release, or other high-impact workflow step:

```yaml
name: Governed production deploy

on:
  workflow_dispatch:

jobs:
  osuite-governance:
    runs-on: ubuntu-latest
    outputs:
      decision: ${{ steps.govern.outputs.decision }}
      action-id: ${{ steps.govern.outputs['action-id'] }}
      replay-url: ${{ steps.govern.outputs['replay-url'] }}
    steps:
      - name: Check OSuite governed action boundary
        id: govern
        uses: OndCo/osuite-governed-action@v0.1.1
        with:
          osuite-api-key: ${{ secrets.OSUITE_API_KEY }}
          agent-id: github-actions-prod
          action-type: deploy
          target: production
          declared-goal: Deploy the current GitHub commit to production.
          reversible: "false"
          wait-for-approval: "true"

  deploy:
    runs-on: ubuntu-latest
    needs: osuite-governance
    steps:
      - uses: actions/checkout@v4
      - run: echo "Deploy after OSuite permits the action."
```

If OSuite requires approval, the action writes a replay link into the GitHub job summary and waits for the operator decision. If OSuite blocks the action or a reviewer denies it, the workflow fails before the protected command runs.

## Upgrade from v0.1.0

v0.1.0 treated a denied request as approved while it waited, and it did not wait when a rule asked for two people. Change the version in every workflow to `v0.1.1`. If you cannot upgrade yet, do not rely on `wait-for-approval`.

## Governance Model

OSuite maps a GitHub workflow into the same governed action model used for agent runtime security:

| OSuite primitive | How this action uses it |
| --- | --- |
| PCAA | Establishes the governed action record and proof-carrying lifecycle. |
| CAVA | Canonicalizes the GitHub workflow intent into a structured action envelope. |
| BAF | Binds approval to this specific action hash, target, workflow, and commit. |
| AREG | Lets OSuite relate this workflow to agents, runtimes, systems, and blast radius. |
| Decision Score | Computes risk from action type, target, reversibility, policy, and runtime context. |

The action also computes a deterministic `action-hash` from the GitHub context and declared target. This gives operators a stable fingerprint for the workflow action being approved.

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `osuite-api-key` | No in dry-run, yes in real mode |  | OSuite API key. Store as a secret. |
| `osuite-base-url` | No | `https://studio.osuite.ai` | OSuite Studio base URL. |
| `agent-id` | No | `github-actions-runtime` | OSuite runtime identifier. |
| `agent-name` | No | `GitHub Actions` | Human-readable runtime name. |
| `action-type` | No | `deploy` | Governed action type, such as `deploy`, `build`, `review`, `security`, or `release`. |
| `target` | No | repository and ref | System, environment, or artifact being touched. |
| `declared-goal` | No | generated from workflow context | Plain-language goal shown to OSuite reviewers. |
| `risk-score` | No | server computed | Optional raw risk score from `0` to `100`. |
| `reversible` | No | `false` | Whether the action can be undone. |
| `systems-touched` | No | GitHub defaults | Comma-separated systems touched by the workflow. |
| `metadata` | No |  | JSON object attached to the OSuite workflow context. |
| `policy-profile-id` | No |  | Optional OSuite policy profile id. |
| `policy-posture` | No |  | Optional JSON object with policy posture overrides. |
| `decision-scoring-profile-id` | No |  | Optional OSuite decision scoring profile id. |
| `mode` | No | `enforce` | Use `observe` to record without failing the workflow. |
| `wait-for-approval` | No | `true` | Poll OSuite when approval is required. |
| `approval-timeout-seconds` | No | `900` | Maximum wait time for approval. |
| `approval-poll-seconds` | No | `10` | Poll interval while waiting. |
| `fail-on-block` | No | `true` | Fail workflow on OSuite block. |
| `fail-on-require-approval` | No | `true` | Fail workflow if approval is not granted before timeout. With `false`, read the review in a later step before you continue. |
| `dry-run` | No | `false` | Build the payload without calling OSuite. |

## Outputs

| Output | Description |
| --- | --- |
| `decision` | OSuite decision: `allow`, `warn`, `require_approval`, `require_dual_approval`, `simulate_first`, `block`, or `approved`. |
| `status` | OSuite action status. |
| `action-id` | OSuite governed action id. |
| `risk-score` | OSuite risk score when available. |
| `action-hash` | Deterministic hash over the GitHub action envelope. |
| `replay-url` | OSuite replay URL. |
| `proof-url` | OSuite proof bundle URL. |

## Example Modes

Use enforce mode for production gates:

```yaml
with:
  osuite-api-key: ${{ secrets.OSUITE_API_KEY }}
  action-type: deploy
  target: production
  mode: enforce
  wait-for-approval: "true"
```

Use observe mode when rolling out OSuite to a new repository:

```yaml
with:
  osuite-api-key: ${{ secrets.OSUITE_API_KEY }}
  action-type: review
  target: pull-request
  mode: observe
  wait-for-approval: "false"
```

## Local Dry Run

```bash
INPUT_DRY_RUN=true \
INPUT_OSUITE_API_KEY=test_key \
INPUT_ACTION_TYPE=deploy \
INPUT_TARGET=local \
INPUT_DECLARED_GOAL="Validate payload generation." \
node dist/index.js
```

## Marketplace Release Checklist

1. Confirm `action.yml` exists at the repository root.
2. Tag a release, for example `v0.1.1`.
3. In GitHub Releases, create a release from the tag.
4. Select **Publish this Action to the GitHub Marketplace**.
5. Use the short description: `Gate workflows with OSuite approval and replayable proof.`

## License

Apache-2.0.
