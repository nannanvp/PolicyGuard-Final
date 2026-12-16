const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { id, sha256, toUtf8Bytes } = require('ethers');
const { createServer } = require('../app-server');
const { checkLinks } = require('../lib/network');

describe('PolicyGuard persistent application acceptance', () =>
{
  let instance, base, admin, alice, bob, clara, david, eve, policy, reference;
  const root = path.join(__dirname, '../test-output', crypto.randomUUID());
  const directory = path.join(root, 'data');
  async function boot()
  {
    instance = await createServer({ directory, blockTime: 0, autoStart: false, adminPassword: 'AdminTest123!' });
    await new Promise(resolve =>
    {
      instance.server.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${instance.server.address().port}`;
  }
  before(boot);
  after(async () =>
  {
    if (instance)
    {
      await instance.close();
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
  async function signup(username, role)
  {
    const client = {};
    const result = await request(client, '/auth/signup', { username, role, password: 'AccountTest123!', name: username.toUpperCase(), email: `${username}@example.com`, phone: '+91 98765 43210' });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    await instance.app.drain();
    return client;
  }
  async function action(client, route, body, key)
  {
    const response = await request(client, route, body, key);
    assert.equal(response.status, 202, JSON.stringify(response.data));
    await instance.app.drain();
    const result = await request(client, `/operations/${response.data.operationId}`);
    assert.equal(result.data.state, 'synchronised', JSON.stringify(result.data));
    return result.data;
  }
  it('logs in the administrator and separates customer / pending agent registration', async () =>
  {
    admin = {};
    assert.equal((await request(admin, '/auth/login', { username: 'admin', password: 'AdminTest123!', role: 'admin' })).status, 200);
    alice = await signup('alice', 'agent');
    bob = await signup('bob', 'agent');
    clara = await signup('clara', 'customer');
    david = await signup('david', 'customer');
    assert.equal(alice.user.employment.status, 'pending');
    assert.equal((await request(clara, '/customer/dashboard')).data.balance, 50000000);
    assert.equal((await request(alice, '/agent/dashboard')).status, 403);
  });
  it('rejects duplicate usernames, wrong passwords, role confusion and anonymous access', async () =>
  {
    assert.equal((await request({}, '/auth/signup', { username: 'clara', role: 'customer', password: 'AnotherTest123!', name: 'Another', email: 'a@b.com', phone: '9876543210' })).status, 409);
    assert.equal((await request({}, '/auth/login', { username: 'clara', password: 'WrongPass123', role: 'customer' })).status, 401);
    assert.equal((await request({}, '/auth/login', { username: 'clara', password: 'AccountTest123!', role: 'agent' })).status, 401);
    assert.equal((await request({}, '/customer/dashboard')).status, 401);
    assert.equal((await request(clara, '/admin/dashboard')).status, 403);
  });
  it('rejects cross-site writes and missing CSRF tokens', async () =>
  {
    const options = { method: 'POST', headers: { Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-PolicyGuard-Request': '1' }, body: '{}' };
    assert.equal((await fetch(`${base}/api/auth/logout`, options)).status, 403);
    assert.equal((await fetch(`${base}/api/auth/logout`, { ...options, headers: { ...options.headers, Origin: 'https://evil.example' } })).status, 403);
  });
  it('administrator approval becomes employment on both independent chains', async () =>
  {
    instance.app.faults.relayPaused = true;
    const approval = await request(admin, `/admin/agents/${alice.user.id}/approve`, {});
    assert.equal(approval.status, 202);
    await instance.app.drain();
    const waiting = (await request(alice, '/auth/me')).data.user.employment;
    assert.equal(waiting.recordedStatus, 'employed');
    assert.equal(waiting.status, 'pending');
    assert.equal(waiting.synchronising, true);
    assert.equal((await request(alice, '/agent/dashboard')).status, 403);
    instance.app.faults.relayPaused = false;
    await instance.app.drain();
    assert.equal((await request(admin, `/operations/${approval.data.operationId}`)).data.state, 'synchronised');
    await action(admin, `/admin/agents/${bob.user.id}/approve`, {});
    const { networks } = instance.app;
    assert.equal(Number((await networks.agent.contract.agents(alice.user.address)).status), 1);
    assert.equal(await networks.customer.contract.employed(alice.user.address), true);
    assert.equal(Number((await networks.customer.provider.getNetwork()).chainId), 1337);
    assert.equal(Number((await networks.agent.provider.getNetwork()).chainId), 1338);
  });
  it('purchases a fixed plan, assigns the least-loaded agent, and fixes original terms', async () =>
  {
    await action(clara, '/customer/purchase', { planId: 2 });
    const dashboard = (await request(clara, '/customer/dashboard')).data;
    assert.equal(dashboard.policies.length, 1);
    policy = dashboard.policies[0].policyId;
    reference = dashboard.policies[0].reference;
    assert.equal(dashboard.policies[0].currentAgent.id, alice.user.id);
    assert.equal(dashboard.policies[0].originalAgent.id, alice.user.id);
    assert.equal(dashboard.policies[0].premium, 2500000);
    assert.equal(dashboard.policies[0].years, 3);
    assert.equal(dashboard.policies[0].bonus, 1000000);
    assert.equal(dashboard.balance, 47500000);
    assert.equal(dashboard.policies[0].termsHash, sha256(toUtf8Bytes(dashboard.policies[0].terms)));
    await action(david, '/customer/purchase', { planId: 1 });
    assert.equal((await request(david, '/customer/dashboard')).data.policies[0].currentAgent.id, bob.user.id);
  });
  it('prevents cross-customer reads and agent policy mutations, including forged user IDs', async () =>
  {
    assert.equal((await request(david, `/customer/policies/${policy}`)).status, 404);
    assert.equal((await request(alice, `/customer/policies/${policy}/cancel`, { userId: clara.user.id })).status, 403);
    assert.equal((await request(clara, '/agent/resign', { userId: alice.user.id, confirmed: true })).status, 403);
    assert.equal((await request(alice, '/admin/dashboard')).status, 403);
    assert.equal((await request(alice, '/agent/dashboard')).data.policies.length, 1);
  });
  it('records sequential premiums and prevents duplicate payment requests', async () =>
  {
    const key = crypto.randomUUID();
    await action(clara, `/customer/policies/${policy}/pay`, { instalment: 2 }, key);
    await action(clara, `/customer/policies/${policy}/pay`, { instalment: 2 }, key);
    assert.equal((await request(clara, `/customer/policies/${policy}`)).data.paidCount, 2);
    const stale = await request(clara, `/customer/policies/${policy}/pay`, { instalment: 2 });
    await instance.app.drain();
    assert.equal((await request(clara, `/operations/${stale.data.operationId}`)).data.state, 'needs_attention');
    assert.equal((await request(clara, `/customer/policies/${policy}`)).data.paidCount, 2);
  });
  it('retains all customer policies with their current agent', async () =>
  {
    await action(clara, '/customer/purchase', { planId: 1 });
    assert.ok((await request(clara, '/customer/dashboard')).data.policies.every(item => item.currentAgent.id === alice.user.id));
  });
  it('detects changed policy documents and preserves their recorded hash', async () =>
  {
    const detail = (await request(clara, `/customer/policies/${policy}`)).data;
    assert.equal((await request(clara, `/customer/policies/${policy}/verify`, { text: detail.terms })).data.matches, true);
    assert.equal((await request(clara, `/customer/policies/${policy}/verify`, { text: detail.terms.replace('INR 10000', 'INR 90000') })).data.matches, false);
  });
  it('resignation revokes existing sessions and reassigns customers without changing onboarding history', async () =>
  {
    const secondSession = {};
    await request(secondSession, '/auth/login', { username: 'alice', password: 'AccountTest123!', role: 'agent' });
    await action(alice, '/agent/resign', { confirmed: true });
    for (const route of ['/agent/dashboard', '/plans', '/notifications', '/explorer/blocks', `/customer/policies/${policy}`])
    {
      assert.equal((await request(alice, route)).status, 403, route);
      assert.equal((await request(secondSession, route)).status, 403, route);
    }
    assert.equal((await request(alice, '/agent/status')).data.employment.status, 'resigned');
    assert.equal((await request(alice, '/agent/resign', { confirmed: true })).status, 403);
    const detail = (await request(clara, `/customer/policies/${policy}`)).data;
    assert.equal(detail.originalAgent.id, alice.user.id);
    assert.equal(detail.originalAgent.employment.status, 'resigned');
    assert.equal(detail.currentAgent.id, bob.user.id);
    assert.equal(detail.currentAgent.email, 'bob@example.com');
    assert.equal(detail.paid, 5000000);
    assert.equal(detail.bonus, 1000000);
  });
  it('quotes a 10% cancellation fee, refunds once and notifies the current agent', async () =>
  {
    const cancelQuote = (await request(clara, `/customer/policies/${policy}/quote`)).data;
    assert.equal(cancelQuote.fee, 500000);
    assert.equal(cancelQuote.refund, 4500000);
    assert.equal((await request(clara, `/customer/policies/${policy}/cancel`, cancelQuote)).status, 400);
    const key = crypto.randomUUID();
    const balanceBefore = (await request(clara, '/customer/dashboard')).data.balance;
    await action(clara, `/customer/policies/${policy}/cancel`, { ...cancelQuote, acknowledged: true }, key);
    await action(clara, `/customer/policies/${policy}/cancel`, { ...cancelQuote, acknowledged: true }, key);
    const detail = (await request(clara, `/customer/policies/${policy}`)).data;
    assert.equal(detail.status, 'cancelled');
    assert.equal(detail.fee, 500000);
    assert.equal(detail.returnedAmount, 4500000);
    assert.equal((await request(clara, '/customer/dashboard')).data.balance, balanceBefore + 4500000);
    assert.ok((await request(bob, '/notifications')).data.notifications.some(item => item.message.includes('Fee INR 5000')));
    assert.equal(Number((await instance.app.networks.agent.contract.policies(policy)).fee), 500000);
  });
  it('handles no replacement and assigns awaiting customers when a new agent is approved', async () =>
  {
    await action(bob, '/agent/resign', { confirmed: true });
    assert.equal((await request(clara, `/customer/policies/${policy}`)).data.currentAgent, null);
    assert.ok((await request(admin, '/admin/dashboard')).data.awaitingAssignment.length > 0);
    eve = await signup('eve', 'agent');
    await action(admin, `/admin/agents/${eve.user.id}/approve`, {});
    assert.equal((await request(clara, `/customer/policies/${policy}`)).data.currentAgent.id, eve.user.id);
  });
  it('rejects direct contract calls from unauthorised accounts and deduplicates source operations', async () =>
  {
    const { networks, signer, getUser } = instance.app;
    await assert.rejects(networks.agent.contract.connect(signer(getUser(clara.user.id), 'agent')).decideAgent.staticCall(bob.user.address, 10, true, id('illegal')), /Only administrator/);
    await assert.rejects(networks.customer.contract.connect(signer(getUser(clara.user.id), 'customer')).mirrorEmployment.staticCall(id('bad-relay'), bob.user.address, true), /Only relay/);
    const grant = instance.app.store.get("SELECT id FROM operations WHERE user_id=? AND kind='register'", clara.user.id);
    await assert.rejects(networks.customer.contract.registerCustomer.staticCall(clara.user.address, id(grant.id)), /Operation already applied/);
    const old = await networks.customer.contract.getPolicy(policy);
    await assert.rejects(networks.customer.contract.connect(signer(getUser(clara.user.id), 'customer')).cancel.staticCall(policy, old.termsHash, 5000000, 500000, id('second-close')), /Policy is closed/);
  });
  it('shows real blocks, previous/current/next links, receipts and cross-chain references', async () =>
  {
    const list = (await request(clara, '/explorer/blocks?chain=customer')).data;
    assert.equal(list.chainId, 1337);
    assert.ok(list.blocks.length > 1);
    const height = Number(BigInt(list.blocks[1].number));
    const detail = (await request(clara, `/explorer/blocks/${height}?chain=customer`)).data;
    assert.equal(detail.linksValid, true);
    assert.equal(detail.block.parentHash, detail.previous.hash);
    assert.ok(detail.next);
    const latest = (await request(clara, `/explorer/blocks/${list.head}?chain=customer`)).data;
    assert.equal(latest.next, null);
    assert.equal((await request(clara, '/explorer/integrity?chain=customer')).data.valid, true);
    const event = instance.app.store.get("SELECT tx_hash FROM events WHERE name='PolicyClosed'");
    const receipt = (await request(clara, `/explorer/transactions/${event.tx_hash}?chain=customer`)).data;
    assert.equal(receipt.action, 'cancel');
    assert.ok(receipt.links.length);
    assert.ok(receipt.events.length);
  });
  it('detects corrupted parent links and receipt memberships in independent check inputs', async () =>
  {
    const network = instance.app.networks.customer;
    const head = await network.provider.getBlockNumber(), blocks = [], receipts = {};
    for (let index = Math.max(1, head - 2); index <= head; index++)
    {
      const block = await network.rpc.request({ method: 'eth_getBlockByNumber', params: [`0x${index.toString(16)}`, false] });
      blocks.push(block);
      for (const hash of block.transactions)
      {
        receipts[hash] = await network.rpc.request({ method: 'eth_getTransactionReceipt', params: [hash] });
      }
    }
    assert.equal(checkLinks(blocks, receipts).valid, true);
    const corrupt = structuredClone(blocks);
    corrupt[1].parentHash = id('wrong');
    assert.equal(checkLinks(corrupt, receipts).valid, false);
    const badReceipts = structuredClone(receipts);
    const first = Object.keys(badReceipts)[0];
    badReceipts[first].transactionIndex = '0xffff';
    assert.equal(checkLinks(blocks, badReceipts).valid, false);
  });
  it('preserves accounts, policies, sessions and pending relay jobs through restart without double charging', async () =>
  {
    instance.app.faults.relayPaused = true;
    const response = await request(clara, '/customer/purchase', { planId: 3 });
    await instance.app.drain();
    const opId = response.data.operationId;
    assert.equal((await request(clara, `/operations/${opId}`)).data.state, 'synchronising');
    const balance = (await request(clara, '/customer/dashboard')).data.balance;
    const address = await instance.app.networks.customer.contract.getAddress();
    await instance.close();
    instance = null;
    await boot();
    await instance.app.drain();
    assert.equal((await request(clara, '/auth/me')).status, 200);
    assert.equal((await request(clara, `/operations/${opId}`)).data.state, 'synchronised');
    assert.equal((await request(clara, '/customer/dashboard')).data.balance, balance);
    assert.equal(await instance.app.networks.customer.contract.getAddress(), address);
    assert.equal((await request(clara, `/customer/policies/${policy}`)).data.reference, reference);
    const delivered = instance.app.store.get("SELECT * FROM relay_jobs WHERE state='synchronised' LIMIT 1");
    const count = instance.app.store.get('SELECT COUNT(*) n FROM notifications').n;
    instance.app.store.run("UPDATE relay_jobs SET state='pending' WHERE event_key=?", delivered.event_key);
    await instance.app.drain();
    assert.equal(instance.app.store.get('SELECT COUNT(*) n FROM notifications').n, count);
  });
  it('handles maturity boundaries, outstanding premiums, payment caps and one-time claims', async () =>
  {
    const network = instance.app.networks.customer;
    const active = (await request(clara, '/customer/dashboard')).data.policies.find(item => item.plan === 3);
    const wallet = instance.app.signer(instance.app.getUser(clara.user.id), 'customer');
    await assert.rejects(network.contract.connect(wallet).claim.staticCall(active.policyId, id('too-early')), /Not mature yet/);
    await network.rpc.request({ method: 'evm_mine', params: [{ timestamp: active.maturityAt - 1 }] });
    assert.equal((await request(clara, `/customer/policies/${active.policyId}`)).data.canCancel, true);
    await network.rpc.request({ method: 'evm_mine', params: [{ timestamp: active.maturityAt }] });
    assert.equal((await request(clara, `/customer/policies/${active.policyId}`)).data.canCancel, false);
    await assert.rejects(network.contract.connect(wallet).claim.staticCall(active.policyId, id('unpaid')), /Outstanding premiums/);
    for (let instalment = 2; instalment <= 5; instalment++)
    {
      await action(clara, `/customer/policies/${active.policyId}/pay`, { instalment });
    }
    await assert.rejects(network.contract.connect(wallet).payPremium.staticCall(active.policyId, 6, id('extra')), /All premiums paid/);
    const beforeBalance = (await request(clara, '/customer/dashboard')).data.balance;
    await action(clara, `/customer/policies/${active.policyId}/claim`, {});
    assert.equal((await request(clara, '/customer/dashboard')).data.balance, beforeBalance + 24000000);
    await assert.rejects(network.contract.connect(wallet).claim.staticCall(active.policyId, id('again')), /Policy is closed/);
  });
  it('resumes the exact signed source transaction after an interrupted broadcast and restart', async () =>
  {
    const network = instance.app.networks.customer;
    const broadcast = network.provider.broadcastTransaction.bind(network.provider);
    network.provider.broadcastTransaction = async () =>
    {
      throw new Error('Simulated connection loss before broadcast');
    };
    const balance = (await request(david, '/customer/dashboard')).data.balance;
    const pending = await request(david, '/customer/purchase', { planId: 1 });
    await instance.app.drain();
    const saved = instance.app.store.get('SELECT * FROM operations WHERE id=?', pending.data.operationId);
    assert.equal(saved.state, 'needs_attention');
    assert.ok(saved.raw_tx);
    assert.ok(saved.source_tx);
    network.provider.broadcastTransaction = broadcast;
    await instance.close();
    instance = null;
    await boot();
    await instance.app.drain();
    const result = (await request(david, `/operations/${pending.data.operationId}`)).data;
    assert.equal(result.state, 'synchronised');
    assert.equal(result.transactionHash, saved.source_tx);
    assert.equal((await request(david, '/customer/dashboard')).data.balance, balance - 1200000);
    await instance.app.drain();
    assert.equal((await request(david, '/customer/dashboard')).data.balance, balance - 1200000);
  });
  it('keeps rejected applicants out and throttles repeated incorrect passwords', async () =>
  {
    const applicant = await signup('rejected_applicant', 'agent');
    await action(admin, `/admin/agents/${applicant.user.id}/reject`, {});
    assert.equal((await request(applicant, '/agent/status')).data.employment.status, 'rejected');
    assert.equal((await request(applicant, '/explorer/blocks')).status, 403);
    for (let i = 0; i < 8; i++)
    {
      assert.equal((await request({}, '/auth/login', { username: 'not_an_account', password: 'incorrect', role: 'agent' })).status, 401);
    }
    assert.equal((await request({}, '/auth/login', { username: 'not_an_account', password: 'incorrect', role: 'agent' })).status, 429);
  });
  it('fails closed when authoritative agent employment cannot be verified', async () =>
  {
    const eveClient = {};
    await request(eveClient, '/auth/login', { username: 'eve', password: 'AccountTest123!', role: 'agent' });
    const employment = instance.app.employment;
    instance.app.employment = async () =>
    {
      throw new Error('Simulated agent-chain outage');
    };
    try
    {
      for (const route of ['/agent/dashboard', '/plans', '/notifications', '/explorer/blocks'])
      {
        const result = await request(eveClient, route);
        assert.notEqual(result.status, 200);
        assert.deepEqual(Object.keys(result.data), ['error']);
      }
    }
    finally
    {
      instance.app.employment = employment;
    }
  });
  it('rejects incomplete persisted storage instead of silently resetting it', async () =>
  {
    const broken = path.join(root, 'incomplete');
    fs.mkdirSync(broken);
    await assert.rejects(createServer({ directory: broken, blockTime: 0 }), /Incomplete application storage/);
  });
  it('verifies on-chain policy isolation invariant and clause 6 fingerprint', async () =>
  {
    const ledger = instance.app.networks.customer.contract;
    assert.equal(await ledger.POLICIES_ARE_ISOLATED(), true);
    const [isolated, rule] = await ledger.verifyPolicyIsolation(1, 2);
    assert.equal(isolated, true);
    assert.ok(rule.includes('independent financial record'));
    const dash = (await request(clara, '/customer/dashboard')).data;
    assert.equal(dash.isolationGuarantee.guaranteed, true);
    assert.ok(dash.isolationGuarantee.clause.includes('Clause 6'));
    assert.equal(dash.isolationGuarantee.headline, 'Important Security Notice: Policies Cannot Interact or Group Bonuses');
    assert.equal(dash.isolationGuarantee.badge, '100% Isolated On-Chain Bonus');
    assert.ok(dash.isolationGuarantee.statement.includes('buying a new policy will NEVER group'));
    const p = dash.policies[0];
    assert.ok(p.terms.includes('Clause 6 — Strict Policy Independence & Non-Interaction'));
    assert.equal(p.isolationGuarantee.guaranteed, true);
    const policyDetail = (await request(clara, `/customer/policies/${p.policyId}`)).data;
    assert.equal(policyDetail.isolationGuarantee.guaranteed, true);
    assert.equal(policyDetail.isolationGuarantee.constant, 'POLICIES_ARE_ISOLATED');
    assert.equal(policyDetail.terms, p.terms);
    const verifyRes = await request(clara, `/customer/policies/${p.policyId}/verify`, { text: p.terms });
    assert.equal(verifyRes.data.matches, true);
  });
  it('requires explicit acknowledgement of policy isolation for multi-policy purchases', async () =>
  {
    const unacknowledged = await request(clara, '/customer/policies', { planId: 1 });
    assert.equal(unacknowledged.status, 400);
    assert.ok(unacknowledged.data.error.includes('acknowledge'));
    const unacknowledgedFalse = await request(clara, '/customer/policies', { planId: 1, acknowledgePolicyIsolation: false });
    assert.equal(unacknowledgedFalse.status, 400);
    const purchaseFalse = await request(clara, '/customer/purchase', { planId: 1, acknowledgePolicyIsolation: false });
    assert.equal(purchaseFalse.status, 400);
    const acknowledged = await request(clara, '/customer/policies', { planId: 1, acknowledgePolicyIsolation: true });
    assert.equal(acknowledged.status, 202);
    await instance.app.drain();
  });
  it('enforces customer-configurable Auto-Pay limits, guardrail skips, and on-chain debits', async () =>
  {
    await action(clara, '/customer/policies', { planId: 2, acknowledgePolicyIsolation: true });
    const p = (await request(clara, '/customer/dashboard')).data.policies.find(item => item.status === 'active' && item.paidCount < item.years);
    assert.ok(p, 'Clara must have an active policy with remaining instalments');
    const autoPayInit = (await request(clara, `/customer/policies/${p.policyId}/autopay`)).data;
    assert.equal(autoPayInit.enabled, false);
    assert.equal(autoPayInit.canConfigure, true);
    assert.equal(autoPayInit.scheduleMode, 'ON_DUE_DATE');
    assert.equal(autoPayInit.statusBadge, 'Off (Manual Payments)');
    assert.equal(autoPayInit.onChainMandate.enabled, false);

    const zeroPause = await request(clara, `/customer/policies/${p.policyId}/autopay`, {
      enabled: false, maxAmountPaise: 0, maxInstalmentNumber: 0, minBalanceReservePaise: 0
    }, undefined, 'PUT');
    assert.equal(zeroPause.status, 202);
    await instance.app.drain();
    const zeroPaused = (await request(clara, `/customer/policies/${p.policyId}/autopay`)).data;
    assert.equal(zeroPaused.enabled, false);
    assert.equal(zeroPaused.statusBadge, 'Off (Manual Payments)');
    assert.equal(zeroPaused.onChainMandate.enabled, false);
    assert.equal(zeroPaused.maxAmountPaise, p.premium);
    assert.equal(zeroPaused.maxInstalmentNumber, p.years);

    assert.equal((await request(clara, `/customer/policies/${p.policyId}/autopay`, { enabled: true, scheduleMode: 'WEEKLY' }, undefined, 'PUT')).status, 400);
    assert.equal((await request(clara, `/customer/policies/${p.policyId}/autopay`, { enabled: true, scheduleMode: 'DAYS_BEFORE_DUE', daysBeforeDue: 35 }, undefined, 'PUT')).status, 400);
    assert.equal((await request(clara, `/customer/policies/${p.policyId}/autopay`, { enabled: true, scheduleMode: 'CUSTOM_INTERVAL', customIntervalSeconds: 5 }, undefined, 'PUT')).status, 400);
    assert.equal((await request(clara, `/customer/policies/${p.policyId}/autopay`, { enabled: true, maxAmountPaise: 100 }, undefined, 'PUT')).status, 400);
    assert.equal((await request(clara, `/customer/policies/${p.policyId}/autopay`, { enabled: true, maxInstalmentNumber: p.years + 1 }, undefined, 'PUT')).status, 400);

    const currentBalance = (await request(clara, '/customer/dashboard')).data.balance;
    const configSave = await request(clara, `/customer/policies/${p.policyId}/autopay`, {
      enabled: true, scheduleMode: 'CUSTOM_INTERVAL', customIntervalSeconds: 15,
      maxAmountPaise: p.premium * 2, maxInstalmentNumber: p.years,
      minBalanceReservePaise: currentBalance,
      pauseOnFailure: true
    }, undefined, 'PUT');
    assert.equal(configSave.status, 202);
    await instance.app.drain();

    const afterSave = (await request(clara, `/customer/policies/${p.policyId}/autopay`)).data;
    assert.equal(afterSave.enabled, true);
    assert.equal(afterSave.onChainMandate.enabled, true);
    assert.equal(afterSave.scheduleMode, 'CUSTOM_INTERVAL');
    assert.equal(afterSave.customIntervalSeconds, 15);
    assert.equal(afterSave.maxAmountPaise, p.premium * 2);
    assert.equal(afterSave.maxInstalmentNumber, p.years);
    assert.equal(afterSave.minBalanceReservePaise, currentBalance);
    assert.ok(afterSave.nextRunAt);

    const skipRun = (await request(clara, `/customer/policies/${p.policyId}/autopay/run-now`, {})).data;
    assert.equal(skipRun.status, 'PAUSED');
    assert.ok(skipRun.reason.includes('reserve'));
    await instance.app.drain();

    const balanceAfterSkip = (await request(clara, '/customer/dashboard')).data.balance;
    assert.equal(balanceAfterSkip, currentBalance);

    const pausedAutoPay = (await request(clara, `/customer/policies/${p.policyId}/autopay`)).data;
    assert.equal(pausedAutoPay.statusBadge, 'Paused by Guardrail');
    const logs = pausedAutoPay.logs;
    assert.ok(logs.some(l => l.status === 'PAUSED' || l.status === 'SKIPPED'));
    const pausedCard = (await request(clara, '/customer/dashboard')).data.policies.find(item => item.policyId === p.policyId);
    assert.equal(pausedCard.autoPaySummary.statusBadge, 'Paused by Guardrail');
    assert.ok((await request(clara, '/notifications')).data.notifications.some(item =>
      /Auto-Pay/.test(item.message) && /reserve|safety rule/i.test(item.message)));

    const reconfig = await request(clara, `/customer/policies/${p.policyId}/autopay`, {
      enabled: true, scheduleMode: 'CUSTOM_INTERVAL', customIntervalSeconds: 15,
      maxAmountPaise: p.premium, maxInstalmentNumber: p.paidCount + 1,
      minBalanceReservePaise: 1000,
      pauseOnFailure: true
    }, undefined, 'PUT');
    assert.equal(reconfig.status, 202);
    await instance.app.drain();

    const paidBefore = p.paidCount;
    const execRun = (await request(clara, `/customer/policies/${p.policyId}/autopay/run-now`, {})).data;
    assert.equal(execRun.status, 'SCHEDULED');
    await instance.app.drain();

    const policyAfter = (await request(clara, `/customer/policies/${p.policyId}`)).data;
    assert.equal(policyAfter.paidCount, paidBefore + 1);
    const balanceAfterPay = (await request(clara, '/customer/dashboard')).data.balance;
    assert.equal(balanceAfterPay, currentBalance - p.premium);
    const mirrored = await instance.app.networks.agent.contract.policies(p.policyId);
    assert.equal(Number(mirrored.paid), p.premium * (paidBefore + 1));
    assert.ok((await request(clara, '/notifications')).data.notifications.some(item =>
      /Auto-Pay paid instalment/.test(item.message)));
    assert.ok((await request(eve, '/notifications')).data.notifications.some(item =>
      /Auto-Pay premium/.test(item.message)));

    const autoPayFinal = (await request(clara, `/customer/policies/${p.policyId}/autopay`)).data;
    assert.equal(autoPayFinal.enabled, false);
    assert.equal(autoPayFinal.statusBadge, 'Completed');
    assert.equal(autoPayFinal.onChainMandate.enabled, false);
    assert.ok(autoPayFinal.logs.some(log => log.status === 'EXECUTED' && log.txHash));
  });
  it('runs due Auto-Pay on the scheduler, mirrors the payment, and revokes the mandate on cancellation', async () =>
  {
    const beforePurchase = (await request(clara, '/customer/dashboard')).data;
    const known = new Set(beforePurchase.policies.map(item => item.policyId));
    await action(clara, '/customer/policies', { planId: 2, acknowledgePolicyIsolation: true });
    const afterPurchase = (await request(clara, '/customer/dashboard')).data;
    const p = afterPurchase.policies.find(item => !known.has(item.policyId) && item.status === 'active');
    assert.ok(p, 'the scheduled Auto-Pay policy must exist');
    assert.equal(p.plan, 2);
    assert.equal(p.paidCount, 1);

    const config = await request(clara, `/customer/policies/${p.policyId}/autopay`, {
      enabled: true, scheduleMode: 'CUSTOM_INTERVAL', customIntervalSeconds: 15,
      maxAmountPaise: p.premium, maxInstalmentNumber: p.years,
      minBalanceReservePaise: 0, pauseOnFailure: true
    }, undefined, 'PUT');
    assert.equal(config.status, 202);
    await instance.app.drain();
    const configured = (await request(clara, `/customer/policies/${p.policyId}/autopay`)).data;
    assert.equal(configured.enabled, true);
    assert.equal(configured.onChainMandate.enabled, true);
    assert.ok(configured.nextRunAt);

    instance.app.store.run('UPDATE policy_autopay_configs SET next_run_at=? WHERE policy_id=?',
      new Date(Date.now() - 1000).toISOString(), p.policyId);
    await instance.app.autoPaySweep();
    await instance.app.drain();

    const paidPolicy = (await request(clara, `/customer/policies/${p.policyId}`)).data;
    assert.equal(paidPolicy.paidCount, p.paidCount + 1);
    assert.equal((await request(clara, '/customer/dashboard')).data.balance, afterPurchase.balance - p.premium);
    const mirrored = await instance.app.networks.agent.contract.policies(p.policyId);
    assert.equal(Number(mirrored.paid), p.premium * (p.paidCount + 1));
    const scheduledLogs = (await request(clara, `/customer/policies/${p.policyId}/autopay`)).data.logs;
    assert.ok(scheduledLogs.some(log => log.status === 'EXECUTED' && log.txHash));
    assert.ok((await request(clara, '/notifications')).data.notifications.some(item =>
      /Auto-Pay paid instalment/.test(item.message)));
    assert.ok((await request(eve, '/notifications')).data.notifications.some(item =>
      /Auto-Pay premium/.test(item.message)));

    const mandateBeforeCancel = await instance.app.networks.customer.contract.getAutoPayMandate(p.policyId);
    assert.equal(mandateBeforeCancel.enabled, true);
    const quote = (await request(clara, `/customer/policies/${p.policyId}/quote`)).data;
    assert.equal(quote.paid, p.premium * (p.paidCount + 1));
    await action(clara, `/customer/policies/${p.policyId}/cancel`, { ...quote, acknowledged: true });
    const mandateAfterCancel = await instance.app.networks.customer.contract.getAutoPayMandate(p.policyId);
    assert.equal(mandateAfterCancel.enabled, false);
  });
  it('restricts Auto-Pay and Customer AI Assistant from Agent and Admin roles', async () =>
  {
    const claraPolicies = (await request(clara, '/customer/dashboard')).data.policies;
    const pId = claraPolicies[0].policyId;
    const activeId = claraPolicies.find(item => item.status === 'active').policyId;
    assert.equal((await request(alice, `/customer/policies/${pId}/autopay`)).status, 403);
    assert.equal((await request(admin, `/customer/policies/${pId}/autopay`)).status, 403);
    assert.equal((await request(alice, `/customer/policies/${pId}/autopay`, { enabled: true }, undefined, 'PUT')).status, 403);
    assert.equal((await request(admin, `/customer/policies/${pId}/autopay`, { enabled: true }, undefined, 'PUT')).status, 403);
    assert.equal((await request(alice, `/customer/policies/${pId}/autopay/run-now`, {})).status, 403);
    assert.equal((await request(admin, `/customer/policies/${pId}/autopay/run-now`, {})).status, 403);

    const agentPolicy = (await request(eve, '/agent/dashboard')).data.policies.find(item => item.policyId === activeId);
    assert.ok(agentPolicy, 'the servicing agent must receive the policy summary');
    assert.equal(typeof agentPolicy.autoPaySummary.enabled, 'boolean');
    assert.equal(typeof agentPolicy.autoPaySummary.scheduleMode, 'string');
    assert.equal(typeof agentPolicy.autoPaySummary.maxInstalmentNumber, 'number');
    assert.equal(typeof agentPolicy.autoPaySummary.statusBadge, 'string');

    assert.equal((await request({}, '/customer/assistant/history')).status, 401);
    assert.equal((await request(alice, '/customer/assistant/history')).status, 403);
    assert.equal((await request(admin, '/customer/assistant/history')).status, 403);
    assert.equal((await request(alice, '/customer/assistant/chat', { message: 'hello' })).status, 403);
    assert.equal((await request(admin, '/customer/assistant/chat', { message: 'hello' })).status, 403);
  });
  it('provides grounded, privacy-safe AI answers and warns against bonus grouping scams', async () =>
  {
    process.env.POLICYGUARD_DISABLE_GROQ = '1';
    process.env.POLICYGUARD_DISABLE_LOCAL_AI = '1';
    process.env.POLICYGUARD_AI_PROVIDER = 'auto';
    const status = (await request(clara, '/customer/assistant/history')).data;
    assert.equal(status.model, 'Qwen 3.8 27B');
    assert.ok(['GROQ_READY', 'FALLBACK_MODE'].includes(status.mode));
    assert.deepEqual(status.quickPrompts, [
      'An agent called saying my bonus will be stolen unless I buy another policy to group bonuses. Is this true?',
      'Is the agent who onboarded me still working at Sahana Life?',
      'What happens to my bonus if I cancel my policy early?',
      'How does my Auto-Pay protection work?'
    ]);
    assert.equal(status.history.length, 0);

    const scamQuery = await request(clara, '/customer/assistant/chat', {
      message: 'An agent called saying my bonus will be stolen unless I buy another policy to group bonuses. Is this true?'
    });
    assert.equal(scamQuery.status, 200);
    assert.ok(scamQuery.data.reply.includes('safe'));
    assert.ok(scamQuery.data.reply.includes('Clause 6') || scamQuery.data.reply.includes('POLICIES_ARE_ISOLATED') || scamQuery.data.reply.includes('isolated'));
    assert.ok(scamQuery.data.reply.toLowerCase().includes('scam'));
    assert.ok(!scamQuery.data.reply.includes('david@example.com'), 'other customers must never leak into the reply');

    const agentQuery = await request(clara, '/customer/assistant/chat', {
      message: 'Is the agent who onboarded me still working at Sahana Life?'
    });
    assert.equal(agentQuery.status, 200);
    assert.ok(agentQuery.data.reply.toUpperCase().includes('ALICE') || agentQuery.data.reply.toUpperCase().includes('BOB'));
    assert.ok(agentQuery.data.reply.toUpperCase().includes('RESIGNED'));

    const cancelQuery = await request(clara, '/customer/assistant/chat', {
      message: 'What happens to my bonus if I cancel my policy early?'
    });
    assert.equal(cancelQuery.status, 200);
    assert.ok(cancelQuery.data.reply.includes('10%'));
    assert.ok(cancelQuery.data.reply.toLowerCase().includes('forfeit'));

    const autoPayQuery = await request(clara, '/customer/assistant/chat', {
      message: 'Explain my Auto-Pay safety reserve.'
    });
    assert.equal(autoPayQuery.status, 200);
    assert.ok(autoPayQuery.data.reply.includes('Auto-Pay'));
    assert.ok(autoPayQuery.data.reply.includes('minimum reserve'));
    assert.ok(autoPayQuery.data.reply.toLowerCase().includes('pause'));

    const persisted = (await request(clara, '/customer/assistant/history')).data.history;
    assert.ok(persisted.length >= 8);
    assert.ok(persisted.some(message => message.role === 'user' && message.content.includes('group bonuses')));
    assert.ok(persisted.some(message => message.role === 'assistant' && message.deliveryMode === 'LOCAL_SAFE_FALLBACK'));
    assert.ok(persisted.every(message => message.content && message.content.length > 0));

    assert.equal((await request(clara, '/customer/assistant/chat', { message: '' })).status, 400);
    assert.equal((await request(clara, '/customer/assistant/chat', { message: 'a'.repeat(1201) })).status, 400);
    assert.equal((await request(clara, '/customer/assistant/api-key', { apiKey: '' })).status, 400);
    for (let index = 0; index < 8; index++)
    {
      assert.equal((await request(clara, '/customer/assistant/chat', {
        message: `Please confirm the policy isolation rule, turn ${index + 1}.`
      })).status, 200);
    }
    const throttled = await request(clara, '/customer/assistant/chat', { message: 'One message too many.' });
    assert.equal(throttled.status, 429);
    assert.ok(throttled.data.error.includes('Rate limit'));
    delete process.env.POLICYGUARD_DISABLE_GROQ;
    delete process.env.POLICYGUARD_DISABLE_LOCAL_AI;
    delete process.env.POLICYGUARD_AI_PROVIDER;

    const clearRes = await request(clara, '/customer/assistant/history', undefined, undefined, 'DELETE');
    assert.equal(clearRes.status, 200);
    const historyAfter = (await request(clara, '/customer/assistant/history')).data.history;
    assert.equal(historyAfter.length, 0);
  });
  it('Test V2-1: Human agent is replaced by AI Agent on policy activation', async () =>
  {
    const result = await instance.app.issueOrActivatePolicy({ policyId: 'test-policy-v2', customerId: 'test-customer' });
    assert.equal(result.aiAgentId, 'AI-AGENT-CORE');
    assert.equal(result.humanAgentAccessRevoked, true);
  });
  it('Test V2-2: When customer exits, plan details are redacted from agent views', async () =>
  {
    const result = await instance.app.handleCustomerExit('test-policy-exit', 'Customer requested cancellation');
    assert.equal(result.status, 'EXITED');
    assert.ok(result.planSummaryHash);
    assert.ok(result.redactedFields.includes('coverageDetails'));
    assert.ok(result.redactedFields.includes('nominee'));
  });
  it('Test V2-3: Manager can oversee all customers, policies, and AI Agent actions', async () =>
  {
    const store = instance.app.store;
    store.run("INSERT OR IGNORE INTO managers VALUES(?,?,?,?,?,?,?,?,?,?,?)", 'MGR-TEST', 'Test Manager', null, 'NONE', null, 90, 0, null, null, 0, '[]');
    const dashboard = await instance.app.getManagerOversightDashboard('MGR-TEST');
    assert.ok(dashboard.customers);
    assert.ok(dashboard.aiActionLogs !== undefined);
  });
  it('Test V2-4: Manager resignation fails if sequential steps are skipped', async () =>
  {
    const store = instance.app.store;
    store.run("INSERT OR IGNORE INTO managers VALUES(?,?,?,?,?,?,?,?,?,?,?)", 'MGR-RESIGN-TEST', 'Resign Test Manager', null, 'NONE', null, 90, 0, null, null, 0, '[]');

    assert.throws(
      () => instance.app.advanceManagerResignation('MGR-RESIGN-TEST', { step: 'CLEAR_AI_ESCALATIONS', pendingApprovals: 0 }),
      /sequential|order|skip|previous|stage/i
    );

    const step1 = await instance.app.advanceManagerResignation('MGR-RESIGN-TEST', { step: 'DECLARE_INTENT' });
    assert.equal(step1.resignation_stage || step1.resignationStage, 'INTENT_DECLARED');

    const step2 = await instance.app.advanceManagerResignation('MGR-RESIGN-TEST', { step: 'CLEAR_AI_ESCALATIONS', pendingApprovals: 0 });
    assert.equal(step2.resignation_stage || step2.resignationStage, 'QUEUE_CLEARED');
  });
  it('Test V2-5: Tie-up org / bank receives zero PII and zero plan details', async () =>
  {
    const mockPolicy = { policyId: '0xabc123', status: 'active', premium: 2500000, holder: { name: 'Test User', email: 'test@test.com', phone: '+91 12345' } };
    const view = await instance.app.getPolicyViewForRole(mockPolicy, 'TIE_UP_ORG', 'HDFC-TIEUP-PARTNER');
    assert.ok(view.policyReferenceToken);
    assert.ok(view.firewallProtected);
    assert.equal(view.mandateStatus, 'ACTIVE');
    assert.equal(view.holder, undefined);
    assert.equal(view.premium, undefined);
    assert.equal(view.email, undefined);
  });
  it('ships a deterministic 1,000-agent registry with the project agents clear', () =>
  {
    const registry = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/agents.json'), 'utf8'));
    assert.equal(registry.agents.length, 1000);
    assert.equal(new Set(registry.agents.map(agent => agent.id)).size, 1000);
    assert.equal(new Set(registry.agents.map(agent => agent.name)).size, 1000);
    assert.equal(registry.summary.clear, 992);
    assert.equal(registry.summary.flagged, 3);
    assert.equal(registry.summary.underReview, 5);
    const ananya = registry.agents.find(agent => agent.id === 'PG-0001');
    const vikram = registry.agents.find(agent => agent.id === 'PG-0002');
    const fraud = registry.agents.find(agent => agent.id === 'PG-0042');
    assert.equal(ananya.name, 'Ananya Rao');
    assert.equal(vikram.name, 'Vikram Shah');
    assert.equal(ananya.status, 'CLEAR');
    assert.equal(vikram.status, 'CLEAR');
    assert.equal(ananya.projectAgent, true);
    assert.equal(vikram.projectAgent, true);
    assert.equal(fraud.status, 'FLAGGED');
    assert.equal(fraud.complaintCount, 7);
  });
  it('validates, records and lists field-agent complaints for customers', async () =>
  {
    const invalidId = await request(clara, '/customer/agent-complaints', { agentId: 'PG-0000', agentName: 'Ananya Rao', category: 'Other concern', details: 'A sufficiently detailed complaint body.' });
    assert.equal(invalidId.status, 400);
    const mismatch = await request(clara, '/customer/agent-complaints', { agentId: 'PG-0042', agentName: 'Ananya Rao', category: 'Other concern', details: 'A sufficiently detailed complaint body.' });
    assert.equal(mismatch.status, 400);
    const badCategory = await request(clara, '/customer/agent-complaints', { agentId: 'PG-0042', agentName: 'Rakesh Deshmukh', category: 'Made up category', details: 'A sufficiently detailed complaint body.' });
    assert.equal(badCategory.status, 400);
    const filed = await request(clara, '/customer/agent-complaints', { agentId: 'PG-0042', agentName: 'Rakesh Deshmukh', category: 'Fake bonus claim / advance fee', details: 'The agent demanded a processing fee to release a bonus that did not exist.' });
    assert.equal(filed.status, 200, JSON.stringify(filed.data));
    assert.match(filed.data.reference, /^CMP-\d{8}-[A-F0-9]{6}$/);
    const listed = await request(clara, '/customer/agent-complaints');
    assert.equal(listed.status, 200);
    assert.ok(listed.data.complaints.some(item => item.reference === filed.data.reference && item.agentId === 'PG-0042'));
    const anonymous = await request({}, '/customer/agent-complaints', { agentId: 'PG-0042', agentName: 'Rakesh Deshmukh', category: 'Other concern', details: 'Anonymous complaints must be rejected.' });
    assert.ok([401, 403].includes(anonymous.status));
  });
  it('rejects purchases tied to flagged, under-review or unknown field agents', async () =>
  {
    const flagged = await request(clara, '/customer/policies', { planId: 1, acknowledgePolicyIsolation: true, visitedAgentId: 'PG-0042' });
    assert.equal(flagged.status, 403);
    assert.match(flagged.data.error, /flagged|office/i);
    const review = await request(clara, '/customer/policies', { planId: 1, acknowledgePolicyIsolation: true, visitedAgentId: 'PG-0144' });
    assert.equal(review.status, 403);
    const unknown = await request(clara, '/customer/policies', { planId: 1, acknowledgePolicyIsolation: true, visitedAgentId: 'PG-0000' });
    assert.equal(unknown.status, 400);
    const clear = await request(clara, '/customer/policies', { planId: 1, acknowledgePolicyIsolation: true, visitedAgentId: 'PG-0001' });
    assert.equal(clear.status, 202, JSON.stringify(clear.data));
    await instance.app.drain();
  });
  it('normalises speech text for TTS and exposes Edge Neural TTS voices', async () =>
  {
    const { normalizeTextForSpeech, VOICES, DEFAULT_VOICE } = require('../lib/tts');
    const normalized = normalizeTextForSpeech('**Policy PG-0042**: ₹5,00,000 bonus under IRDAI & DPDP rules (`LIC`).');
    assert.ok(!normalized.includes('**'));
    assert.ok(!normalized.includes('`'));
    assert.match(normalized, /5 lakh rupees/i);
    assert.match(normalized, /I R D A I/);
    assert.match(normalized, /D P D P/);

    const voicesRes = await request(clara, '/tts/voices');
    assert.equal(voicesRes.status, 200, JSON.stringify(voicesRes.data));
    assert.equal(voicesRes.data.defaultVoice, DEFAULT_VOICE);
    assert.ok(Array.isArray(voicesRes.data.voices) && voicesRes.data.voices.length >= 4);
    assert.ok(voicesRes.data.voices.some(v => v.id === 'en-IN-NeerjaNeural' && VOICES.some(x => x.id === v.id)));
  });
});
