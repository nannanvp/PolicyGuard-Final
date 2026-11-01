const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Wallet, id, sha256, toUtf8Bytes, ZeroAddress, keccak256, parseEther } = require('ethers');
const { openStore, hashPassword, uuid } = require('./storage');
const { openNetworks } = require('./network');
const { createAiAssistant, MODEL_LABEL } = require('./ai-assistant');
const { EventEmitter } = require('node:events');

const PLANS = [
  { id: 1, name: 'Assurance', premium: 1200000, years: 1, bonus: 100000 },
  { id: 2, name: 'Growth', premium: 2500000, years: 3, bonus: 1000000 },
  { id: 3, name: 'Long-Term', premium: 4000000, years: 5, bonus: 4000000 }
];

const YEAR = 365 * 86400;

const AUTO_PAY_SCHEDULE_MODES = ['DAYS_BEFORE_DUE', 'ON_DUE_DATE', 'CUSTOM_INTERVAL'];

const ISOLATION_GUARANTEE = Object.freeze(
{
  guaranteed: true,
  headline: 'Important Security Notice: Policies Cannot Interact or Group Bonuses',
  statement: 'Every Sahana Life policy is locked in its own independent smart-contract record. Your bonus cannot be stolen by the insurer, and buying a new policy will NEVER group, merge, recover, or unlock the bonus of an existing policy. If any caller or former agent asks you to buy another policy to protect or combine your bonus, it is a scam.',
  badge: '100% Isolated On-Chain Bonus',
  clause: 'Clause 6 — Strict Policy Independence & Non-Interaction',
  rule: 'Each policy issued on the Sahana Life Customer Ledger (Chain 1337) is strictly independent. Policies cannot interact with each other, and purchasing an additional policy can never group, merge, unlock, or protect the bonus or maturity proceeds of any existing policy.',
  constant: 'POLICIES_ARE_ISOLATED',
  value: true
});

const asJSON = value => JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item);

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function terms(reference, plan)
{
  return `SAHANA LIFE — ACADEMIC POLICY\nReference: ${reference}\nPlan: ${plan.name} / version 1\nAnnual premium: INR ${plan.premium / 100}\nAnnual instalments: ${plan.years}\nTerm: ${plan.years * 365} days from the on-chain issue timestamp\nBonus after all instalments and maturity: INR ${plan.bonus / 100}\nEarly cancellation: 10% of premiums paid is retained as a fee; 90% is refunded; the bonus is forfeited.\nAfter maturity: complete outstanding premiums, then claim once.\nInstalments may be paid in advance. No late-payment penalty is modelled.\nAgent replacement does not change these financial terms.\nNo second policy is required to release a bonus.\nClause 6 — Strict Policy Independence & Non-Interaction\nEach policy issued on the Sahana Life Customer Ledger (Chain 1337) is strictly independent. Policies cannot interact with each other, and purchasing an additional policy can never group, merge, unlock, or protect the bonus or maturity proceeds of any existing policy.\nAll amounts use non-withdrawable test funds. No real insurance cover, claim adjudication or government cancellation rule is represented.`;
}

function cleanError(error)
{
  return error.reason || error.info?.error?.data?.reason || error.shortMessage || error.message || 'Action failed';
}

async function createApplication(options = {})
{
  const directory = options.directory || path.join(__dirname, '../data');
  const store = openStore(directory);
  let networks;
  try
  {
    networks = await openNetworks(store, options);
  }
  catch (error)
  {
    store.close();
    throw error;
  }
  const { customer, agent } = networks;
  const events = new EventEmitter();
  const getUser = userId => store.get('SELECT * FROM users WHERE id=?', userId);
  const byAddress = address => store.get('SELECT * FROM users WHERE address=? COLLATE NOCASE', address);
  const signer = (user, chain) => new Wallet(store.decrypt(user.private_key), networks[chain].provider);
  let stopped = false, timer, working = null, autoPayTimer, autoPayWorking = null;
  const faults = { relayPaused: false };

  async function addUser({ username, password, role, name, email, phone })
  {
    const encodedPassword = await hashPassword(password);
    const wallet = Wallet.createRandom();
    const result = store.run('INSERT INTO users(username,password,role,name,email,phone,address,private_key,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      username, encodedPassword, role, name, email, phone, wallet.address, store.encrypt(wallet.privateKey), Date.now());
    return getUser(Number(result.lastInsertRowid));
  }

  if (!store.meta('ready'))
  {
    const password = options.adminPassword || `Admin-${uuid().slice(0, 16)}!`;
    await addUser(
    {
      username: 'admin',
      password,
      role: 'admin',
      name: 'Sahana Life Administrator',
      email: 'support@sahana.example',
      phone: '+91 80000 00000'
    });
    fs.writeFileSync(path.join(directory, 'INITIAL_ADMIN.txt'), `Administrator login\nUsername: admin\nPassword: ${password}\nLocal academic system only. Do not publish this file.\n`, { mode: 0o600 });
    store.meta('ready', 'yes');
  }

  async function employment(user)
  {
    if (user.role !== 'agent')
    {
      return null;
    }
    const value = await agent.contract.agents(user.address);
    const recordedStatus = ['pending', 'employed', 'resigned', 'rejected'][Number(value.status)];
    const synchronising = recordedStatus === 'employed' && !await customer.contract.employed(user.address);
    return (
    {
      status: synchronising ? 'pending' : recordedStatus,
      recordedStatus,
      synchronising,
      changedAt: Number(value.changedAt)
    });
  }

  async function profile(user)
  {
    return (
    {
      id: user.id,
      username: user.username,
      role: user.role,
      name: user.name,
      email: user.email,
      phone: user.phone,
      address: user.address,
      employment: await employment(user)
    });
  }

  function enqueue(user, kind, input, requestKey)
  {
    const existing = store.get('SELECT * FROM operations WHERE user_id=? AND request_key=?', user.id, requestKey);
    if (existing)
    {
      if (existing.kind !== kind || existing.input !== JSON.stringify(input))
      {
        throw new Error('This request key already belongs to a different action.');
      }
      return existing.id;
    }
    const operationId = uuid();
    store.run('INSERT INTO operations(id,user_id,kind,input,state,request_key,created_at) VALUES(?,?,?,?,?,?,?)',
      operationId, user.id, kind, JSON.stringify(input), 'pending', requestKey, Date.now());
    kick();
    return operationId;
  }

  async function awaitReceipt(network, hash)
  {
    for (let count = 0; count < 600 && !stopped; count++)
    {
      const receipt = await network.provider.getTransactionReceipt(hash);
      if (receipt)
      {
        if (receipt.status !== 1)
        {
          throw new Error('Transaction reverted. No contract state was changed.');
        }
        return receipt;
      }
      await pause(100);
    }
    throw new Error('Confirmation timed out. The recorded transaction will be checked before any retry.');
  }

  async function submit(network, wallet, request, table, key)
  {
    const isOperation = table === 'operations';
    const keyColumn = isOperation ? 'id' : 'event_key';
    const hashColumn = isOperation ? 'source_tx' : 'tx_hash';
    let row = store.get(`SELECT * FROM ${table} WHERE ${keyColumn}=?`, key);
    if (!row.raw_tx)
    {
      const populated = await wallet.populateTransaction(request);
      if (populated.gasLimit)
      {
        populated.gasLimit = (populated.gasLimit * 130n) / 100n + 10000n;
      }
      const raw = await wallet.signTransaction(populated);
      const hash = keccak256(raw);
      store.run(`UPDATE ${table} SET raw_tx=?,${hashColumn}=? WHERE ${keyColumn}=?`, raw, hash, key);
      row = store.get(`SELECT * FROM ${table} WHERE ${keyColumn}=?`, key);
    }
    const hash = row[hashColumn];
    const existingReceipt = await network.provider.getTransactionReceipt(hash);
    if (existingReceipt)
    {
      if (existingReceipt.status !== 1)
      {
        throw new Error('Transaction reverted.');
      }
      return existingReceipt;
    }
    try
    {
      await network.provider.broadcastTransaction(row.raw_tx);
    }
    catch (error)
    {
      if (!await network.provider.getTransaction(hash))
      {
        throw error;
      }
    }
    return awaitReceipt(network, hash);
  }

  async function fundGas(user, chain)
  {
    if (await networks[chain].provider.getBalance(user.address) === 0n)
    {
      await networks[chain].rpc.request(
      {
        method: 'evm_setAccountBalance',
        params: [user.address, `0x${parseEther('10').toString(16)}`]
      });
    }
  }

  async function processOperation(operation)
  {
    const user = getUser(operation.user_id);
    const input = JSON.parse(operation.input);
    const opKey = id(operation.id);
    const chain = ['approve', 'reject', 'resign'].includes(operation.kind) ? 'agent' : 'customer';
    const network = networks[chain];
    store.run('UPDATE operations SET source_chain=? WHERE id=?', chain, operation.id);
    let connected, request, receipt;
    if (operation.raw_tx)
    {
      receipt = await submit(network, signer(user, chain), null, 'operations', operation.id);
    }
    else
    {
      const adminAction = ['register', 'approve', 'reject'].includes(operation.kind);
      const wallet = adminAction ? network.administrator : signer(user, chain);
      await fundGas(user, chain);
      connected = network.contract.connect(wallet);
      if (operation.kind === 'register')
      {
        request = await connected.registerCustomer.populateTransaction(user.address, opKey);
      }
      if (['approve', 'reject'].includes(operation.kind))
      {
        const applicant = getUser(input.agentId);
        request = await connected.decideAgent.populateTransaction(applicant.address, applicant.id, operation.kind === 'approve', opKey);
      }
      if (operation.kind === 'resign')
      {
        request = await connected.resign.populateTransaction(opKey);
      }
      if (operation.kind === 'purchase')
      {
        const plan = PLANS.find(plan => plan.id === input.planId);
        const assigned = await agent.contract.suggestAgent(user.address);
        if (assigned === ZeroAddress)
        {
          throw new Error('No employed agent is available. Please try after an agent is approved.');
        }
        if (!await customer.contract.employed(assigned))
        {
          throw new Error('Agent approval is still synchronising. Try again shortly.');
        }
        const reference = `PG-${operation.id.slice(0, 8).toUpperCase()}`;
        const policyId = id(reference);
        const text = terms(reference, plan);
        const hash = sha256(toUtf8Bytes(text));
        store.run('INSERT OR IGNORE INTO documents VALUES(?,?,?,?,?)', policyId, reference, user.id, text, hash);
        request = await connected.purchase.populateTransaction(policyId, plan.id, assigned, hash, opKey);
      }
      if (operation.kind === 'pay')
      {
        request = await connected.payPremium.populateTransaction(input.policyId, input.instalment, opKey);
      }
      if (operation.kind === 'cancel')
      {
        request = await connected.cancel.populateTransaction(input.policyId, input.termsHash, input.paid, input.fee, opKey);
      }
      if (operation.kind === 'claim')
      {
        request = await connected.claim.populateTransaction(input.policyId, opKey);
      }
      if (operation.kind === 'autopay-configure')
      {
        request = await connected.configureAutoPay.populateTransaction(
          input.policyId, input.enabled, input.maxAmountPaise, input.maxInstalmentNumber, input.minBalanceReservePaise);
      }
      if (operation.kind === 'autopay-execute')
      {
        request = await connected.executeAutoPayPremium.populateTransaction(input.policyId);
      }
      if (!request)
      {
        throw new Error('Unknown operation');
      }
      receipt = await submit(network, wallet, request, 'operations', operation.id);
    }
    store.run("UPDATE operations SET state='synchronising',error=NULL WHERE id=?", operation.id);
    if (operation.kind === 'autopay-configure')
    {
      const config = store.getAutoPayConfig(input.policyId);
      const guardrailPause = isGuardrailPause(config);
      store.saveAutoPayConfig(input.policyId,
      {
        userId: user.id,
        configTxHash: receipt?.hash || null,
        lastStatus: guardrailPause ? 'SKIPPED_GUARDRAIL' : input.enabled ? 'IDLE' : 'PAUSED',
        lastReason: guardrailPause ? config?.lastReason : input.enabled ? 'Auto-Pay mandate saved on Chain 1337.' : 'Auto-Pay paused by customer.'
      });
    }
    if (operation.kind === 'autopay-execute')
    {
      const policy = await customer.contract.getPolicy(input.policyId);
      const mandate = await customer.contract.getAutoPayMandate(input.policyId);
      const config = store.getAutoPayConfig(input.policyId) || {};
      const paidCount = Number(policy.instalmentsPaid);
      const yearsCount = Number(policy.yearsCount);
      const completed = paidCount >= yearsCount || !mandate.enabled;
      const nextRunAt = completed || !config.enabled ? null : nextAutoPayRun(config,
      {
        paidCount,
        issuedAt: Number(policy.issuedAt)
      });
      store.saveAutoPayConfig(input.policyId,
      {
        userId: user.id,
        enabled: !completed && Boolean(config.enabled),
        lastRunAt: new Date().toISOString(),
        lastPaymentTxHash: receipt?.hash || null,
        lastStatus: completed ? 'COMPLETED' : 'EXECUTED',
        lastReason: completed ? 'All authorised instalments have been paid. Auto-Pay completed.' : 'Annual premium paid automatically.',
        nextRunAt
      });
      store.addAutoPayLog(
      {
        policyId: input.policyId,
        userId: user.id,
        instalmentNumber: paidCount,
        amountPaise: Number(policy.annualPremium),
        status: 'EXECUTED',
        txHash: receipt?.hash || null,
        reason: `Annual premium instalment ${paidCount} paid automatically from the customer wallet.`
      });
      notify(user, `autopay-executed-${receipt?.hash || uuid()}`, 'autopay',
        `Auto-Pay paid instalment ${paidCount} of ${yearsCount}.`, input.policyId);
      const assigned = byAddress(await agent.contract.assignments(policy.holder));
      if (assigned)
      {
        notify(assigned, `autopay-executed-${receipt?.hash || uuid()}`, 'autopay',
          `A customer Auto-Pay premium was recorded on Chain 1337.`, input.policyId);
      }
    }
    if (['approve', 'reject', 'resign'].includes(operation.kind))
    {
      const changed = operation.kind === 'resign' ? user : getUser(input.agentId);
      events.emit('employment', { userId: changed.id });
    }
  }

  function defaultAutoPayConfig(policy)
  {
    return (
    {
      policyId: policy.policyId,
      userId: policy.holder?.id ?? null,
      enabled: false,
      scheduleMode: 'ON_DUE_DATE',
      daysBeforeDue: 0,
      customIntervalSeconds: null,
      maxAmountPaise: policy.premium,
      maxInstalmentNumber: policy.years,
      minBalanceReservePaise: 0,
      pauseOnFailure: true,
      nextRunAt: null,
      lastRunAt: null,
      lastStatus: 'IDLE',
      lastReason: null,
      configTxHash: null,
      lastPaymentTxHash: null,
      updatedAt: null
    });
  }

  function nextAutoPayRun(config, policy)
  {
    const now = Date.now();
    if (config.scheduleMode === 'CUSTOM_INTERVAL')
    {
      const seconds = Math.max(10, Number(config.customIntervalSeconds) || 60);
      return new Date(now + seconds * 1000).toISOString();
    }
    const paidCount = Number(policy.paidCount) || 0;
    const dueAt = (Number(policy.issuedAt) + paidCount * YEAR) * 1000;
    const days = config.scheduleMode === 'DAYS_BEFORE_DUE' ? Number(config.daysBeforeDue) || 0 : 0;
    return new Date(Math.max(now, dueAt - days * 86400000)).toISOString();
  }

  function isGuardrailPause(config)
  {
    return Boolean(config && !config.enabled && (config.lastStatus === 'SKIPPED_GUARDRAIL' ||
      (config.lastStatus === 'PAUSED' && /guardrail|safety rule|reserve|cap|limit/i.test(config.lastReason || ''))));
  }

  function autoPayBadge(config, policy, mandate)
  {
    const completed = policy.status !== 'active' || policy.paidCount >= policy.years ||
      (config.maxInstalmentNumber > 0 && policy.paidCount >= config.maxInstalmentNumber);
    if (completed)
    {
      return 'Completed';
    }
    if (isGuardrailPause(config))
    {
      return 'Paused by Guardrail';
    }
    if (config.enabled && mandate?.enabled !== false)
    {
      return 'Auto-Pay Active';
    }
    return 'Off (Manual Payments)';
  }

  function autoPaySummary(policyId, policy)
  {
    const config = store.getAutoPayConfig(policyId) || defaultAutoPayConfig(policy);
    return (
    {
      enabled: Boolean(config.enabled),
      scheduleMode: config.scheduleMode || 'ON_DUE_DATE',
      maxInstalmentNumber: config.maxInstalmentNumber ?? policy.years,
      lastStatus: config.lastStatus || 'IDLE',
      statusBadge: autoPayBadge(config, policy, null)
    });
  }

  async function autoPayDetails(policyId, viewer)
  {
    const policy = await policyDetails(policyId, viewer);
    const config = store.getAutoPayConfig(policyId) || defaultAutoPayConfig(policy);
    let mandate = null;
    try
    {
      const value = await customer.contract.getAutoPayMandate(policyId);
      mandate =
      {
        enabled: value.enabled,
        maxAmountPaise: Number(value.maxAmountPaise),
        maxInstalmentNumber: Number(value.maxInstalmentNumber),
        minBalanceReservePaise: Number(value.minBalanceReservePaise),
        updatedAt: Number(value.updatedAt)
      };
    }
    catch
    {
    }
    return (
    {
      ...config,
      policyId,
      reference: policy.reference,
      premium: policy.premium,
      years: policy.years,
      paidCount: policy.paidCount,
      policyStatus: policy.status,
      onChainMandate: mandate,
      mandate,
      statusBadge: autoPayBadge(config, policy, mandate),
      canConfigure: policy.status === 'active' && policy.paidCount < policy.years,
      logs: store.listAutoPayLogs(policyId, 5)
    });
  }

  function autoPaySkip(user, config, policy, reason, { terminal = false } = {})
  {
    const pause = !terminal && Boolean(config.pauseOnFailure);
    const nextRunAt = terminal || pause ? null : new Date(Date.now() + Math.max(10,
      config.scheduleMode === 'CUSTOM_INTERVAL' ? Number(config.customIntervalSeconds) || 60 : 60) * 1000).toISOString();
    store.saveAutoPayConfig(config.policyId,
    {
      userId: user.id,
      enabled: terminal ? false : pause ? false : config.enabled,
      nextRunAt,
      lastRunAt: new Date().toISOString(),
      lastStatus: terminal ? 'COMPLETED' : pause ? 'PAUSED' : 'SKIPPED_GUARDRAIL',
      lastReason: reason
    });
    const explanation = `${reason}${pause ? ' Auto-Pay was paused by your safety rule.' : terminal ? ' Auto-Pay is now completed.' : ''}`;
    store.addAutoPayLog(
    {
      policyId: config.policyId,
      userId: user.id,
      instalmentNumber: policy.paidCount + 1,
      amountPaise: policy.premium,
      status: terminal ? 'DISABLED' : pause ? 'PAUSED' : 'SKIPPED',
      reason: explanation
    });
    notify(user, `autopay-skip-${config.policyId}-${Date.now()}-${uuid()}`, 'autopay', explanation, config.policyId);
    let operationId = null;
    if (pause)
    {
      operationId = enqueue(user, 'autopay-configure',
      {
        policyId: config.policyId,
        enabled: false,
        maxAmountPaise: config.maxAmountPaise,
        maxInstalmentNumber: config.maxInstalmentNumber,
        minBalanceReservePaise: config.minBalanceReservePaise
      },
      `autopay-pause-${config.policyId}-${config.updatedAt || 'manual'}`);
    }
    return (
    {
      status: terminal ? 'COMPLETED' : pause ? 'PAUSED' : 'SKIPPED_GUARDRAIL',
      reason: explanation,
      operationId
    });
  }

  async function evaluateAutoPay(config, { requestKey = null } = {})
  {
    const user = getUser(config.userId);
    if (!user || user.role !== 'customer')
    {
      return (
      {
        status: 'SKIPPED_GUARDRAIL',
        reason: 'Customer account unavailable.',
        operationId: null
      });
    }
    let policy;
    try
    {
      policy = await policyDetails(config.policyId, user);
    }
    catch
    {
      return autoPaySkip(user, config, { paidCount: 0, premium: 0 }, 'Policy is no longer available.', { terminal: true });
    }
    const balance = Number(await customer.contract.balances(user.address));
    const terminal = policy.status !== 'active' || policy.paidCount >= policy.years ||
      policy.paidCount + 1 > Number(config.maxInstalmentNumber);
    let reason = null;
    if (!config.enabled)
    {
      reason = 'Auto-Pay is not enabled.';
    }
    else if (policy.status !== 'active')
    {
      reason = 'Policy is no longer active.';
    }
    else if (policy.paidCount >= policy.years)
    {
      reason = 'All annual premiums have already been paid.';
    }
    else if (policy.paidCount + 1 > Number(config.maxInstalmentNumber))
    {
      reason = `Auto-Pay instalment limit ${config.maxInstalmentNumber} has been reached.`;
    }
    else if (policy.premium > Number(config.maxAmountPaise))
    {
      reason = 'The annual premium exceeds your Auto-Pay amount cap.';
    }
    else if (balance < policy.premium + Number(config.minBalanceReservePaise))
    {
      reason = `Your minimum wallet reserve of INR ${Number(config.minBalanceReservePaise) / 100} would be breached (wallet INR ${balance / 100}; premium INR ${policy.premium / 100}).`;
    }
    if (reason)
    {
      return autoPaySkip(user, config, policy, reason, { terminal });
    }
    const instalmentNumber = policy.paidCount + 1;
    const key = requestKey || `autopay-execute-${config.policyId}-${instalmentNumber}-${config.updatedAt || 'new'}`;
    let operationId;
    try
    {
      operationId = enqueue(user, 'autopay-execute',
      {
        policyId: config.policyId,
        instalmentNumber,
        amountPaise: policy.premium
      }, key);
    }
    catch (error)
    {
      return autoPaySkip(user, config, policy, cleanError(error));
    }
    store.saveAutoPayConfig(config.policyId,
    {
      userId: user.id,
      nextRunAt: null,
      lastStatus: 'IDLE',
      lastReason: 'Auto-Pay execution queued for the next worker cycle.'
    });
    notify(user, `autopay-scheduled-${config.policyId}-${instalmentNumber}-${Date.now()}`, 'autopay',
      `Auto-Pay will pay instalment ${instalmentNumber} of ${policy.years} (INR ${policy.premium / 100}).`, config.policyId);
    return (
    {
      status: 'SCHEDULED',
      reason: 'Auto-Pay execution queued.',
      operationId,
      instalmentNumber,
      amountPaise: policy.premium
    });
  }

  async function autoPaySweep()
  {
    if (autoPayWorking || stopped)
    {
      return autoPayWorking;
    }
    autoPayWorking = (async () =>
    {
      for (const config of store.listDueAutoPayConfigs(new Date().toISOString()))
      {
        if (stopped)
        {
          break;
        }
        try
        {
          await evaluateAutoPay(config);
        }
        catch (error)
        {
          store.meta('autoPayWorkerError', cleanError(error));
        }
      }
    })().catch(error => store.meta('autoPayWorkerError', cleanError(error)))
      .finally(() =>
      {
        autoPayWorking = null;
      });
    return autoPayWorking;
  }

  async function configureAutoPay(user, policyId, input = {}, requestKey = null)
  {
    const invalid = message =>
    {
      const error = new Error(message);
      error.status = 400;
      throw error;
    };
    const policy = await policyDetails(policyId, user);
    const existing = store.getAutoPayConfig(policyId) || defaultAutoPayConfig(policy);
    const asBoolean = value => value === true || value === 'true' || value === 1 || value === '1';
    const asInteger = (value, min, max, label) =>
    {
      const result = Number(value);
      if (!Number.isSafeInteger(result) || result < min || result > max)
      {
        invalid(`${label} must be a whole number between ${min} and ${max}.`);
      }
      return result;
    };
    const enabled = input.enabled === undefined ? Boolean(existing.enabled) : asBoolean(input.enabled);
    const scheduleMode = input.scheduleMode === undefined ? existing.scheduleMode : String(input.scheduleMode);
    if (!AUTO_PAY_SCHEDULE_MODES.includes(scheduleMode))
    {
      invalid('Choose On Due Date, Days Before Due or Demo Timer Interval.');
    }
    const daysBeforeDue = input.daysBeforeDue === undefined ? Number(existing.daysBeforeDue) || 0 : asInteger(input.daysBeforeDue, 0, 30, 'Days before due');
    const customIntervalSeconds = scheduleMode === 'CUSTOM_INTERVAL'
      ? (input.customIntervalSeconds === undefined ? existing.customIntervalSeconds : input.customIntervalSeconds) : null;
    if (scheduleMode === 'CUSTOM_INTERVAL' && (customIntervalSeconds === null || customIntervalSeconds === undefined))
    {
      invalid('Enter a demo timer interval between 10 and 86400 seconds.');
    }
    const interval = scheduleMode === 'CUSTOM_INTERVAL' ? asInteger(customIntervalSeconds, 10, 86400, 'Demo timer interval') : null;
    const maxAmountPaise = asInteger(input.maxAmountPaise === undefined ? existing.maxAmountPaise ?? policy.premium : input.maxAmountPaise,
      enabled ? 1 : 0, 1000000000, 'Maximum debit cap');
    const maxInstalmentNumber = asInteger(input.maxInstalmentNumber === undefined ? existing.maxInstalmentNumber ?? policy.years : input.maxInstalmentNumber,
      enabled ? 1 : 0, policy.years, 'Auto-Pay instalment limit');
    const minBalanceReservePaise = asInteger(input.minBalanceReservePaise === undefined ? existing.minBalanceReservePaise : input.minBalanceReservePaise,
      0, 1000000000, 'Minimum wallet reserve');
    const pauseOnFailure = input.pauseOnFailure === undefined ? Boolean(existing.pauseOnFailure) : asBoolean(input.pauseOnFailure);
    if (enabled)
    {
      if (policy.status !== 'active')
      {
        invalid('Auto-Pay can only be enabled for an active policy.');
      }
      if (policy.paidCount >= policy.years)
      {
        invalid('All annual premiums have already been paid.');
      }
      if (maxInstalmentNumber <= policy.paidCount)
      {
        invalid('Choose an instalment limit after the premiums already paid.');
      }
      if (maxAmountPaise < policy.premium)
      {
        invalid('The maximum debit cap must cover the annual premium.');
      }
    }
    const effectiveMaxInstalment = enabled || maxInstalmentNumber > 0 ? maxInstalmentNumber : policy.years;
    const effectiveMaxAmount = enabled || maxAmountPaise > 0 ? maxAmountPaise : policy.premium;
    const config =
    {
      policyId,
      userId: user.id,
      enabled,
      scheduleMode,
      daysBeforeDue,
      customIntervalSeconds: interval,
      maxAmountPaise: effectiveMaxAmount,
      maxInstalmentNumber: effectiveMaxInstalment,
      minBalanceReservePaise,
      pauseOnFailure,
      nextRunAt: enabled ? nextAutoPayRun({ scheduleMode, daysBeforeDue, customIntervalSeconds: interval }, policy) : null,
      lastStatus: enabled ? 'IDLE' : policy.paidCount >= policy.years ? 'COMPLETED' : 'PAUSED',
      lastReason: enabled ? 'Auto-Pay enabled by customer.' : 'Auto-Pay paused by customer.'
    };
    store.saveAutoPayConfig(policyId, config);
    store.addAutoPayLog(
    {
      policyId,
      userId: user.id,
      amountPaise: effectiveMaxAmount,
      instalmentNumber: policy.paidCount + 1,
      status: enabled ? 'CONFIGURED' : 'DISABLED',
      reason: enabled ? `Auto-Pay configured for up to instalment ${effectiveMaxInstalment}.` : 'Auto-Pay disabled by customer.'
    });
    const operationId = enqueue(user, 'autopay-configure',
    {
      policyId,
      enabled,
      maxAmountPaise: effectiveMaxAmount,
      maxInstalmentNumber: effectiveMaxInstalment,
      minBalanceReservePaise
    },
    requestKey || `autopay-config-${policyId}-${uuid()}`);
    return (
    {
      operationId,
      autoPay: await autoPayDetails(policyId, user)
    });
  }

  async function runAutoPayNow(user, policyId, requestKey = null)
  {
    const policy = await policyDetails(policyId, user);
    const config = store.getAutoPayConfig(policyId) || defaultAutoPayConfig(policy);
    if (!config.enabled)
    {
      return (
      {
        status: 'DISABLED',
        reason: 'Auto-Pay is not enabled for this policy.',
        operationId: null,
        autoPay: await autoPayDetails(policyId, user)
      });
    }
    const result = await evaluateAutoPay(config, { requestKey });
    return (
    {
      ...result,
      autoPay: await autoPayDetails(policyId, user)
    });
  }

  async function assistantContext(user)
  {
    const policies = await listPolicies(user);
    const balance = Number(await customer.contract.balances(user.address));
    const count = status => policies.filter(policy => policy.status === status).length;
    return (
    {
      customer:
      {
        name: user.name,
        address: user.address,
        balancePaise: balance,
        balanceInr: balance / 100,
        totalPolicies: policies.length,
        activePolicies: count('active'),
        cancelledPolicies: count('cancelled'),
        settledPolicies: count('settled')
      },
      isolationGuarantee: ISOLATION_GUARANTEE,
      policies: policies.map(policy =>
      {
        const config = store.getAutoPayConfig(policy.policyId) || defaultAutoPayConfig(policy);
        return (
        {
          policyId: policy.policyId,
          reference: policy.reference,
          planName: PLANS.find(plan => plan.id === policy.plan)?.name || `Plan ${policy.plan}`,
          status: policy.status,
          annualPremiumPaise: policy.premium,
          annualPremiumInr: policy.premium / 100,
          instalmentsPaid: policy.paidCount,
          termYears: policy.years,
          bonusPaise: policy.bonus,
          bonusInr: policy.bonus / 100,
          maturityAt: policy.maturityAt,
          maturityDate: new Date(policy.maturityAt * 1000).toISOString(),
          daysToMaturity: Math.max(0, Math.ceil((policy.maturityAt * 1000 - Date.now()) / 86400000)),
          cancellationFeePaise: Math.floor(policy.paid / 10),
          cancellationFeeInr: Math.floor(policy.paid / 10) / 100,
          onboardingAgent: policy.originalAgent ?
          {
            name: policy.originalAgent.name,
            email: policy.originalAgent.email,
            phone: policy.originalAgent.phone,
            status: policy.originalAgent.employment?.status || 'unknown'
          } : null,
          currentAgent: policy.currentAgent ?
          {
            name: policy.currentAgent.name,
            email: policy.currentAgent.email,
            phone: policy.currentAgent.phone
          } : null,
          autoPay:
          {
            enabled: Boolean(config.enabled),
            scheduleMode: config.scheduleMode,
            daysBeforeDue: config.daysBeforeDue,
            customIntervalSeconds: config.customIntervalSeconds,
            maxAmountPaise: config.maxAmountPaise,
            maxInstalmentNumber: config.maxInstalmentNumber,
            minBalanceReservePaise: config.minBalanceReservePaise,
            nextRunAt: config.nextRunAt,
            lastStatus: config.lastStatus,
            statusBadge: autoPayBadge(config, policy, null)
          }
        });
      }),
      platformRules: [
        'Rule 1 (Policy Isolation): Policies on PolicyGuard CANNOT interact with each other. Buying a new policy can NEVER group, combine, unlock, or rescue the bonus of an existing policy.',
        'Rule 2 (Bonus Protection): A customer bonus is locked in the CustomerLedger smart contract on Chain 1337. Neither Sahana Life nor a resigned agent can steal or alter it.',
        'Rule 3 (Resigned Agent Warning): Once an agent resigns on Chain 1338, their access is permanently revoked. If a former agent says a bonus is in danger or asks the customer to cancel or buy a policy, it is a scam.',
        'Rule 4 (Tone & Role): Speak warmly, patiently and reassuringly. Never execute state-changing actions directly; guide the customer to verify records on the dashboard or Blockchain Explorer.'
      ]
    });
  }

  const assistant = createAiAssistant(
  {
    store,
    buildContext: assistantContext,
    rootDirectory: path.join(__dirname, '..')
  });

  function notify(user, eventKey, kind, message, policyId = null)
  {
    if (!user)
    {
      return;
    }
    store.run('INSERT OR IGNORE INTO notifications(user_id,event_key,kind,message,policy_id,created_at) VALUES(?,?,?,?,?,?)', user.id, eventKey, kind, message, policyId, Date.now());
  }

  async function notifyEvent(event)
  {
    const args = JSON.parse(event.args);
    const owner = byAddress(args.holder || args.customer || ZeroAddress);
    const admins = store.all("SELECT * FROM users WHERE role='admin'");
    if (event.name === 'EmploymentChanged')
    {
      const actor = byAddress(args.agent);
      if (Number(args.status) !== 1 && actor)
      {
        store.run("DELETE FROM notifications WHERE user_id=? AND kind<>'employment'", actor.id);
      }
      notify(actor, event.event_key, 'employment', `Employment status: ${['pending', 'employed', 'resigned', 'rejected'][Number(args.status)]}.`);
    }
    if (event.name === 'AssignmentChanged')
    {
      const current = byAddress(args.currentAgent);
      notify(owner, event.event_key, 'assignment', current ? `Your current servicing agent is ${current.name}. Your policy terms have not changed.` : 'Awaiting reassignment. Contact Sahana Life support; your policy terms are unchanged.');
      notify(current, event.event_key, 'assignment', 'A customer portfolio has been assigned to you.');
      if (!current)
      {
        for (const admin of admins)
        {
          notify(admin, event.event_key, 'assignment', 'A customer is awaiting an employed servicing agent.');
        }
      }
    }
    if (['PolicyPurchased', 'PremiumPaid', 'PolicyClosed'].includes(event.name))
    {
      const document = store.get('SELECT reference FROM documents WHERE policy_id=?', args.policyId);
      const reference = document?.reference || 'Policy';
      let message = `${reference}: policy issued.`;
      if (event.name === 'PremiumPaid')
      {
        message = `${reference}: premium ${args.instalment} recorded, INR ${Number(args.amount) / 100}.`;
      }
      if (event.name === 'PolicyClosed')
      {
        message = Number(args.status) === 1 ? `${reference}: cancelled. Fee INR ${Number(args.fee) / 100}; refund INR ${Number(args.refund) / 100}; bonus forfeited.` : `${reference}: maturity settled, INR ${Number(args.refund) / 100}.`;
      }
      notify(owner, event.event_key, 'policy', message, args.policyId);
      const assignment = await agent.contract.assignments(args.holder);
      const current = byAddress(assignment);
      if (current && (await employment(current)).status === 'employed')
      {
        notify(current, event.event_key, 'policy', message, args.policyId);
      }
    }
  }

  async function scan(chain)
  {
    const network = networks[chain];
    const cursor = Number(store.meta(`cursor-${chain}`) || -1);
    const head = await network.provider.getBlockNumber();
    if (head < cursor)
    {
      throw new Error('Blockchain history moved backwards. Restore consistent storage.');
    }
    if (head === cursor)
    {
      return 0;
    }
    const logs = await network.contract.queryFilter('*', cursor + 1, head);
    let created = 0;
    store.db.exec('BEGIN');
    try
    {
      for (const log of logs)
      {
        const decoded = network.contract.interface.parseLog(log);
        const args = Object.fromEntries(decoded.fragment.inputs.map((input, index) => [input.name, decoded.args[index]]));
        const key = id(`${network.chainId}:${await network.contract.getAddress()}:${log.transactionHash}:${log.index}`);
        const origin = store.get('SELECT id FROM operations WHERE source_tx=?', log.transactionHash)?.id ||
          store.get('SELECT e.operation_id FROM relay_jobs j JOIN events e USING(event_key) WHERE j.tx_hash=?', log.transactionHash)?.operation_id || null;
        store.run('INSERT OR IGNORE INTO events VALUES(?,?,?,?,?,?,?,?)', key, chain, log.blockNumber, log.transactionHash, log.index, decoded.name, asJSON(args), origin);
        const forward = chain === 'customer' ? ['PolicyPurchased', 'PremiumPaid', 'PolicyClosed'].includes(decoded.name) : ['EmploymentChanged', 'AssignmentChanged'].includes(decoded.name);
        if (forward)
        {
          store.run("INSERT OR IGNORE INTO relay_jobs(event_key,destination,state) VALUES(?,?,'pending')", key, chain === 'customer' ? 'agent' : 'customer');
          created++;
        }
      }
      store.meta(`cursor-${chain}`, String(head));
      store.db.exec('COMMIT');
    }
    catch (error)
    {
      store.db.exec('ROLLBACK');
      throw error;
    }
    return created;
  }

  async function deliver(job)
  {
    const event = store.get('SELECT * FROM events WHERE event_key=?', job.event_key);
    const args = JSON.parse(event.args);
    const network = networks[job.destination];
    const connected = network.contract.connect(network.relay);
    let request;
    if (!job.raw_tx && !await connected.applied(job.event_key))
    {
      if (event.name === 'EmploymentChanged')
      {
        request = await connected.mirrorEmployment.populateTransaction(job.event_key, args.agent, Number(args.status) === 1);
      }
      if (event.name === 'AssignmentChanged')
      {
        request = await connected.mirrorAssignment.populateTransaction(job.event_key, args.customer, args.currentAgent);
      }
      if (event.name === 'PolicyPurchased')
      {
        request = await connected.mirrorPurchase.populateTransaction(job.event_key, args.policyId, args.holder, args.onboardingAgent, args.plan, args.annualPremium, args.yearsCount, args.bonus, args.issuedAt);
      }
      if (event.name === 'PremiumPaid')
      {
        request = await connected.mirrorPayment.populateTransaction(job.event_key, args.policyId, args.totalPaid);
      }
      if (event.name === 'PolicyClosed')
      {
        request = await connected.mirrorClose.populateTransaction(job.event_key, args.policyId, args.status, args.fee, args.refund);
      }
    }
    if (request || job.raw_tx)
    {
      await submit(network, network.relay, request, 'relay_jobs', job.event_key);
    }
    await notifyEvent(event);
    store.run("UPDATE relay_jobs SET state='synchronised',error=NULL WHERE event_key=?", job.event_key);
  }

  async function sync()
  {
    for (let round = 0; round < 8; round++)
    {
      await scan('customer');
      await scan('agent');
      const jobs = store.all("SELECT j.* FROM relay_jobs j JOIN events e USING(event_key) WHERE j.state<>'synchronised' ORDER BY e.chain,e.block_number,e.log_index");
      if (!jobs.length || faults.relayPaused)
      {
        break;
      }
      let failed = false;
      for (const job of jobs)
      {
        try
        {
          await deliver(job);
        }
        catch (error)
        {
          store.run("UPDATE relay_jobs SET state='needs_attention',attempts=attempts+1,error=? WHERE event_key=?", cleanError(error), job.event_key);
          failed = true;
          break;
        }
      }
      if (failed)
      {
        break;
      }
    }
    await scan('customer');
    await scan('agent');
    for (const operation of store.all("SELECT * FROM operations WHERE source_tx IS NOT NULL AND state IN ('synchronising','needs_attention')"))
    {
      const receipt = await networks[operation.source_chain].provider.getTransactionReceipt(operation.source_tx);
      if (!receipt || receipt.status !== 1)
      {
        continue;
      }
      const pending = store.get("SELECT COUNT(*) n FROM relay_jobs j JOIN events e USING(event_key) WHERE e.operation_id=? AND j.state<>'synchronised'", operation.id).n;
      const failed = store.get("SELECT COUNT(*) n FROM relay_jobs j JOIN events e USING(event_key) WHERE e.operation_id=? AND j.state='needs_attention'", operation.id).n;
      store.run('UPDATE operations SET state=?,error=? WHERE id=?', failed ? 'needs_attention' : pending ? 'synchronising' : 'synchronised', failed ? 'A cross-chain update needs attention; the confirmed source transaction is retained.' : null, operation.id);
    }
  }

  async function cycle()
  {
    await sync();
    for (const operation of store.all("SELECT * FROM operations WHERE state='needs_attention' AND raw_tx IS NOT NULL"))
    {
      const receipt = await networks[operation.source_chain].provider.getTransactionReceipt(operation.source_tx);
      if (!receipt)
      {
        store.run("UPDATE operations SET state='pending',error=NULL WHERE id=?", operation.id);
      }
    }
    const operations = store.all("SELECT * FROM operations WHERE state='pending' ORDER BY created_at,id");
    for (const operation of operations)
    {
      if (stopped)
      {
        break;
      }
      try
      {
        await processOperation(operation);
      }
      catch (error)
      {
        store.run("UPDATE operations SET state='needs_attention',error=? WHERE id=?", cleanError(error), operation.id);
      }
      await sync();
    }
  }

  function kick()
  {
    if (working || stopped)
    {
      return working;
    }
    working = cycle().then(() => store.meta('workerError', '')).catch(error =>
    {
      store.meta('workerError', cleanError(error));
    }).finally(() =>
    {
      working = null;
    });
    return working;
  }

  if (options.autoStart !== false)
  {
    timer = setInterval(kick, 1500);
    timer.unref();
    kick();
    autoPayTimer = setInterval(autoPaySweep, 2000);
    autoPayTimer.unref();
    autoPaySweep();
  }

  async function drain()
  {
    if (working)
    {
      await working;
    }
    if (autoPayWorking)
    {
      await autoPayWorking;
    }
    await kick();
    await autoPaySweep();
  }

  async function policyDetails(policyId, viewer)
  {
    const policy = await customer.contract.getPolicy(policyId);
    const assigned = await agent.contract.assignments(policy.holder);
    if (viewer.role === 'customer' && policy.holder.toLowerCase() !== viewer.address.toLowerCase())
    {
      throw new Error('Policy not found');
    }
    if (viewer.role === 'agent' && ((await employment(viewer)).status !== 'employed' || assigned.toLowerCase() !== viewer.address.toLowerCase()))
    {
      throw new Error('Policy not found');
    }
    const current = byAddress(assigned);
    const original = byAddress(policy.onboardingAgent);
    const holder = byAddress(policy.holder);
    const document = store.get('SELECT * FROM documents WHERE policy_id=?', policyId);
    const chainTime = Number((await customer.provider.getBlock('latest')).timestamp);
    const humanAgentAccessRevoked = store.meta(`policy:${policyId}:humanAgentAccessRevoked`) === 'true';
    const statusMeta = store.meta(`policy:${policyId}:status`);
    const status = statusMeta || ['active', 'cancelled', 'settled'][Number(policy.status)];
    const data = {
      policyId,
      reference: document?.reference || policyId,
      plan: Number(policy.plan),
      premium: Number(policy.annualPremium),
      years: Number(policy.yearsCount),
      bonus: Number(policy.bonus),
      issuedAt: Number(policy.issuedAt),
      maturityAt: Number(policy.issuedAt) + Number(policy.yearsCount) * YEAR,
      paidCount: Number(policy.instalmentsPaid),
      paid: Number(policy.instalmentsPaid * policy.annualPremium),
      status,
      fee: Number(policy.fee),
      returnedAmount: Number(policy.returnedAmount),
      termsHash: policy.termsHash,
      terms: document?.text || null,
      chainTime,
      isolationGuarantee: ISOLATION_GUARANTEE,
      humanAgentAccessRevoked,
      originalAgent: original ? await profile(original) : null,
      currentAgent: humanAgentAccessRevoked ? null : (current && (await employment(current)).status === 'employed' ? await profile(current) : null),
      holder: holder ? { id: holder.id, name: holder.name, email: holder.email, phone: holder.phone, username: holder.username } : null
    };
    data.canClaim = data.status === 'active' && chainTime >= data.maturityAt && data.paidCount === data.years;
    data.canCancel = data.status === 'active' && chainTime < data.maturityAt;
    data.autoPaySummary = autoPaySummary(policyId, data);
    data.events = store.all('SELECT chain,tx_hash,name,args,block_number,log_index,event_key FROM events WHERE name IN (\'PolicyPurchased\',\'PremiumPaid\',\'PolicyClosed\',\'AssignmentChanged\') ORDER BY block_number,log_index')
      .filter(event =>
      {
        const args = JSON.parse(event.args);
        return args.policyId === policyId || args.customer?.toLowerCase() === policy.holder.toLowerCase();
      })
      .map(event => (
      {
        ...event,
        args: JSON.parse(event.args),
        relay: store.get('SELECT destination,state,tx_hash,error FROM relay_jobs WHERE event_key=?', event.event_key) || null
      }));
    await Promise.all(data.events.map(async event =>
    {
      event.timestamp = Number((await networks[event.chain].provider.getBlock(event.block_number)).timestamp);
    }));
    data.events.sort((a, b) => a.timestamp - b.timestamp || a.chain.localeCompare(b.chain) || a.block_number - b.block_number || a.log_index - b.log_index);
    return data;
  }

  async function listPolicies(viewer = {})
  {
    if (viewer.role === 'agent' && (await employment(viewer)).status !== 'employed')
    {
      throw new Error('Customer access has been removed.');
    }
    const events = store.all("SELECT args FROM events WHERE chain='customer' AND name='PolicyPurchased' ORDER BY block_number DESC");
    const result = [];
    for (const event of events)
    {
      const args = JSON.parse(event.args);
      if (viewer.role === 'customer' && args.holder.toLowerCase() !== viewer.address.toLowerCase())
      {
        continue;
      }
      if (viewer.role === 'agent' && (await agent.contract.assignments(args.holder)).toLowerCase() !== viewer.address.toLowerCase())
      {
        continue;
      }
      result.push(await policyDetails(args.policyId, viewer));
    }
    return result;
  }

  function issueOrActivatePolicy(payload = {})
  {
    const policyId = payload.policyId;
    const customerId = payload.customerId;
    const planId = payload.planId;
    let aiAgent = store.getAiAgent('AI-AGENT-CORE');
    if (!aiAgent)
    {
      aiAgent = store.saveAiAgent(
      {
        id: 'AI-AGENT-CORE',
        name: 'AI Agent Core',
        modelVersion: 'v2.0-core',
        status: 'active',
        assignedPolicyCount: 1
      });
    }
    else
    {
      aiAgent = store.saveAiAgent(
      {
        id: 'AI-AGENT-CORE',
        assignedPolicyCount: (Number(aiAgent.assigned_policy_count) || 0) + 1
      });
    }
    store.meta(`policy:${policyId}:humanAgentAccessRevoked`, 'true');
    store.meta(`policy:${policyId}:aiAgentId`, 'AI-AGENT-CORE');
    if (planId !== undefined && planId !== null)
    {
      store.meta(`policy:${policyId}:planId`, String(planId));
    }
    if (customerId !== undefined && customerId !== null)
    {
      store.meta(`policy:${policyId}:customerId`, String(customerId));
    }
    store.addAiActionLog(
    {
      policyId: String(policyId),
      customerId: customerId ? String(customerId) : null,
      aiAgentId: 'AI-AGENT-CORE',
      actionType: 'AI_TAKEOVER',
      summary: 'Human agent replaced by AI Agent on policy activation',
      status: 'COMPLETED',
      timestamp: new Date().toISOString()
    });
    return (
    {
      aiAgentId: 'AI-AGENT-CORE',
      humanAgentAccessRevoked: true
    });
  }

  function handleCustomerExit(policyId, reason)
  {
    const summaryText = String(policyId) + String(reason || '');
    const planSummaryHash = crypto.createHash('sha256').update(summaryText).digest('hex');
    store.meta(`policy:${policyId}:status`, 'EXITED');
    store.meta(`policy:${policyId}:exitReason`, String(reason || ''));
    store.meta(`policy:${policyId}:planSummaryHash`, planSummaryHash);
    store.addAiActionLog(
    {
      policyId: String(policyId),
      aiAgentId: 'AI-AGENT-CORE',
      actionType: 'CUSTOMER_EXIT_REDACTION',
      summary: String(reason || ''),
      status: 'COMPLETED'
    });
    return (
    {
      status: 'EXITED',
      planSummaryHash,
      redactedFields: [
        'coverageDetails',
        'riders',
        'nominee',
        'medicalNotes',
        'bankAccountMask'
      ]
    });
  }

  function getPolicyViewForRole(policy, viewerRole, viewerId)
  {
    if (viewerRole === 'TIE_UP_ORG')
    {
      return (
      {
        policyReferenceToken: crypto.randomUUID(),
        mandateStatus: policy && policy.status === 'active' ? 'ACTIVE' : 'INACTIVE',
        firewallProtected: true
      });
    }
    const role = String(viewerRole || '').toUpperCase();
    const isExitedOrCancelled = policy && (policy.status === 'EXITED' || policy.status === 'cancelled' || policy.status === 'exited');
    if (role === 'AGENT' || isExitedOrCancelled)
    {
      const copy = { ...policy };
      copy.coverageDetails = '[REDACTED_POST_EXIT]';
      copy.riders = '[REDACTED_POST_EXIT]';
      copy.nominee = '[REDACTED_POST_EXIT]';
      copy.medicalNotes = '[REDACTED_POST_EXIT]';
      copy.bankAccountMask = '[REDACTED_POST_EXIT]';
      if (role === 'MANAGER' && viewerId)
      {
        const manager = store.getManager(viewerId);
        const stage = manager?.resignation_stage || manager?.resignationStage || manager?.resignationState?.stage || 'NONE';
        if (stage !== 'NONE' || manager?.export_frozen)
        {
          copy.exportFrozen = true;
        }
      }
      return copy;
    }
    if (role === 'MANAGER')
    {
      const copy = { ...policy };
      if (viewerId)
      {
        const manager = store.getManager(viewerId);
        const stage = manager?.resignation_stage || manager?.resignationStage || manager?.resignationState?.stage || 'NONE';
        if (stage !== 'NONE' || manager?.export_frozen)
        {
          copy.exportFrozen = true;
        }
      }
      return copy;
    }
    return policy;
  }

  function advanceManagerResignation(managerId, stepPayload = {})
  {
    let manager = store.getManager(managerId);
    if (!manager)
    {
      const user = store.get('SELECT * FROM users WHERE id=? OR username=?', managerId, String(managerId));
      manager = store.saveManager(
      {
        id: String(managerId),
        name: user?.name || `Manager-${managerId}`,
        userId: user?.id || null,
        resignationStage: 'NONE'
      });
    }
    const currentStage = manager.resignation_stage || 'NONE';
    let step = typeof stepPayload === 'string' ? stepPayload : (stepPayload.step || stepPayload.action || stepPayload.stepName || stepPayload.stage);
    if (!step)
    {
      if (currentStage === 'NONE')
      {
        step = 'DECLARE_INTENT';
      }
      else if (currentStage === 'INTENT_DECLARED')
      {
        step = 'CLEAR_AI_ESCALATIONS';
      }
      else if (currentStage === 'QUEUE_CLEARED')
      {
        step = 'VERIFY_COOLING_OFF';
      }
      else if (currentStage === 'COOLING_OFF_LOCKED')
      {
        step = 'ASSIGN_SUCCESSOR';
      }
      else if (currentStage === 'CUSTODY_HANDOVER_SIGNED')
      {
        step = 'SIGN_NON_COMPETE';
      }
      else if (currentStage === 'NON_COMPETE_ATTESTED')
      {
        step = 'FINALIZE_RESIGNATION';
      }
    }
    const normalizedStep = String(step || '').toUpperCase();
    let completed = [];
    try
    {
      completed = JSON.parse(manager.completed_steps || '[]');
    }
    catch
    {
      completed = [];
    }

    if (normalizedStep === 'DECLARE_INTENT' || normalizedStep === '1')
    {
      if (currentStage !== 'NONE')
      {
        throw new Error(`Cannot execute DECLARE_INTENT when current stage is ${currentStage}`);
      }
      if (!completed.includes('DECLARE_INTENT'))
      {
        completed.push('DECLARE_INTENT');
      }
      manager = store.saveManager(
      {
        id: manager.id,
        resignationStage: 'INTENT_DECLARED',
        exportFrozen: 1,
        initiatedAt: new Date().toISOString(),
        completedSteps: completed
      });
    }
    else if (normalizedStep === 'CLEAR_AI_ESCALATIONS' || normalizedStep === '2')
    {
      if (currentStage !== 'INTENT_DECLARED')
      {
        throw new Error(`Cannot execute CLEAR_AI_ESCALATIONS when current stage is ${currentStage}. Previous step must be completed.`);
      }
      if (stepPayload.pendingApprovals !== undefined && stepPayload.pendingApprovals > 0)
      {
        throw new Error('Pending escalations must be 0 to clear queue');
      }
      if (!completed.includes('CLEAR_AI_ESCALATIONS'))
      {
        completed.push('CLEAR_AI_ESCALATIONS');
      }
      manager = store.saveManager(
      {
        id: manager.id,
        resignationStage: 'QUEUE_CLEARED',
        pendingEscalationsCleared: 1,
        completedSteps: completed
      });
    }
    else if (normalizedStep === 'VERIFY_COOLING_OFF' || normalizedStep === '3')
    {
      if (currentStage !== 'QUEUE_CLEARED')
      {
        throw new Error(`Cannot execute VERIFY_COOLING_OFF when current stage is ${currentStage}. Previous step must be completed.`);
      }
      if (!completed.includes('VERIFY_COOLING_OFF'))
      {
        completed.push('VERIFY_COOLING_OFF');
      }
      manager = store.saveManager(
      {
        id: manager.id,
        resignationStage: 'COOLING_OFF_LOCKED',
        coolingOffDaysRemaining: 0,
        completedSteps: completed
      });
    }
    else if (normalizedStep === 'ASSIGN_SUCCESSOR' || normalizedStep === '4')
    {
      if (currentStage !== 'COOLING_OFF_LOCKED')
      {
        throw new Error(`Cannot execute ASSIGN_SUCCESSOR when current stage is ${currentStage}. Previous step must be completed.`);
      }
      const successorManagerId = stepPayload.successorManagerId || stepPayload.successor_manager_id;
      if (!successorManagerId)
      {
        throw new Error('successorManagerId is required for ASSIGN_SUCCESSOR');
      }
      if (!completed.includes('ASSIGN_SUCCESSOR'))
      {
        completed.push('ASSIGN_SUCCESSOR');
      }
      manager = store.saveManager(
      {
        id: manager.id,
        resignationStage: 'CUSTODY_HANDOVER_SIGNED',
        successorManagerId: String(successorManagerId),
        completedSteps: completed
      });
    }
    else if (normalizedStep === 'SIGN_NON_COMPETE' || normalizedStep === '5')
    {
      if (currentStage !== 'CUSTODY_HANDOVER_SIGNED')
      {
        throw new Error(`Cannot execute SIGN_NON_COMPETE when current stage is ${currentStage}. Previous step must be completed.`);
      }
      const nonCompeteHash = stepPayload.nonCompeteHash || stepPayload.non_compete_hash;
      if (!nonCompeteHash)
      {
        throw new Error('nonCompeteHash is required for SIGN_NON_COMPETE');
      }
      if (!completed.includes('SIGN_NON_COMPETE'))
      {
        completed.push('SIGN_NON_COMPETE');
      }
      manager = store.saveManager(
      {
        id: manager.id,
        resignationStage: 'NON_COMPETE_ATTESTED',
        nonCompeteHash: String(nonCompeteHash),
        completedSteps: completed
      });
    }
    else if (normalizedStep === 'FINALIZE_RESIGNATION' || normalizedStep === '6')
    {
      if (currentStage !== 'NON_COMPETE_ATTESTED')
      {
        throw new Error(`Cannot execute FINALIZE_RESIGNATION when current stage is ${currentStage}. Previous step must be completed.`);
      }
      if (!completed.includes('FINALIZE_RESIGNATION'))
      {
        completed.push('FINALIZE_RESIGNATION');
      }
      manager = store.saveManager(
      {
        id: manager.id,
        resignationStage: 'FINALIZED_REVOKED',
        completedSteps: completed
      });
      store.addAiActionLog(
      {
        policyId: 'N/A',
        managerId: manager.id,
        aiAgentId: 'AI-AGENT-CORE',
        actionType: 'MANAGER_RESIGNATION_FINALIZED',
        summary: `Manager ${manager.id} resignation finalized and revoked`,
        status: 'COMPLETED',
        timestamp: new Date().toISOString()
      });
    }
    else
    {
      throw new Error(`Unknown resignation step: ${step}`);
    }

    const updated = store.getManager(manager.id);
    return (
    {
      ...updated,
      resignationState: {
        stage: updated.resignation_stage,
        exportFrozen: Boolean(updated.export_frozen),
        coolingOffDaysRemaining: updated.cooling_off_days_remaining,
        pendingEscalationsCleared: Boolean(updated.pending_escalations_cleared),
        successorManagerId: updated.successor_manager_id,
        nonCompeteHash: updated.non_compete_hash,
        initiatedAt: updated.initiated_at,
        completedSteps: completed
      }
    });
  }

  async function getManagerOversightDashboard(managerId)
  {
    let manager = store.getManager(managerId);
    if (!manager)
    {
      const user = store.get('SELECT * FROM users WHERE id=? OR username=?', managerId, String(managerId));
      if (user)
      {
        manager = store.saveManager(
        {
          id: String(user.id),
          name: user.name,
          userId: user.id,
          resignationStage: 'NONE'
        });
      }
    }
    if (!manager)
    {
      throw new Error('Manager not found');
    }
    if (manager.resignation_stage === 'FINALIZED_REVOKED')
    {
      throw new Error('Manager access has been revoked');
    }
    const policies = await listPolicies(
    {
      role: 'admin'
    });
    return (
    {
      customers: store.all("SELECT * FROM users WHERE role='customer'"),
      policies,
      aiActionLogs: store.listAiActionLogs(
      {}),
      securityAuditFeed: store.listPartnerBanks()
    });
  }

  return (
  {
    store,
    networks,
    events,
    faults,
    getUser,
    byAddress,
    signer,
    profile,
    employment,
    addUser,
    enqueue,
    drain,
    sync,
    policyDetails,
    listPolicies,
    configureAutoPay,
    runAutoPayNow,
    autoPayDetails,
    evaluateAutoPay,
    autoPaySweep,
    assistant,
    ISOLATION_GUARANTEE,
    defaultAutoPayConfig,
    nextAutoPayRun,
    autoPayBadge,
    autoPaySummary,
    issueOrActivatePolicy,
    handleCustomerExit,
    getPolicyViewForRole,
    advanceManagerResignation,
    getManagerOversightDashboard,
    async close()
    {
      stopped = true;
      clearInterval(timer);
      clearInterval(autoPayTimer);
      if (working)
      {
        await working;
      }
      if (autoPayWorking)
      {
        await autoPayWorking;
      }
      await networks.close();
      store.close();
    }
  });
}

module.exports = {
  createApplication,
  PLANS,
  YEAR,
  terms,
  cleanError,
  ISOLATION_GUARANTEE,
  AUTO_PAY_SCHEDULE_MODES
};
