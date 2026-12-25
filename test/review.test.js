const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:http');
const path = require('node:path');
const { test } = require('node:test');

const running = { action: { action_id: 'act_1', status: 'running' }, decision: { decision: 'allow' } };
const pending = (decision) => ({ action: { action_id: 'act_1', status: 'pending_approval' }, decision: { decision } });
const review = (state, decision, summary = '') => ({ approval: { state }, business: { decision }, summary });

// Runs the action as GitHub does, against a server that gives these answers in turn.
async function run(created, reviews = [], inputs = {}) {
  let asked = 0;
  const server = createServer((request, response) => {
    let answer = created;
    if (request.method === 'GET') {
      assert.equal(request.url, '/api/actions/act_1/approval-status');
      answer = reviews[Math.min(asked, reviews.length - 1)];
      asked += 1;
    }
    const { http_status: status = 200, ...body } = answer;
    request.resume();
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const env = { PATH: process.env.PATH, INPUT_OSUITE_API_KEY: 'test_key',
    INPUT_OSUITE_BASE_URL: `http://127.0.0.1:${server.address().port}`, INPUT_APPROVAL_POLL_SECONDS: '1', INPUT_APPROVAL_TIMEOUT_SECONDS: '4', ...inputs };
  const child = spawn(process.execPath, [path.join(__dirname, '../dist/index.js')], { env });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const [code] = await once(child, 'close');
  server.closeAllConnections();
  server.close();
  return { code, output, asked };
}

test('continues when a rule allows the action', async () => {
  assert.equal((await run(running)).code, 0);
  assert.equal((await run({ ...running, decision: { decision: 'warn' } })).code, 0);
});

test('stops when a person denies the request', async () => {
  const { code, output } = await run(pending('require_approval'),
    [review('pending', 'require_approval'), review('denied', 'deny', 'Denied by a reviewer. The action was not executed.')]);
  assert.equal(code, 1);
  assert.match(output, /Denied by a reviewer/);
  assert.doesNotMatch(output, /permits workflow continuation/);
});

test('continues when a person approves the request', async () => {
  const { code, output } = await run(pending('require_approval'), [review('pending', 'require_approval'), review('approved', 'allow')]);
  assert.equal(code, 0);
  assert.match(output, /decision=approved/);
});

test('waits for both people', async () => {
  const { code, asked } = await run(pending('require_dual_approval'),
    [review('pending', 'require_approval'), review('pending', 'require_approval'), review('approved', 'allow')]);
  assert.deepEqual([code, asked], [0, 3]);
  assert.equal((await run(pending('require_dual_approval'), [review('pending', 'require_approval')], { INPUT_APPROVAL_TIMEOUT_SECONDS: '2' })).code, 1);
});

test('stops when the review expired, was cancelled or is unclear', async () => {
  for (const answer of [review('expired', null), review('cancelled', null), review('approved', null), {}]) {
    assert.equal((await run(pending('require_approval'), [answer])).code, 1, JSON.stringify(answer));
  }
});

test('checks again after a failed check, but not with a refused key', async () => {
  assert.equal((await run(pending('require_approval'), [{ http_status: 503 }, review('approved', 'allow')])).code, 0);
  const refused = await run(pending('require_approval'), [{ http_status: 401, error: 'Unauthorized' }]);
  assert.deepEqual([refused.code, refused.asked], [1, 1]);
});

test('stops on a decision it cannot act on', async () => {
  for (const decision of ['simulate_first', 'something_new', undefined]) {
    assert.equal((await run({ action: { action_id: 'act_1', status: 'running' }, decision: { decision } })).code, 1, String(decision));
  }
  assert.equal((await run({ http_status: 403, decision: { decision: 'block' }, action: { action_id: 'act_1', status: 'blocked' } })).code, 1);
});

test('does not say that the work may start when the workflow reads the review itself', async () => {
  const { code, output, asked } = await run(pending('require_approval'), [], { INPUT_WAIT_FOR_APPROVAL: 'false', INPUT_FAIL_ON_REQUIRE_APPROVAL: 'false' });
  assert.deepEqual([code, asked], [0, 0]);
  assert.match(output, /does not permit anything/);
  assert.equal((await run(pending('require_dual_approval'), [], { INPUT_WAIT_FOR_APPROVAL: 'false' })).code, 1);
});

test('observe mode never stops the workflow', async () => {
  assert.equal((await run(pending('require_dual_approval'), [], { INPUT_MODE: 'observe' })).code, 0);
});
