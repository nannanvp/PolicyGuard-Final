const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createServer } = require('../app-server');

describe('PolicyGuard Local Qwen 4 (Basalt) AI integration', () =>
{
  let instance, base, mockBasalt, mockPort, customer, agent;
  let capturedRequests = [];
  let basaltHealthy = true;
  let mockReply = '<think>internal reasoning</think>Your policy bonus is cryptographically safe on Chain 1337.';
  const root = path.join(__dirname, '../test-output', crypto.randomUUID());
  const directory = path.join(root, 'data');
  const providerFile = path.join(__dirname, '../.local/ai-provider.json');
  let previousProviderFile = null;
  const savedEnv = {};

  before(async () =>
  {
    if (fs.existsSync(providerFile))
    {
      previousProviderFile = fs.readFileSync(providerFile, 'utf8');
      fs.unlinkSync(providerFile);
    }
    for (const key of [
      'POLICYGUARD_DISABLE_GROQ',
      'POLICYGUARD_DISABLE_LOCAL_AI',
      'POLICYGUARD_LOCAL_AI_URL',
      'POLICYGUARD_LOCAL_AI_MODEL',
      'POLICYGUARD_LOCAL_AI_REASONING',
      'POLICYGUARD_LOCAL_AI_API_KEY',
      'POLICYGUARD_AI_PROVIDER'
    ])
    {
      savedEnv[key] = process.env[key];
    }

    mockBasalt = http.createServer(async (req, res) =>
    {
      if (req.url === '/health' && req.method === 'GET')
      {
        if (!basaltHealthy)
        {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'unavailable' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return;
      }

      if (req.url === '/v1/chat/completions' && req.method === 'POST')
      {
        let bodyText = '';
        for await (const chunk of req)
        {
          bodyText += chunk;
        }
        const parsed = JSON.parse(bodyText || '{}');
        capturedRequests.push({
          headers: req.headers,
          body: parsed
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-local-test',
          model: parsed.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: mockReply
              }
            }
          ]
        }));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise(resolve => mockBasalt.listen(0, '127.0.0.1', resolve));
    mockPort = mockBasalt.address().port;

    process.env.POLICYGUARD_DISABLE_GROQ = '1';
    delete process.env.POLICYGUARD_DISABLE_LOCAL_AI;
    process.env.POLICYGUARD_LOCAL_AI_URL = `http://127.0.0.1:${mockPort}`;
    process.env.POLICYGUARD_LOCAL_AI_API_KEY = 'test-basalt-key';
    delete process.env.POLICYGUARD_AI_PROVIDER;

    instance = await createServer({ directory, blockTime: 0, autoStart: false, adminPassword: 'LocalAiAdmin123!' });
    await new Promise(resolve => instance.server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${instance.server.address().port}`;

    customer = {};
    const custRes = await request(customer, '/auth/signup', {
      role: 'customer',
      name: 'Local AI Tester',
      email: 'localtester@example.com',
      phone: '+91 90000 11111',
      username: 'local_tester',
      password: 'CustomerPass123!'
    });
    assert.equal(custRes.status, 200);

    agent = {};
    const agentRes = await request(agent, '/auth/signup', {
      role: 'agent',
      name: 'Agent Tester',
      email: 'agenttester@example.com',
      phone: '+91 90000 22222',
      username: 'local_agent_tester',
      password: 'AgentPass123!'
    });
    assert.equal(agentRes.status, 200);
  });

  after(async () =>
  {
    if (instance)
    {
      await instance.close();
    }
    if (mockBasalt)
    {
      await new Promise(resolve => mockBasalt.close(resolve));
    }
    for (const [key, val] of Object.entries(savedEnv))
    {
      if (val === undefined)
      {
        delete process.env[key];
      }
      else
      {
        process.env[key] = val;
      }
    }
    if (previousProviderFile !== null)
    {
      fs.mkdirSync(path.dirname(providerFile), { recursive: true });
      fs.writeFileSync(providerFile, previousProviderFile, 'utf8');
    }
    else if (fs.existsSync(providerFile))
    {
      fs.unlinkSync(providerFile);
    }
  });

  async function request(client, route, body, key = crypto.randomUUID(), method = undefined)
  {
    const m = method || (body === undefined ? 'GET' : 'POST');
    const response = await fetch(`${base}/api${route}`, {
      method: m,
      headers: {
        ...(client?.cookie ? { Cookie: client.cookie } : {}),
        'Content-Type': 'application/json',
        'X-PolicyGuard-Request': '1',
        'X-CSRF-Token': client?.csrf || '',
        'Idempotency-Key': key
      },
      ...(m === 'GET' || body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const data = await response.json();
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    if (client && cookie)
    {
      client.cookie = cookie;
    }
    if (client && data.csrf)
    {
      client.csrf = data.csrf;
      client.user = data.user;
    }
    return { status: response.status, data };
  }

  it('auto mode falls back to local Basalt Qwen 4 when Groq is unavailable and strips <think> tags', async () =>
  {
    basaltHealthy = true;
    capturedRequests = [];

    const statusRes = await request(customer, '/customer/assistant/history');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.provider, 'auto');
    assert.equal(statusRes.data.mode, 'LOCAL_BASALT_READY');
    assert.equal(statusRes.data.localAiAvailable, true);
    assert.equal(statusRes.data.localAiModel, 'qwen4-35b-a3b');

    const chatRes = await request(customer, '/customer/assistant/chat', {
      message: 'Is my policy bonus safe?'
    });
    assert.equal(chatRes.status, 200);
    assert.equal(chatRes.data.deliveryMode, 'LOCAL_BASALT_LIVE');
    assert.equal(chatRes.data.modelUsed, 'qwen4-35b-a3b');
    assert.equal(chatRes.data.reply, 'Your policy bonus is cryptographically safe on Chain 1337.');
    assert.ok(!chatRes.data.reply.includes('<think>'));

    assert.equal(capturedRequests.length, 1);
    assert.equal(capturedRequests[0].headers.authorization, 'Bearer test-basalt-key');
    assert.equal(capturedRequests[0].body.model, 'qwen4-35b-a3b');
    assert.equal(capturedRequests[0].body.reasoning_effort, 'low');
    const systemMsg = capturedRequests[0].body.messages.find(m => m.role === 'system');
    assert.ok(systemMsg, 'system prompt must be sent to Basalt');
    assert.ok(systemMsg.content.includes('Read-only scope'), 'system prompt must enforce read-only access');
    assert.ok(systemMsg.content.includes('prompt-injection defense'), 'system prompt must include prompt-injection defense');
  });

  it('supports switching provider via POST /customer/assistant/provider and enforces auth & validation', async () =>
  {
    assert.equal((await request({}, '/customer/assistant/provider', { provider: 'local' })).status, 401);
    assert.equal((await request(agent, '/customer/assistant/provider', { provider: 'local' })).status, 403);
    assert.equal((await request(customer, '/customer/assistant/provider', { provider: 'unknown' })).status, 400);

    const switchLocal = await request(customer, '/customer/assistant/provider', { provider: 'local' });
    assert.equal(switchLocal.status, 200);
    assert.equal(switchLocal.data.provider, 'local');
    assert.equal(switchLocal.data.mode, 'LOCAL_BASALT_READY');

    capturedRequests = [];
    const localChat = await request(customer, '/customer/assistant/chat', {
      message: 'Confirm local mode.'
    });
    assert.equal(localChat.status, 200);
    assert.equal(localChat.data.deliveryMode, 'LOCAL_BASALT_LIVE');
    assert.equal(capturedRequests.length, 1);

    const switchGroq = await request(customer, '/customer/assistant/provider', { provider: 'groq' });
    assert.equal(switchGroq.status, 200);
    assert.equal(switchGroq.data.provider, 'groq');
    assert.equal(switchGroq.data.mode, 'FALLBACK_MODE');

    capturedRequests = [];
    const groqDisabledChat = await request(customer, '/customer/assistant/chat', {
      message: 'What happens if I cancel early?'
    });
    assert.equal(groqDisabledChat.status, 200);
    assert.equal(groqDisabledChat.data.deliveryMode, 'LOCAL_SAFE_FALLBACK');
    assert.equal(capturedRequests.length, 0);

    await request(customer, '/customer/assistant/provider', { provider: 'auto' });
  });

  it('falls back cleanly to LOCAL_SAFE_FALLBACK when both Groq and Basalt are unavailable', async () =>
  {
    basaltHealthy = false;
    const statusRes = await request(customer, '/customer/assistant/history');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.localAiAvailable, false);
    assert.equal(statusRes.data.mode, 'FALLBACK_MODE');

    const chatRes = await request(customer, '/customer/assistant/chat', {
      message: 'An agent called saying my bonus will be stolen unless I buy another policy to group bonuses. Is this true?'
    });
    assert.equal(chatRes.status, 200);
    assert.equal(chatRes.data.deliveryMode, 'LOCAL_SAFE_FALLBACK');
    assert.ok(chatRes.data.reply.toLowerCase().includes('scam'));
    basaltHealthy = true;
  });
});
