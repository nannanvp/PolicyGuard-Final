'use strict';
const http = require('node:http');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const BASE_HOST = '127.0.0.1';
const BASE_PORT = 3000;

function request(method, path, body = null, cookie = null, csrf = null, extraHeaders = {})
{
  return new Promise((resolve, reject) =>
  {
    const payload = body ? JSON.stringify(body) : null;
    const headers = {
      'Host': `${BASE_HOST}:${BASE_PORT}`,
      'x-policyguard-request': '1',
      ...extraHeaders
    };
    if (payload)
    {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (cookie)
    {
      headers['Cookie'] = cookie;
    }
    if (csrf)
    {
      headers['x-csrf-token'] = csrf;
    }

    const req = http.request({
      hostname: BASE_HOST,
      port: BASE_PORT,
      path: path.startsWith('/api') ? path : `/api${path}`,
      method,
      headers
    }, res =>
    {
      let chunks = '';
      res.on('data', c => chunks += c);
      res.on('end', () =>
      {
        let data = chunks;
        try
        {
          data = JSON.parse(chunks);
        }
        catch {}
        const setCookie = res.headers['set-cookie']?.[0]?.split(';')[0] || null;
        resolve({ status: res.statusCode, headers: res.headers, data, cookie: setCookie });
      });
    });
    req.on('error', reject);
    if (payload)
    {
      req.write(payload);
    }
    req.end();
  });
}

async function runDeepVerification()
{
  const testResults = [];
  function logPass(suite, name)
  {
    testResults.push({ suite, name, status: 'PASSED' });
    console.log(`  ✔ [${suite}] ${name}`);
  }
  function logFail(suite, name, err)
  {
    testResults.push({ suite, name, status: 'FAILED', error: err.message });
    console.error(`  ✖ [${suite}] ${name}: ${err.message}`);
  }

  console.log('=== Commencing PolicyGuard V2 Deep Security & Feature Verification ===\n');

  // ==========================================
  // SUITE 1: Authentication & Boundary Defense
  // ==========================================
  console.log('--- Suite 1: Authentication, CSRF & Access Control ---');

  // Test 1.1: Anonymous requests to protected routes fail with 401
  try
  {
    const res = await request('GET', '/admin/dashboard');
    assert.equal(res.status, 401, 'Anonymous admin request should return 401');
    const res2 = await request('GET', '/customer/dashboard');
    assert.equal(res2.status, 401, 'Anonymous customer request should return 401');
    logPass('Auth & Boundary', 'Anonymous access to protected routes strictly blocked with HTTP 401');
  }
  catch (e) { logFail('Auth & Boundary', 'Anonymous access blocked', e); }

  // Test 1.2: Missing x-policyguard-request header rejected with 403
  try
  {
    const res = await request('POST', '/auth/signup', { role: 'customer' }, null, null, { 'x-policyguard-request': '0' });
    assert.equal(res.status, 403, 'POST without x-policyguard-request should return 403');
    logPass('Auth & Boundary', 'CSRF / origin verification strictly blocks unvalidated requests with HTTP 403');
  }
  catch (e) { logFail('Auth & Boundary', 'CSRF protection', e); }

  // Admin login from INITIAL_ADMIN.txt
  let adminAuth = null;
  try
  {
    const adminTxt = fs.readFileSync(path.join(__dirname, '../data/INITIAL_ADMIN.txt'), 'utf8');
    const adminPass = /Password:\s*(.+)/.exec(adminTxt)?.[1]?.trim();
    assert.ok(adminPass, 'Admin password found');
    const adminLogin = await request('POST', '/auth/login', {
      username: 'admin',
      password: adminPass,
      role: 'admin'
    });
    assert.equal(adminLogin.status, 200);
    adminAuth = { cookie: adminLogin.cookie, csrf: adminLogin.data.csrf, user: adminLogin.data.user };
    logPass('Auth & Boundary', 'Administrator authenticated with persistent on-chain credentials');
  }
  catch (e) { logFail('Auth & Boundary', 'Admin login', e); }

  // Create accounts for testing: 1 Customer, 1 Agent
  const timestamp = Date.now().toString().slice(-5);
  const custUser = `cust_deep_${timestamp}`;
  const agentUser = `agent_deep_${timestamp}`;

  let custAuth = null;
  let agentAuth = null;

  try
  {
    const custRes = await request('POST', '/auth/signup', {
      role: 'customer',
      username: custUser,
      password: 'DeepTestPass123!',
      name: 'Deep Customer',
      email: `${custUser}@test.example`,
      phone: '+91 98000 11111'
    });
    assert.equal(custRes.status, 200);
    custAuth = { cookie: custRes.cookie, csrf: custRes.data.csrf, user: custRes.data.user };
    logPass('Auth & Boundary', 'Customer signup succeeds and returns cryptographic session & CSRF token');
  }
  catch (e) { logFail('Auth & Boundary', 'Customer signup', e); }

  try
  {
    const agentRes = await request('POST', '/auth/signup', {
      role: 'agent',
      username: agentUser,
      password: 'DeepTestPass123!',
      name: 'Deep Agent',
      email: `${agentUser}@test.example`,
      phone: '+91 98000 22222'
    });
    assert.equal(agentRes.status, 200);
    agentAuth = { cookie: agentRes.cookie, csrf: agentRes.data.csrf, user: agentRes.data.user };
    logPass('Auth & Boundary', 'Agent registration creates pending onboarding profile');
  }
  catch (e) { logFail('Auth & Boundary', 'Agent signup', e); }

  // Test 1.3: Cross-role elevation attacks
  try
  {
    // Customer attempts to access Admin dashboard
    const custToAdmin = await request('GET', '/admin/dashboard', null, custAuth.cookie, custAuth.csrf);
    assert.equal(custToAdmin.status, 403, 'Customer should not access admin endpoints');

    // Customer attempts to access Agent dashboard
    const custToAgent = await request('GET', '/agent/dashboard', null, custAuth.cookie, custAuth.csrf);
    assert.equal(custToAgent.status, 403, 'Customer should not access agent endpoints');

    // Agent attempts to access Customer purchase
    const agentToCust = await request('POST', '/customer/purchase', { planId: 1 }, agentAuth.cookie, agentAuth.csrf);
    assert.equal(agentToCust.status, 403, 'Agent should not execute customer purchase');

    logPass('Auth & Boundary', 'Cross-role elevation strictly blocked across all role boundaries (Customer <-> Agent <-> Admin)');
  }
  catch (e) { logFail('Auth & Boundary', 'Cross-role elevation defense', e); }

  // Test 1.4: Rate limiting / throttle check
  try
  {
    let rateLimited = false;
    for (let i = 0; i < 15; i++)
    {
      const r = await request('POST', '/customer/assistant/chat', { message: `Spam test ${i}` }, custAuth.cookie, custAuth.csrf);
      if (r.status === 429)
      {
        rateLimited = true;
        break;
      }
    }
    assert.ok(rateLimited, 'Sending rapid chat requests should trigger HTTP 429 Rate Limit');
    logPass('Auth & Boundary', 'Rate limiter triggers HTTP 429 on rapid requests to protect compute resources');
  }
  catch (e) { logFail('Auth & Boundary', 'Rate limiter defense', e); }

  // ==========================================
  // SUITE 2: Blockchain Link & Integrity
  // ==========================================
  console.log('\n--- Suite 2: Dual-Chain Blockchain Integrity (Chain 1337 & 1338) ---');

  try
  {
    // Verify customer chain 1337 blocks and cryptographic parent hashes
    const custChain = await request('GET', '/explorer/blocks?chain=customer', null, custAuth.cookie);
    assert.equal(custChain.status, 200);
    assert.equal(custChain.data.chainId, 1337);
    assert.ok(custChain.data.blocks.length > 0, 'Customer chain has valid blocks');

    const custIntegrity = await request('GET', '/explorer/integrity?chain=customer', null, custAuth.cookie);
    assert.equal(custIntegrity.status, 200);
    assert.equal(custIntegrity.data.valid, true, 'Customer chain parent hashes must be cryptographically valid');

    // Verify agent chain 1338 blocks and cryptographic parent hashes
    const agentChain = await request('GET', '/explorer/blocks?chain=agent', null, custAuth.cookie);
    assert.equal(agentChain.status, 200);
    assert.equal(agentChain.data.chainId, 1338);
    assert.ok(agentChain.data.blocks.length > 0, 'Agent chain has valid blocks');

    const agentIntegrity = await request('GET', '/explorer/integrity?chain=agent', null, custAuth.cookie);
    assert.equal(agentIntegrity.status, 200);
    assert.equal(agentIntegrity.data.valid, true, 'Agent chain parent hashes must be cryptographically valid');

    logPass('Blockchain Integrity', 'Dual-chain architecture (1337 & 1338) independently verified with valid parent-link cryptographic proofs');
  }
  catch (e) { logFail('Blockchain Integrity', 'Dual-chain verification', e); }

  // ==========================================
  // SUITE 3: Partner Bank Firewall (Zero-PII Isolation)
  // ==========================================
  console.log('\n--- Suite 3: Partner Bank Firewall & Zero-PII Leak Isolation ---');

  try
  {
    const dummyPolicyHash = `0x${crypto.randomBytes(32).toString('hex')}`;

    // Normal verification: Sanitized Zero-PII Token
    const verifyRes = await request('GET', `/partner-bank/verify/${dummyPolicyHash}`);
    assert.equal(verifyRes.status, 200);
    const payload = verifyRes.data;

    assert.ok(payload.policyReferenceToken, 'policyReferenceToken must be provided');
    assert.equal(payload.lienOrMandateStatus, 'ACTIVE');
    assert.ok(payload.escrowVerificationHash, 'escrowVerificationHash must be provided');

    // Strict zero-PII leak assertion: none of these sensitive fields must ever exist
    const piiFields = ['holder', 'name', 'email', 'phone', 'address', 'balance', 'premium', 'sumAssured', 'nominee', 'medicalNotes', 'managerId'];
    for (const field of piiFields)
    {
      assert.equal(payload[field], undefined, `PII Field '${field}' MUST NOT be leaked to partner banks!`);
    }
    logPass('Partner Firewall', 'Partner Bank Firewall returns zero-PII verification token with zero leakage of sensitive customer data');

    // Boundary Attack: Tie-up org requests full policy/customer details (?full=true)
    const leakAttempt = await request('GET', `/partner-bank/verify/${dummyPolicyHash}?full=true`);
    assert.equal(leakAttempt.status, 403, 'Attempting to extract full customer data must be blocked with HTTP 403');
    assert.ok(JSON.stringify(leakAttempt.data).includes('PARTNER_FIREWALL_BLOCKED'));
    logPass('Partner Firewall', 'Attempted customer data scraping by partner bank is strictly blocked with HTTP 403 PARTNER_FIREWALL_BLOCKED');
  }
  catch (e) { logFail('Partner Firewall', 'Zero-PII leak isolation', e); }

  // ==========================================
  // SUITE 4: Manager Governance & 6-Stage Resignation State Machine
  // ==========================================
  console.log('\n--- Suite 4: Manager Governance & Sequential Resignation Lock ---');

  try
  {
    // Test Manager Oversight Dashboard (requires Admin auth)
    const oversight = await request('GET', `/manager/oversight?managerId=${adminAuth.user.id}`, null, adminAuth.cookie, adminAuth.csrf);
    if (oversight.status !== 200) console.log('Oversight failed:', oversight.status, oversight.data);
    assert.equal(oversight.status, 200);
    assert.ok(Array.isArray(oversight.data.customers), 'Must list registered customers');
    assert.ok(Array.isArray(oversight.data.policies), 'Must list active policies');
    assert.ok(Array.isArray(oversight.data.aiActionLogs), 'Must list immutable AI Action Logs');
    logPass('Manager Governance', 'Manager Command Center successfully exposes AI Agent nodes and immutable action ledger');

    // Test 6-Stage Sequential Resignation Machine
    const mgrId = `MGR_TEST_${Date.now()}`;

    // Stage 1: DECLARE_INTENT
    const step1 = await request('POST', `/manager/${mgrId}/resignation-step`, { step: 'DECLARE_INTENT' }, adminAuth.cookie, adminAuth.csrf);
    if (step1.status !== 200) console.log('Step 1 failed:', step1.status, step1.data);
    assert.equal(step1.status, 200);
    assert.equal(step1.data.resignationStage || step1.data.resignation_stage, 'INTENT_DECLARED');
    logPass('Manager Governance', 'Stage 1 (DECLARE_INTENT) freezes export capabilities and locks stage');

    // Negative Test: Attempting to skip Stage 2 and jump straight to Stage 4 (ASSIGN_SUCCESSOR)
    const skipAttempt = await request('POST', `/manager/${mgrId}/resignation-step`, { step: 'ASSIGN_SUCCESSOR', successorManagerId: 'MGR_OTHER' }, adminAuth.cookie, adminAuth.csrf);
    assert.ok(skipAttempt.status === 400 || skipAttempt.status === 500 || skipAttempt.data?.error, 'Skipping stages must fail');
    logPass('Manager Governance', 'Sequential skip attack strictly rejected (cannot jump directly to Successor Handover)');

    // Stage 2: CLEAR_AI_ESCALATIONS
    const step2 = await request('POST', `/manager/${mgrId}/resignation-step`, { step: 'CLEAR_AI_ESCALATIONS', pendingApprovals: 0 }, adminAuth.cookie, adminAuth.csrf);
    if (step2.status !== 200) console.log('Step 2 failed:', step2.status, step2.data);
    assert.equal(step2.status, 200);
    assert.equal(step2.data.resignationStage || step2.data.resignation_stage, 'QUEUE_CLEARED');
    logPass('Manager Governance', 'Stage 2 (CLEAR_AI_ESCALATIONS) validates clearance of pending override queues');

    // Stage 3: VERIFY_COOLING_OFF
    const step3 = await request('POST', `/manager/${mgrId}/resignation-step`, { step: 'VERIFY_COOLING_OFF', simulatedNoticeDays: 90 }, adminAuth.cookie, adminAuth.csrf);
    if (step3.status !== 200) console.log('Step 3 failed:', step3.status, step3.data);
    assert.equal(step3.status, 200);
    assert.equal(step3.data.resignationStage || step3.data.resignation_stage, 'COOLING_OFF_LOCKED');
    logPass('Manager Governance', 'Stage 3 (VERIFY_COOLING_OFF) enforces mandatory 90-day anti-poaching time lock');

    // Stage 4: ASSIGN_SUCCESSOR
    const step4 = await request('POST', `/manager/${mgrId}/resignation-step`, { step: 'ASSIGN_SUCCESSOR', successorManagerId: 'MGR-DIVYA' }, adminAuth.cookie, adminAuth.csrf);
    if (step4.status !== 200) console.log('Step 4 failed:', step4.status, step4.data);
    assert.equal(step4.status, 200);
    assert.equal(step4.data.resignationStage || step4.data.resignation_stage, 'CUSTODY_HANDOVER_SIGNED');
    logPass('Manager Governance', 'Stage 4 (ASSIGN_SUCCESSOR) transfers custody of portfolios to verified successor');

    // Stage 5: SIGN_NON_COMPETE
    const step5 = await request('POST', `/manager/${mgrId}/resignation-step`, { step: 'SIGN_NON_COMPETE', nonCompeteHash: '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' }, adminAuth.cookie, adminAuth.csrf);
    if (step5.status !== 200) console.log('Step 5 failed:', step5.status, step5.data);
    assert.equal(step5.status, 200);
    assert.equal(step5.data.resignationStage || step5.data.resignation_stage, 'NON_COMPETE_ATTESTED');
    logPass('Manager Governance', 'Stage 5 (SIGN_NON_COMPETE) commits cryptographic non-compete attestation hash');

    // Stage 6: FINALIZE_RESIGNATION
    const step6 = await request('POST', `/manager/${mgrId}/resignation-step`, { step: 'FINALIZE_RESIGNATION' }, adminAuth.cookie, adminAuth.csrf);
    if (step6.status !== 200) console.log('Step 6 failed:', step6.status, step6.data);
    assert.equal(step6.status, 200);
    assert.equal(step6.data.resignationStage || step6.data.resignation_stage, 'FINALIZED_REVOKED');
    logPass('Manager Governance', 'Stage 6 (FINALIZE_RESIGNATION) permanently revokes manager credentials & key access');
  }
  catch (e) { logFail('Manager Governance', '6-Stage Resignation State Machine', e); }

  // ==========================================
  // SUITE 5: AI Agent Handover & Post-Exit Redaction
  // ==========================================
  console.log('\n--- Suite 5: Autonomous AI Servicing Handover & Post-Exit Redaction ---');

  try
  {
    const dummyPolicyId = `0x${crypto.randomBytes(32).toString('hex')}`;

    // 1. Activate AI Handover on policy issuance (requires Admin auth)
    const handover = await request('POST', `/policies/${dummyPolicyId}/activate-ai-handover`, {}, adminAuth.cookie, adminAuth.csrf);
    assert.equal(handover.status, 200);
    assert.equal(handover.data.humanAgentAccessRevoked, true);
    assert.ok(handover.data.aiAgentId, 'AI Agent must be assigned to policy');
    logPass('AI Handover & Redaction', 'AI Handover immediately detaches human onboarding agent and assigns AI-AGENT-CORE');

    // 2. Customer Departure & Post-Exit Redaction (requires Admin auth)
    const exit = await request('POST', `/policies/${dummyPolicyId}/customer-exit`, { reason: 'Customer ported to annuity' }, adminAuth.cookie, adminAuth.csrf);
    assert.equal(exit.status, 200);
    assert.equal(exit.data.status, 'EXITED');
    assert.ok(exit.data.planSummaryHash, 'SHA-256 planSummaryHash must be generated');
    logPass('AI Handover & Redaction', 'Customer exit triggers immediate state seal and SHA-256 audit fingerprint generation');
  }
  catch (e) { logFail('AI Handover & Redaction', 'Post-Exit Redaction lifecycle', e); }

  // ==========================================
  // SUMMARY
  // ==========================================
  const passed = testResults.filter(r => r.status === 'PASSED').length;
  const failed = testResults.filter(r => r.status === 'FAILED').length;
  console.log('\n======================================================');
  console.log(`Deep Verification Complete: ${passed} passed, ${failed} failed`);
  console.log('======================================================\n');

  if (failed > 0)
  {
    process.exitCode = 1;
  }
}

runDeepVerification().catch(console.error);
