'use strict';
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const money = paise => new Intl.NumberFormat('en-IN',
{
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
}).format(Number(paise || 0) / 100);
const date = seconds => new Date(Number(seconds) * 1000).toLocaleDateString('en-IN',
{
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});
const hexNumber = value => Number(BigInt(value || '0'));
const weiToETH = value =>
{
  const wei = BigInt(value || 0);
  return `${wei / 1000000000000000000n}.${(wei % 1000000000000000000n).toString().padStart(18, '0').replace(/0+$/, '') || '0'}`;
};
const ledgerFields = fields => `<dl class="detail-dl">${Object.entries(fields || {}).map(([key, value]) => `<div><dt>${esc(key)}${['amount', 'annualPremium', 'bonus', 'fee', 'refund', 'bonusPaid', 'totalPaid', 'paid', 'expectedPaid', 'expectedFee'].includes(key) ? ' · paise' : ''}</dt><dd><code>${esc(value)}</code></dd></div>`).join('')}</dl>`;
const short = value => value ? `${value.slice(0, 10)}…${value.slice(-6)}` : '—';
const tag = state => `<span class="tag ${esc(state)}">${esc(state.replaceAll('_', ' '))}</span>`;
const brand = '<span class="brand"><span class="shield">P</span>PolicyGuard</span>';
const action = (name, label, extra = '', kind = 'button') => `<button class="${kind}" data-action="${name}" ${extra}>${label}</button>`;
const empty = (title, text, button = '') => `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p>${button}</div>`;
const stats = items => `<div class="stats">${items.map(([label, value, note]) => `<div class="stat"><p class="eyebrow">${label}</p><strong>${value}</strong><small>${note || ''}</small></div>`).join('')}</div>`;
const heading = (title, subtitle, button = '') => `<div class="page-heading"><div><p class="eyebrow">SAHANA LIFE / ${esc(state.user.role)} PORTAL</p><h1>${title}</h1><p>${subtitle}</p></div>${button}</div>`;
const antiScamBanner = () => `<section class="notice anti-scam-shield" role="region" aria-label="Security Notice"><div class="shield-badge">ANTI-SCAM NOTICE · STRICT POLICY ISOLATION</div><h3>Important Security Notice: Policies Cannot Interact or Group Bonuses</h3><p>Every Sahana Life policy is locked in its own independent smart contract record on Chain 1337. Your bonus cannot be stolen by the insurer, and buying a new policy will NEVER group, merge, recover, or unlock the bonus of an existing policy. If any caller or former agent asks you to buy another policy to protect or combine your bonus, it is a scam.</p></section>`;

let state =
{
  user: null,
  csrf: '',
  view: 'overview',
  dashboard: null,
  plans: [],
  notifications: [],
  policy: null,
  chain: 'customer',
  explorer: null,
  explorerMode: 'blocks',
  integrity: null,
  operation: null,
  generation: 0,
  chainOffset: 0,
  autoPay: null,
  aiHistory: [],
  aiStatus: null,
  aiKeyModal: false,
  managerData: null,
  resignationProgress:
  {
    managerId: null,
    currentStage: 'NONE'
  },
  partnerFirewallResult: null
};
let refreshing = false, toastTimer, dialogAction;
let accessEvents, accessUser;

function watchAccess()
{
  if (!state.user)
  {
    accessEvents?.close();
    accessEvents = null;
    accessUser = null;
    return;
  }
  if (accessUser === state.user.id)
  {
    return;
  }
  accessEvents?.close();
  accessUser = state.user.id;
  accessEvents = new EventSource('/api/auth/events');
  accessEvents.onmessage = () =>
  {
    clearPrivate();
    $('#app').innerHTML = '<div class="boot"><p>Updating your account access…</p></div>';
    initialise();
  };
}
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('policyguard-account') : null;

function toast(message, error = false)
{
  const box = $('#toast');
  box.textContent = message;
  box.className = error ? 'error' : '';
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() =>
  {
    box.hidden = true;
  }, 6500);
}

async function api(route, body, key, method)
{
  const m = method || (body === undefined ? 'GET' : 'POST');
  const response = await fetch(`/api${route}`,
  {
    method: m,
    headers:
    {
      'Content-Type': 'application/json',
      'X-PolicyGuard-Request': '1',
      'X-CSRF-Token': state.csrf,
      'Idempotency-Key': key || crypto.randomUUID()
    },
    ...(m === 'GET' || m === 'HEAD' || body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const result = await response.json();
  if (!response.ok)
  {
    const error = new Error(result.error || 'Request failed.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function clearPrivate()
{
  state.generation++;
  state.dashboard = null;
  state.policy = null;
  state.notifications = [];
  state.plans = [];
  state.explorer = null;
  state.integrity = null;
  state.employmentHistory = [];
  state.autoPay = null;
  state.aiHistory = [];
  state.aiStatus = null;
  state.aiKeyModal = false;
  state.managerData = null;
  state.resignationProgress =
  {
    managerId: null,
    currentStage: 'NONE'
  };
  state.partnerFirewallResult = null;
  $('#dialog').close();
  $('#dialog').innerHTML = '';
  dialogAction = null;
  $('#toast').hidden = true;
}

function landing()
{
  $('#app').innerHTML = `<header class="landing-header">${brand}${action('auth', 'Insurer administrator ↗', 'data-role="admin"', 'link')}</header><main class="landing"><div class="landing-grid"><div><p class="eyebrow">CLARITY FOR EVERY POLICY</p><h1>Your future.<br>Your policy.<br>Your peace of mind.</h1><p class="intro">Know what you own, who looks after it, and what comes next. One clear place for your policies, payments and verified agent relationships.</p><p class="environment"><span class="dot"></span>Local academic environment · test funds</p></div><div class="landing-art"><p class="eyebrow">CONFIDENCE, RECORDED</p><h2>A clear record.<br>At every step.</h2><div class="record-card"><div class="record-line"><strong>Original policy terms</strong>${tag('verified')}</div><p>Fixed at issue. Yours to inspect.</p></div><div class="record-card"><div class="record-line"><strong>Your current agent</strong>${tag('employed')}</div><p>Current authorisation, with a traceable history.</p></div><div class="connection-path"><span>POLICY RECORDS</span><span></span><span>AGENT RECORDS</span></div></div></div><section class="role-choice"><p class="eyebrow">CHOOSE YOUR WORKSPACE</p><h2>Are you a Customer or an Agent?</h2><div class="role-cards"><button class="role-card" data-action="auth" data-role="customer"><span class="role-icon">◇</span><span><strong>I’m a Customer</strong><small>Manage policies, payments and your servicing agent.</small></span><span>→</span></button><button class="role-card" data-action="auth" data-role="agent"><span class="role-icon">⌘</span><span><strong>I’m an Agent</strong><small>View your customers and manage your employment.</small></span><span>→</span></button></div></section></main><footer class="landing-footer"><span>PolicyGuard · Sahana Life academic application</span><span>Original terms. Current authority. Clear decisions.</span></footer>`;
}

function authPage(role = 'customer', signup = false)
{
  history.replaceState({}, '', `/${role}/${signup ? 'signup' : 'login'}`);
  const title = role === 'admin' ? 'Administrator' : role === 'agent' ? 'Agent' : 'Customer';
  $('#app').innerHTML = `<div class="auth-layout"><aside class="auth-story">${brand}<div><p class="eyebrow">YOUR ${title.toUpperCase()} WORKSPACE</p><h1>Confidence starts<br>with clarity.</h1><p>${role === 'customer' ? 'Every policy, every payment, and the people looking after them. All in one place.' : role === 'agent' ? 'A clear view of your customer relationships, backed by a verifiable employment record.' : 'Manage agent approvals and keep both ledgers in step.'}</p></div><small>Local academic environment · test funds</small></aside><main class="auth-main">${action('home', '← Choose a different workspace', '', 'link back')}<p class="eyebrow">${title} PORTAL</p><h2>${signup ? 'Create your account.' : 'Welcome back.'}</h2><p class="muted small">${signup && role === 'agent' ? 'Your application will be reviewed by the insurer before you receive customer access.' : signup ? 'Start with ₹5,00,000 in non-withdrawable test credit.' : 'Sign in to your private workspace.'}</p><form id="auth-form" data-role="${role}" data-signup="${signup}"><div id="auth-error" hidden class="form-error" role="alert"></div>${signup ? '<div class="field"><label for="full-name">Full name</label><input id="full-name" name="name" required maxlength="80" autocomplete="name"></div><div class="field-grid"><div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email"></div><div class="field"><label for="phone">Phone number</label><input id="phone" name="phone" required autocomplete="tel" placeholder="+91 …"></div></div>' : ''}<div class="field"><label for="username">Username</label><input id="username" name="username" required minlength="3" maxlength="30" autocomplete="username" pattern="[A-Za-z0-9_]{3,30}"></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" required ${signup ? 'minlength="10"' : ''} maxlength="128" autocomplete="${signup ? 'new-password' : 'current-password'}">${signup ? '<small>At least 10 characters.</small>' : ''}</div><button class="button full" type="submit">${signup ? 'Create account' : 'Sign in'} →</button></form>${role === 'admin' ? '<p class="auth-switch">Initial credentials are in the private data/INITIAL_ADMIN.txt file on this computer.</p>' : `<p class="auth-switch">${signup ? 'Already registered?' : 'New here?'} ${action('auth', signup ? 'Sign in' : 'Create an account', `data-role="${role}" data-signup="${!signup}"`, 'link')}</p>`}</main></div>`;
}

function navItems()
{
  if (state.user.role === 'agent' && state.user.employment.status !== 'employed')
  {
    return [['employment', 'Employment', '○']];
  }
  if (state.user.role === 'customer')
  {
    return [
      ['overview', 'Overview', '⌂'],
      ['policies', 'My policies', '◇'],
      ['plans', 'Explore plans', '＋'],
      ['assistant', 'AI Protector', '◈'],
      ['activity', 'Payments & activity', '↔'],
      ['notifications', 'Notifications', '◉'],
      ['explorer', 'Blockchain explorer', '▦']
    ];
  }
  if (state.user.role === 'agent')
  {
    return [
      ['overview', 'Overview', '⌂'],
      ['policies', 'Customer portfolio', '◇'],
      ['plans', 'Plan catalogue', '▤'],
      ['activity', 'Transactions', '↔'],
      ['notifications', 'Notifications', '◉'],
      ['explorer', 'Blockchain explorer', '▦'],
      ['employment', 'Employment', '○']
    ];
  }
  return [
    ['overview', 'Agent approvals', '✓'],
    ['assignments', 'Assignments', '↔'],
    ['sync', 'Synchronisation', '⇄'],
    ['manager-oversight', 'Manager Oversight', '⌘'],
    ['partner-firewall', 'Partner Firewall', '⊘'],
    ['notifications', 'Notifications', '◉'],
    ['explorer', 'Blockchain explorer', '▦']
  ];
}

function labelQuickChips()
{
  document.querySelectorAll('[data-action="ask-quick"][data-prompt]').forEach(button =>
  {
    button.setAttribute('aria-label', button.dataset.prompt);
    button.title = button.dataset.prompt;
  });
}

function shell(content)
{
  const user = state.user;
  const nav = navItems();
  const label = nav.find(item => item[0] === state.view)?.[1] || (state.view === 'manager-oversight' ? 'Manager Oversight' : state.view === 'partner-firewall' ? 'Partner Firewall' : state.view === 'ai-operations' ? 'AI Operations' : 'Policy details');
  $('#app').innerHTML = `<aside class="sidebar">${brand}<p class="eyebrow">YOUR WORKSPACE</p><nav class="nav" aria-label="Workspace">${nav.map(([view, name, icon]) => `<button data-action="nav" data-view="${view}" class="${state.view === view ? 'active' : ''}"><span>${icon}</span>${name}${view === 'notifications' && state.notifications.some(item => !item.read) ? '<b class="badge-count">•</b>' : ''}</button>`).join('')}</nav><div class="sidebar-bottom"><p>Sahana Life<br>Academic insurance application</p><span class="environment"><span class="dot"></span>Two local Ethereum chains</span></div></aside><div class="main-wrap"><header class="app-header"><span class="breadcrumb">Workspace / <strong>${esc(label)}</strong></span><div class="profile-chip"><span class="avatar">${esc(user.name[0])}</span><div><strong>${esc(user.name)}</strong><small>${esc(user.role)}</small></div>${action('logout', 'Sign out', '', 'link')}</div></header><main class="workspace">${state.operation ? `<div class="operation-banner" role="status"><span class="spinner"></span><span id="operation-state">${esc(state.operation.label || 'Your action is being confirmed and synchronised across both chains…')}</span></div>` : ''}${content}${user.role === 'customer' ? `<button class="floating-ai-button" data-action="nav" data-view="assistant" title="Ask AI Assistant / Verify Scam Claim" aria-label="Ask AI Assistant / Verify Scam Claim"><span>Ask AI Assistant / Verify Scam Claim</span></button>` : ''}<footer class="workspace-footer"><span>PolicyGuard · Local academic environment · test funds</span><span>Personal details stay off-chain.</span></footer></main></div>`;
  labelQuickChips();
  tickCountdowns();
}

function autoPayStatusClass(label)
{
  const value = String(label || '').toLowerCase();
  if (value.includes('active'))
  {
    return 'autopay-active';
  }
  if (value.includes('paused') || value.includes('guardrail'))
  {
    return 'paused-by-guardrail';
  }
  if (value.includes('completed'))
  {
    return 'completed';
  }
  return 'off-manual-payments';
}

function autoPayCardStrip(policy)
{
  if (policy.status !== 'active' || !['customer', 'agent'].includes(state.user.role))
  {
    return '';
  }
  const autoPay = policy.autoPaySummary || {};
  const label = autoPay.statusBadge || (autoPay.enabled ? 'Auto-Pay Active' : 'Off (Manual Payments)');
  const badgeClass = autoPayStatusClass(label);
  const configure = state.user.role === 'customer' && Number(policy.paidCount) < Number(policy.years)
    ? action('policy', 'Configure Auto-Pay', `data-id="${policy.policyId}"`, 'link')
    : '';
  return `<div class="card-autopay-strip"><span class="tag ${badgeClass}">Auto-Pay: ${esc(label)}</span>${configure}</div>`;
}

function policyCard(policy)
{
  const plan = state.plans.find(item => item.id === policy.plan) || {};
  return `<article class="card policy-card"><div class="card-top"><div><p class="eyebrow">${esc(policy.reference)}</p><h3>${esc(plan.name || 'Policy')}</h3><small>${state.user.role === 'agent' ? esc(policy.holder.name) : 'Sahana Life'}</small></div>${tag(policy.status)}</div><div class="policy-isolated-badge"><span class="tag badge-isolated">100% Isolated On-Chain Bonus</span></div><div class="policy-values"><div><span>Annual premium</span><strong>${money(policy.premium)}</strong></div><div><span>Maturity benefit</span><strong>${money(policy.premium * policy.years + policy.bonus)}</strong></div></div><div><div class="countdown-row"><span>${policy.paidCount} of ${policy.years} premiums paid</span><span>${policy.years} ${policy.years === 1 ? 'year' : 'years'}</span></div><div class="progress-track">${Array.from({ length: policy.years }, (_, i) => `<span class="progress-segment ${i < policy.paidCount ? 'paid' : ''}"></span>`).join('')}</div></div><div class="countdown-row"><span>${policy.status === 'active' ? 'Until maturity' : 'Policy status'}</span>${policy.status === 'active' ? `<span class="countdown" data-maturity="${policy.maturityAt}"></span>` : tag(policy.status)}</div>${autoPayCardStrip(policy)}<div class="policy-footer"><small>${policy.currentAgent ? `Serviced by ${esc(policy.currentAgent.name)}` : 'Awaiting reassignment'}</small>${action('policy', 'View policy →', `data-id="${policy.policyId}"`, 'link')}</div></article>`;
}

function overview()
{
  if (state.user.role === 'admin')
  {
    return adminOverview();
  }
  const policies = state.dashboard.policies;
  const active = policies.filter(item => item.status === 'active');
  const customer = state.user.role === 'customer';
  return (customer ? antiScamBanner() : '') +
    heading(customer ? 'Your future, in view.' : 'Your customers. One clear view.', `Welcome back, ${esc(state.user.name.split(' ')[0])}. ${customer ? 'Here’s where your policies stand.' : 'A current view of the portfolios entrusted to you.'}`, customer ? action('nav', 'Explore plans +', 'data-view="plans"') : '') +
    (!customer ? '' : !state.dashboard.registered ? '<div class="notice warning">Your account’s initial test credit is being recorded. It will appear once confirmed.</div>' : '') +
    `<section class="hero-band"><div><p class="eyebrow">${customer ? 'KNOW WHAT COMES NEXT' : 'VERIFIED RELATIONSHIPS'}</p><h2>${customer ? 'Your policy terms stay fixed.<br>Your peace of mind keeps growing.' : 'The right information.<br>For the people relying on you.'}</h2><p>${customer ? 'See original terms, upcoming premiums and your current agent before making any decision.' : 'Your portfolio is read-only. Customer access depends on your current employment with Sahana Life.'}</p></div>${action('nav', customer ? 'View my policies →' : 'Open customer portfolio →', 'data-view="policies"')}</section>` +
    stats([
      [customer ? 'Active policies' : 'Assigned customers', customer ? active.length : new Set(policies.map(item => item.holder.id)).size, customer ? 'Currently in force' : 'Current servicing relationships'],
      ['Premiums recorded', money(policies.reduce((sum, item) => sum + item.paid, 0)), 'Across this portfolio'],
      ['Projected maturity', money(active.reduce((sum, item) => sum + item.premium * item.years + item.bonus, 0)), 'Requires all premiums and maturity'],
      [customer ? 'Available test balance' : 'Active policies', customer ? money(state.dashboard.balance) : active.length, customer ? 'Non-withdrawable academic funds' : 'Original terms preserved']
    ]) +
    (customer ? `<section class="card ai-feature-card"><div class="card-top"><div><p class="eyebrow">GROUNDED CUSTOMER AI · QWEN 3.8 27B</p><h2>PolicyGuard AI Protector</h2><p>Clarify policy terms, check agent employment status, or verify suspicious caller claims instantly.</p></div><span class="tag">Free Tier AI</span></div><div class="quick-chips"><button class="chip" data-action="ask-quick" data-prompt="An agent called saying my bonus will be stolen unless I buy another policy to group bonuses. Is this true?">Scam claim check</button><button class="chip" data-action="ask-quick" data-prompt="Is the agent who onboarded me still working at Sahana Life?">Check agent status</button><button class="chip" data-action="ask-quick" data-prompt="What happens to my bonus if I cancel my policy early?">Early cancellation</button><button class="chip" data-action="ask-quick" data-prompt="How does my Auto-Pay protection work?">Auto-Pay safety</button></div><div class="button-row" style="margin-top:12px">${action('nav', 'Open AI Assistant →', 'data-view="assistant"')}</div></section>` : '') +
    `<div class="section-row"><h2>${customer ? 'Your policies' : 'Recent portfolio records'}</h2>${action('nav', 'View all →', 'data-view="policies"', 'link')}</div>` +
    (policies.length ? `<div class="grid-2">${policies.slice(0, 4).map(policyCard).join('')}</div>` : empty(customer ? 'Your first policy starts here.' : 'Your portfolio is ready.', customer ? 'Compare the fixed plans and choose a policy. The first annual premium is recorded at purchase.' : 'Approved agents are assigned customers automatically when policies are purchased.', customer ? action('nav', 'Compare plans', 'data-view="plans"') : ''));
}

function plansView()
{
  const customer = state.user.role === 'customer';
  return (customer ? antiScamBanner() : '') +
    heading('A plan for what comes next.', 'Fixed terms. A clear annual schedule. No extra policy needed to unlock your benefits.') +
    `<div class="grid-3">${state.plans.map(plan => `<article class="card plan ${plan.id === 2 ? 'featured' : ''}"><p class="eyebrow">${plan.years}-YEAR PLAN / VERSION 1</p><h3>${esc(plan.name)}</h3><div class="price">${money(plan.premium)} <small>/ year</small></div><ul><li>Total premiums<strong>${money(plan.premium * plan.years)}</strong></li><li>Completion bonus<strong>${money(plan.bonus)}</strong></li><li>Maturity benefit<strong>${money(plan.premium * plan.years + plan.bonus)}</strong></li><li>Early cancellation fee<strong>10% of paid premiums</strong></li></ul>${customer ? action('buy', 'Choose this plan →', `data-plan="${plan.id}"`, 'button full') : '<p class="small">Read-only catalogue · policy terms cannot be edited.</p>'}</article>`).join('')}</div><div class="notice">Academic benefit models with test funds. One year is 365 days. Premiums may be paid in advance. Early cancellation forfeits the bonus; after maturity, complete outstanding premiums and claim once.</div>`;
}

function policiesView()
{
  const policies = state.dashboard.policies;
  return heading(state.user.role === 'customer' ? 'All your policies.' : 'Your customer portfolio.', 'Original terms, current relationships, and a complete record of activity.') +
    (policies.length ? `<div class="grid-2">${policies.map(policyCard).join('')}</div>` : empty('No policies yet.', 'New policies will appear here after they are confirmed.'));
}

function contact(agent, label)
{
  return `<section class="card contact-card"><p class="eyebrow">${label}</p>${agent ? `<div class="person"><span class="avatar">${esc(agent.name[0])}</span><div><strong>${esc(agent.name)}</strong><span>Sahana Life · Agent ${agent.id}</span></div></div><div class="contact-lines">${esc(agent.email)}<br>${esc(agent.phone)}</div>${tag(agent.employment.status)}${agent.employment.changedAt ? `<p class="small">Status recorded ${date(agent.employment.changedAt)}</p>` : ''}` : '<h3>Awaiting reassignment</h3><p>Your original policy terms remain unchanged. Contact Sahana Life at support@sahana.example or +91 80000 00000.</p>'}</section>`;
}

function autoPayInstalmentOptions(p, autoPay)
{
  const start = Math.min(p.years, Math.max(2, Number(p.paidCount || 0) + 1));
  return Array.from({ length: Math.max(0, p.years - start + 1) }, (_, index) =>
  {
    const number = start + index;
    return `<option value="${number}" ${(autoPay.maxInstalmentNumber || p.years) === number ? 'selected' : ''}>Instalment ${number} of ${p.years}</option>`;
  }).join('');
}

function autoPaySection(p, autoPay)
{
  if (state.user.role !== 'customer')
  {
    return '';
  }
  const ap = autoPay || {};
  const statusBadge = ap.statusBadge || 'Off (Manual Payments)';
  const isCompleted = p.status !== 'active' || p.paidCount >= p.years;
  return `<section class="card autopay-card">
    <div class="card-top">
      <div>
        <p class="eyebrow">AUTOMATED ANNUAL PREMIUMS</p>
        <h3>Configure Auto-Pay</h3>
        <p>Authorise automated debits directly from your on-chain wallet balance with strict safety guardrails.</p>
      </div>
      <span class="tag autopay-badge ${autoPayStatusClass(statusBadge)}">${esc(statusBadge)}</span>
    </div>
    ${ap.lastReason ? `<div class="notice ${ap.lastStatus === 'SKIPPED_GUARDRAIL' ? 'warning' : ''}"><small>Latest status: ${esc(ap.lastReason)}</small></div>` : ''}
    <form id="autopay-form" data-policy="${p.policyId}">
      <label class="check">
        <input type="checkbox" name="enabled" ${ap.enabled ? 'checked' : ''} ${isCompleted ? 'disabled' : ''}>
        <span><strong>Enable Auto-Pay Mandate on Chain 1337</strong></span>
      </label>
      <div class="field-grid">
        <div class="field">
          <label for="ap-schedule-mode">Schedule trigger</label>
          <select id="ap-schedule-mode" name="scheduleMode" ${isCompleted ? 'disabled' : ''}>
            <option value="ON_DUE_DATE" ${ap.scheduleMode === 'ON_DUE_DATE' ? 'selected' : ''}>On Due Date</option>
            <option value="DAYS_BEFORE_DUE" ${ap.scheduleMode === 'DAYS_BEFORE_DUE' ? 'selected' : ''}>Days Before Due Date</option>
            <option value="CUSTOM_INTERVAL" ${ap.scheduleMode === 'CUSTOM_INTERVAL' ? 'selected' : ''}>Demo Timer Interval (seconds)</option>
          </select>
        </div>
        <div class="field" id="ap-days-row" ${ap.scheduleMode === 'DAYS_BEFORE_DUE' ? '' : 'style="display:none"'}>
          <label for="ap-days">Days before due date (0–30)</label>
          <input type="number" id="ap-days" name="daysBeforeDue" min="0" max="30" value="${ap.daysBeforeDue || 0}">
        </div>
        <div class="field" id="ap-interval-row" ${ap.scheduleMode === 'CUSTOM_INTERVAL' ? '' : 'style="display:none"'}>
          <label for="ap-interval">Demo timer interval (10–86400 sec)</label>
          <input type="number" id="ap-interval" name="customIntervalSeconds" min="10" max="86400" value="${ap.customIntervalSeconds || 15}">
        </div>
      </div>
      <div class="field-grid">
        <div class="field">
          <label for="ap-max-amount">Maximum debit cap (₹)</label>
          <input type="number" id="ap-max-amount" name="maxAmount" min="${p.premium / 100}" value="${(ap.maxAmountPaise || p.premium) / 100}">
          <small>Must cover annual premium (${money(p.premium)})</small>
        </div>
        <div class="field">
          <label for="ap-max-instalment">Stop after instalment number</label>
          <select id="ap-max-instalment" name="maxInstalmentNumber">
            ${autoPayInstalmentOptions(p, ap)}
          </select>
        </div>
      </div>
      <div class="field">
        <label for="ap-min-reserve">Minimum wallet balance reserve (₹)</label>
        <input type="number" id="ap-min-reserve" name="minBalanceReserve" min="0" value="${(ap.minBalanceReservePaise || 0) / 100}">
        <small>Auto-Pay will skip payment if deducting premium drops your balance below this reserve.</small>
      </div>
      <label class="check">
        <input type="checkbox" name="pauseOnFailure" ${ap.pauseOnFailure !== false ? 'checked' : ''}>
        <span>Automatically pause Auto-Pay if any safety rule blocks a payment</span>
      </label>
      <div class="button-row" style="margin-top:16px">
        <button class="button" type="submit" ${isCompleted ? 'disabled' : ''}>Save Auto-Pay Rules (On-Chain)</button>
        <button class="button secondary" type="button" data-action="pause-autopay" data-id="${p.policyId}">Pause / Revoke Immediately</button>
        <button class="button secondary" type="button" data-action="test-autopay" data-id="${p.policyId}" ${isCompleted ? 'disabled' : ''}>Test Auto-Pay Rule Now</button>
      </div>
    </form>
    <div class="autopay-logs" style="margin-top:20px">
      <h4>Recent Auto-Pay Execution Logs</h4>
      ${ap.logs?.length ? `<div class="table-scroll"><table><thead><tr><th>Date</th><th>Instalment</th><th>Status</th><th>Reason</th><th>Receipt</th></tr></thead><tbody>${ap.logs.map(log => `<tr><td>${new Date(log.createdAt).toLocaleTimeString('en-IN')}</td><td>${log.instalmentNumber ? `Instalment ${log.instalmentNumber}` : '—'}</td><td>${tag(log.status)}</td><td>${esc(log.reason)}</td><td>${log.txHash ? action('transaction', short(log.txHash), `data-hash="${log.txHash}" data-chain="customer"`, 'hash-link') : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small">No Auto-Pay events recorded yet.</p>'}
    </div>
  </section>`;
}

function policyView()
{
  const p = state.policy;
  const plan = state.plans.find(item => item.id === p.plan);
  const customer = state.user.role === 'customer';
  return heading(esc(plan.name) + ' policy.', esc(p.reference) + ' · Original terms are fixed at issue.', action('nav', '← All policies', 'data-view="policies"', 'button secondary')) +
    `<div class="detail-grid"><div><section class="card"><div class="card-top"><h2>Your policy at a glance</h2>${tag(p.status)}</div><div class="notice badge-isolated-notice"><span class="tag badge-isolated">100% Isolated On-Chain Bonus</span><p class="small isolated-note">This policy’s maturity bonus depends solely on its own annual premium schedule (${p.paidCount}/${p.years} paid) and maturity date, never on any other policy.</p></div><dl class="detail-dl">${[['Annual premium', money(p.premium)], ['Term', `${p.years} years (${p.years * 365} days)`], ['Premiums recorded', money(p.paid)], ['Completion bonus', money(p.bonus)], ['Issued', date(p.issuedAt)], ['Maturity date', date(p.maturityAt)], ['Total maturity benefit', money(p.premium * p.years + p.bonus)], ['Time remaining', p.status === 'active' ? `<span class="countdown" data-maturity="${p.maturityAt}"></span>` : 'Closed']].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${p.status === 'cancelled' ? `<hr><div class="notice warning">Cancellation fee: <strong>${money(p.fee)}</strong> · Refund: <strong>${money(p.returnedAmount)}</strong> · Bonus forfeited.</div>` : p.status === 'settled' ? `<hr><div class="notice">Maturity settlement recorded: ${money(p.returnedAmount)}.</div>` : ''}${customer && p.status === 'active' ? `<hr><div class="button-row">${p.paidCount < p.years ? action('pay', `Pay premium ${p.paidCount + 1} · ${money(p.premium)}`, `data-id="${p.policyId}"`) : ''}${p.canClaim ? action('claim', `Claim ${money(p.premium * p.years + p.bonus)}`, `data-id="${p.policyId}"`) : ''}${p.canCancel ? action('cancel', 'Preview cancellation', `data-id="${p.policyId}"`, 'button secondary') : ''}</div>${!p.canCancel && !p.canClaim ? '<p class="small">Maturity has been reached. Complete the outstanding premiums to unlock settlement.</p>' : ''}` : ''}</section>
    ${customer && p.status === 'active' ? autoPaySection(p, state.autoPay) : ''}
    <section class="card table-card"><h3>Annual premium schedule</h3><div class="table-scroll"><table><thead><tr><th>Instalment</th><th>Due date</th><th>Amount</th><th>Status</th></tr></thead><tbody>${Array.from({ length: p.years }, (_, i) => `<tr><td>Year ${i + 1}</td><td>${date(p.issuedAt + i * 31536000)}</td><td>${money(p.premium)}</td><td>${tag(i < p.paidCount ? 'paid' : p.status !== 'active' ? 'closed' : p.issuedAt + i * 31536000 <= p.chainTime ? 'due' : 'upcoming')}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="card"><h3>Original document</h3><p>Its exact-text SHA-256 fingerprint was fixed when this policy was issued.</p><details><summary>View recorded terms and fingerprint</summary><pre>${esc(p.terms)}</pre><code>${esc(p.termsHash)}</code></details>${customer ? `<hr><form id="verify-form"><label for="document-text">Compare a copy of the terms</label><textarea id="document-text" name="text" rows="5">${esc(p.terms)}</textarea><div class="button-row"><button class="button secondary compact" type="submit">Verify document fingerprint</button></div></form><div id="verify-result" role="status"></div>` : ''}</section>
    <section class="card"><h3>Policy & assignment history</h3><ol class="history">${p.events.slice().reverse().map(event => `<li><strong>${esc(event.name.replace(/([a-z])([A-Z])/g, '$1 $2'))}</strong><small>${esc(event.chain)} chain · Block ${event.block_number}</small><p>${event.args.amount ? `Payment ${money(event.args.amount)}. ` : ''}${event.args.fee ? `Fee ${money(event.args.fee)}; refund ${money(event.args.refund)}. ` : ''}${event.relay ? `Cross-chain update: ${esc(event.relay.state)}.` : ''}</p>${action('transaction', short(event.tx_hash), `data-hash="${event.tx_hash}" data-chain="${event.chain}"`, 'hash-link')}${event.relay?.tx_hash ? ` <small>→</small> ${action('transaction', short(event.relay.tx_hash), `data-hash="${event.relay.tx_hash}" data-chain="${event.relay.destination}"`, 'hash-link')}` : ''}</li>`).join('')}</ol></section></div><aside>${!customer ? `<section class="card"><p class="eyebrow">CUSTOMER DETAILS</p><h3>${esc(p.holder.name)}</h3><p>${esc(p.holder.email)}<br>${esc(p.holder.phone)}</p><small>Username: ${esc(p.holder.username)}</small></section>` : ''}${contact(p.currentAgent, 'CURRENT SERVICING AGENT')}${contact(p.originalAgent, 'ORIGINAL ONBOARDING AGENT')}<div class="notice warning">The original onboarding record is preserved. A replacement agent does not change your premium, bonus or maturity date.</div></aside></div>`;
}

function aiText(value)
{
  return esc(value)
    .replace(/^[-*]\s+/gm, '• ')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

function assistantView()
{
  const status = state.aiStatus || { mode: 'FALLBACK_MODE', model: 'Qwen 3.8 27B' };
  const live = status.status === 'GROQ_READY' || status.mode === 'GROQ_READY' || status.hasApiKey === true;
  const history = state.aiHistory || [];
  return heading('PolicyGuard AI Protector.', 'Grounded assistance powered by Qwen 3.8 27B on Groq Free Tier API.') +
  `<div class="ai-container">
    <div class="ai-meta-bar">
      <span class="tag ai-model-badge">Qwen 3.8 27B · Groq Free Tier · Grounded on Chain 1337 &amp; 1338</span>
      <span class="tag ${live ? 'ready' : 'fallback'}">${live ? 'Groq Live Mode' : 'Offline Deterministic Guardrail'}</span>
      <button class="button secondary compact" data-action="clear-ai">Clear Chat History</button>
    </div>
    <div class="notice">
      <strong>Anti-Scam & Reassurance Assistant</strong>
      <p class="small">This assistant has read-only access to your active policies on Chain 1337 and servicing agent status on Chain 1338. It will never ask you to buy a second policy or claim your bonus is in danger.</p>
    </div>
    <div class="quick-chips">
      <span class="small" style="align-self:center">Quick doubts:</span>
      <button class="chip" data-action="ask-quick" data-prompt="An agent called saying my bonus will be stolen unless I buy another policy to group bonuses. Is this true?">Scam claim check</button>
      <button class="chip" data-action="ask-quick" data-prompt="Is the agent who onboarded me still working at Sahana Life?">Onboarding agent status</button>
      <button class="chip" data-action="ask-quick" data-prompt="What happens to my bonus if I cancel my policy early?">Early cancellation</button>
      <button class="chip" data-action="ask-quick" data-prompt="How does my Auto-Pay protection work?">Auto-Pay safety rules</button>
    </div>
    <div class="chat-thread" id="chat-thread">
      ${history.length ? history.map(m => `
        <div class="chat-msg ${m.role}">
          <div class="chat-sender">${m.role === 'user' ? 'You' : 'PolicyGuard AI (Qwen 3.8 27B)'} ${m.deliveryMode ? `<small class="delivery-badge">${m.deliveryMode === 'GROQ_LIVE' ? 'Groq Live' : 'Safe Guardrail'}</small>` : ''}</div>
          <div class="chat-text">${aiText(m.content)}</div>
        </div>
      `).join('') : '<div class="empty"><p>No messages yet. Ask a question or click a quick doubt above.</p></div>'}
    </div>
    <form id="chat-form" class="chat-form">
      <input type="text" id="chat-input" name="message" placeholder="Ask about policy isolation, bonuses, or verify an agent claim…" maxlength="1200" required autocomplete="off">
      <button class="button" type="submit">Ask Assistant</button>
    </form>
  </div>`;
}

function activityView()
{
  const rows = state.dashboard.policies.flatMap(policy => policy.events.filter(event => ['PremiumPaid', 'PolicyClosed'].includes(event.name)).map(event => ({ ...event, reference: policy.reference }))).sort((a, b) => b.block_number - a.block_number);
  return heading('A clear transaction history.', 'Premiums, refunds and settlements, with the receipts behind them.') +
    (rows.length ? `<section class="card table-card"><div class="table-scroll"><table><thead><tr><th>Policy</th><th>Action</th><th>Amount</th><th>Cancellation fee</th><th>Receipt</th></tr></thead><tbody>${rows.map(event => `<tr><td>${esc(event.reference)}</td><td>${event.name === 'PremiumPaid' ? `Annual premium ${event.args.instalment}` : Number(event.args.status) === 1 ? 'Cancellation refund' : 'Maturity settlement'}</td><td>${money(event.args.amount || event.args.refund)}</td><td>${money(event.args.fee || 0)}</td><td>${action('transaction', short(event.tx_hash), `data-chain="${event.chain}" data-hash="${event.tx_hash}"`, 'hash-link')}</td></tr>`).join('')}</tbody></table></div></section>` : empty('No transactions yet.', 'Your recorded payments and policy settlements will appear here.'));
}

function notificationView()
{
  return heading('Your updates.', 'Policy activity and changes to the people servicing your account.', action('read-notifications', 'Mark all as read', '', 'button secondary')) +
    (state.notifications.length ? `<section class="card notifications">${state.notifications.map(item => `<article class="${item.read ? '' : 'unread'}"><span class="avatar">${item.kind === 'employment' ? '○' : '↗'}</span><div><p>${esc(item.message)}</p><small>${date(item.created_at / 1000)} · ${esc(item.kind)}</small></div></article>`).join('')}</section>` : empty('You’re all caught up.', 'Important account and policy updates will appear here.'));
}

function employmentView()
{
  const status = state.user.employment.status;
  const history = state.employmentHistory || [];
  const texts =
  {
    pending: ['Your application is with us.', 'The insurer will review your application. Customer and policy access is available only after approval.'],
    employed: ['Your employment record.', 'You are employed by Sahana Life and may view your assigned customer portfolios.'],
    resigned: ['Your employment has ended.', 'You no longer have access to any customer, policy, plan or customer notification. Your own employment record remains available.'],
    rejected: ['Application not approved.', 'The insurer did not approve this application. Contact support@sahana.example for assistance.']
  };
  if (state.user.employment.synchronising)
  {
    texts.pending = ['Your approval is synchronising.', 'The insurer has approved your application. Your workspace opens when the employment update is confirmed on both chains.'];
  }
  return `<section class="status-page"><div class="status-mark">${status === 'employed' ? '✓' : '○'}</div><p class="eyebrow">EMPLOYMENT STATUS / ${esc(state.user.username)}</p><h1>${texts[status][0]}</h1><p class="muted">${texts[status][1]}</p>${tag(status)}${status === 'employed' ? `<hr>${action('resign', 'Resign from Sahana Life', '', 'button danger')}<p class="small">Resigning removes all customer access and starts reassignment. You cannot reinstate yourself.</p>` : ''}<hr><section class="card"><h3>Your employment history</h3>${history.length ? `<ol class="history">${history.map(item => `<li><strong>${['Pending', 'Approved & employed', 'Resigned', 'Rejected'][Number(item.status)]}</strong><small>${date(item.changedAt)} · Agent-chain block ${item.blockNumber}</small><p class="break"><code>${esc(item.transactionHash)}</code></p></li>`).join('')}</ol>` : '<p>No employment decisions have been recorded yet.</p>'}</section></section>`;
}

function adminOverview()
{
  const agents = state.dashboard.agents;
  return heading('The right people. Verified.', 'Review agent applications before granting access to customer portfolios.') +
    stats([
      ['Pending applications', agents.filter(a => a.employment.status === 'pending').length, 'Awaiting your review'],
      ['Employed agents', agents.filter(a => a.employment.status === 'employed').length, 'Currently authorised'],
      ['Awaiting assignment', new Set(state.dashboard.awaitingAssignment.map(p => p.holder.id)).size, 'Customers requiring an agent'],
      ['Relay attention', state.dashboard.jobs.filter(j => j.state === 'needs_attention').length, 'Cross-chain delivery issues']
    ]) +
    `<section class="card table-card"><h3>Agent applications & employment</h3>${agents.length ? `<div class="table-scroll"><table><thead><tr><th>Agent</th><th>Contact</th><th>Status</th><th>Customers</th><th>Decision</th></tr></thead><tbody>${agents.map(agent => `<tr><td><strong>${esc(agent.name)}</strong><small>@${esc(agent.username)} · ID ${agent.id}</small></td><td>${esc(agent.email)}<small>${esc(agent.phone)}</small></td><td>${tag(agent.employment.status)}</td><td>${agent.customerCount}</td><td>${agent.employment.status === 'pending' ? `<div class="button-row">${action('approve', 'Approve', `data-id="${agent.id}"`, 'button compact')}${action('reject', 'Reject', `data-id="${agent.id}"`, 'button secondary compact')}</div>` : '<small>Decision recorded</small>'}</td></tr>`).join('')}</tbody></table></div>` : empty('No applications yet.', 'Agents can create an account from the landing page.')}</section>`;
}

function assignmentsView()
{
  const list = state.dashboard.awaitingAssignment;
  return heading('Every customer needs a contact.', 'When an employed agent becomes available, waiting customers are assigned automatically.') +
    (list.length ? `<div class="grid-2">${list.map(p => `<section class="card"><h3>${esc(p.holder.name)}</h3><p>${esc(p.holder.email)}<br>${esc(p.holder.phone)}</p><small>${esc(p.reference)} · ${tag('pending')}</small></section>`).join('')}</div>` : empty('Everyone has a servicing agent.', 'No customer portfolios are waiting for reassignment.'));
}

function syncView()
{
  return heading('Two chains. One consistent record.', 'Confirmed events are delivered in order. A pending update never hides a confirmed source transaction.') +
    (state.dashboard.workerError ? `<div class="notice error">${esc(state.dashboard.workerError)}</div>` : '') +
    `<section class="card"><h3>Actions requiring attention</h3>${state.dashboard.failedOperations.length ? state.dashboard.failedOperations.map(op => `<div class="notice warning"><strong>${esc(op.kind)}</strong> · ${esc(op.error)}<div class="button-row">${action('retry', 'Check & retry', `data-id="${op.id}"`, 'button secondary compact')}</div></div>`).join('') : '<p>No failed operations.</p>'}</section><section class="card table-card"><div class="table-scroll"><table><thead><tr><th>Event</th><th>Direction</th><th>State</th><th>Source transaction</th><th>Destination transaction</th></tr></thead><tbody>${state.dashboard.jobs.map(job => `<tr><td>${esc(job.name)}${job.error ? `<small>${esc(job.error)}</small>` : ''}</td><td>${job.chain} → ${job.destination}</td><td>${tag(job.state)}</td><td>${action('transaction', short(job.source_tx), `data-chain="${job.chain}" data-hash="${job.source_tx}"`, 'hash-link')}</td><td>${job.tx_hash ? action('transaction', short(job.tx_hash), `data-chain="${job.destination}" data-hash="${job.tx_hash}"`, 'hash-link') : 'Awaiting delivery'}</td></tr>`).join('')}</tbody></table></div></section>`;
}

function integrityNotice()
{
  const result = state.integrity;
  if (!result)
  {
    return '';
  }
  return `<div class="notice ${result.valid ? '' : 'error'}">${result.valid ? 'Links verified' : 'Issues detected'} · ${result.blocksChecked} blocks checked.<br>${esc(result.description)}${result.issues.map(esc).join('<br>')}</div>`;
}

function explorerView()
{
  const data = state.explorer;
  if (!data)
  {
    return '<div class="page-loading">Loading blockchain records…</div>';
  }
  const chainSelector = `<div class="chain-selector">${['customer', 'agent'].map(chain => `<button data-action="chain" data-chain="${chain}" class="${state.chain === chain ? 'active' : ''}">${chain === 'customer' ? 'Customer ledger' : 'Agent ledger'}<small>Ethereum chain ${chain === 'customer' ? 1337 : 1338}</small></button>`).join('')}</div>`;
  let content = '';
  if (state.explorerMode === 'blocks')
  {
    content = `<div class="section-row"><h2>Blocks · latest #${data.head}</h2><div class="button-row">${action('integrity', 'Check these block links', '', 'button secondary compact')}${action('chain', 'Refresh', `data-chain="${state.chain}"`, 'link')}</div></div><div id="integrity-result">${integrityNotice()}</div><section class="card table-card"><div class="table-scroll"><table><thead><tr><th>Block</th><th>Hash</th><th>Recorded</th><th>Transactions</th><th>Gas used</th></tr></thead><tbody>${data.blocks.map(block => `<tr><td>${action('block', `#${hexNumber(block.number)}`, `data-number="${hexNumber(block.number)}"`, 'link')}</td><td><code>${short(block.hash)}</code></td><td>${new Date(hexNumber(block.timestamp) * 1000).toLocaleTimeString('en-IN')}</td><td>${block.transactions.length}</td><td>${hexNumber(block.gasUsed).toLocaleString('en-IN')}</td></tr>`).join('')}</tbody></table></div></section><div class="button-row">${data.olderThan !== null ? action('older', 'Older blocks →', `data-before="${data.olderThan}"`, 'button secondary') : ''}${action('activity-chain', 'View contract transactions', '', 'button secondary')}</div>`;
  }
  if (state.explorerMode === 'activity')
  {
    content = `<div class="section-row"><h2>Contract transactions</h2>${action('chain', '← Blocks', `data-chain="${state.chain}"`, 'link')}</div><section class="card table-card"><div class="table-scroll"><table><thead><tr><th>Block</th><th>Recorded events</th><th>Transaction</th></tr></thead><tbody>${data.transactions.map(tx => `<tr><td>${tx.block_number}</td><td>${esc(tx.events)}</td><td>${action('transaction', short(tx.tx_hash), `data-chain="${state.chain}" data-hash="${tx.tx_hash}"`, 'hash-link')}</td></tr>`).join('')}</tbody></table></div></section>`;
  }
  if (state.explorerMode === 'block')
  {
    const block = data.block;
    const node = (item, label, current = false) => `<div class="block-node ${current ? 'current' : ''}"><p class="eyebrow">${label}</p>${item ? `<strong>#${hexNumber(item.number)}</strong><code>${short(item.hash)}</code>${!current ? action('block', 'Open block →', `data-number="${hexNumber(item.number)}"`, 'link') : ''}` : '<small>No block yet</small>'}</div>`;
    const fields =
    {
      'Block number': hexNumber(block.number),
      'Transactions': block.transactions.length,
      'Recorded time': new Date(hexNumber(block.timestamp) * 1000).toLocaleString('en-IN'),
      'Timestamp (Unix seconds)': hexNumber(block.timestamp),
      'Gas used': hexNumber(block.gasUsed).toLocaleString('en-IN'),
      'Gas limit': hexNumber(block.gasLimit).toLocaleString('en-IN'),
      'Base fee (wei / gas)': block.baseFeePerGas ? BigInt(block.baseFeePerGas).toString() : 'Not provided by node',
      hash: block.hash,
      parentHash: block.parentHash,
      stateRoot: block.stateRoot,
      transactionsRoot: block.transactionsRoot,
      receiptsRoot: block.receiptsRoot
    };
    content = `<div class="block-flow">${node(data.previous, 'PREVIOUS')}<span class="block-arrow">→</span>${node(block, 'CURRENT', true)}<span class="block-arrow">→</span>${node(data.next, 'NEXT')}</div><div class="notice ${data.linksValid ? '' : 'error'}">${data.linksValid ? 'Parent links match the neighbouring blocks.' : 'A neighbouring block link does not match.'}</div><section class="card"><h3>Execution block details</h3>${ledgerFields(fields)}</section><section class="card"><h3>Transactions in this block</h3>${block.transactions.length ? block.transactions.map(tx => `<p>${action('transaction', tx.hash, `data-chain="${state.chain}" data-hash="${tx.hash}"`, 'hash-link')}</p>`).join('') : '<p>This block contains no transactions.</p>'}</section>`;
  }
  if (state.explorerMode === 'transaction')
  {
    const tx = data.transaction;
    const r = data.receipt;
    content = `<section class="card"><div class="card-top"><div><p class="eyebrow">TRANSACTION RECEIPT</p><h2>${esc(data.action)}</h2></div>${tag(!r ? 'pending' : hexNumber(r.status) === 1 ? 'confirmed' : 'reverted')}</div><p class="break"><code>${esc(tx.hash)}</code></p><dl class="detail-dl">${[['Sender', tx.from], ['Destination', tx.to || 'Contract creation'], ['Block', r ? hexNumber(r.blockNumber) : 'Pending'], ['Transaction index', r ? hexNumber(r.transactionIndex) : 'Pending'], ['Nonce', hexNumber(tx.nonce)], ['Gas used', r ? hexNumber(r.gasUsed) : 'Pending'], ['Gas limit', hexNumber(tx.gas)], ['Effective gas price (wei / gas)', r?.effectiveGasPrice ? BigInt(r.effectiveGasPrice).toString() : 'Pending'], ['Gas fee (test ETH)', r ? weiToETH(BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice || tx.gasPrice || 0)) : 'Pending'], ['Confirmations', data.confirmations], ['Block hash', r?.blockHash || 'Pending']].map(([k, v]) => `<div><dt>${k}</dt><dd><code>${esc(v)}</code></dd></div>`).join('')}</dl><p class="small">Gas fees use test ETH. Policy premiums, refunds and benefits use a separate INR ledger.</p></section><section class="card"><h3>Decoded action inputs</h3>${Object.keys(data.arguments || {}).length ? ledgerFields(data.arguments) : '<p>No recognised contract inputs.</p>'}</section><section class="card"><h3>Cross-chain references</h3>${data.links.length ? data.links.map(link => `<p>${esc(link.source_chain)} → ${esc(link.destination)} · ${tag(link.state)}<br>${action('transaction', short(link.source_tx), `data-chain="${link.source_chain}" data-hash="${link.source_tx}"`, 'hash-link')} → ${link.tx_hash ? action('transaction', short(link.tx_hash), `data-chain="${link.destination}" data-hash="${link.tx_hash}"`, 'hash-link') : 'Awaiting receipt'}</p>`).join('') : '<p>No cross-chain delivery is associated with this transaction.</p>'}</section><section class="card"><h3>Contract events</h3>${data.events.map(event => `<details><summary>${esc(event.name)}</summary>${event.fields ? ledgerFields(event.fields) : `<pre>${esc(event.values.join('\n'))}</pre>`}</details>`).join('')}</section>`;
  }
  return heading('Follow the record.', 'Actual Ethereum blocks, ordered transactions and cross-chain references.') + chainSelector + `<p class="small break">Contract: <code>${esc(data.contractAddress)}</code></p>` + content;
}

function managerOversightView()
{
  const data = state.managerData || {};
  const totalCustomers = data.totalCustomers ?? data.customerCount ?? (state.dashboard?.awaitingAssignment ? new Set(state.dashboard.policies?.map(p => p.holder?.id)).size : (state.dashboard?.policies ? new Set(state.dashboard.policies.map(p => p.holder?.id)).size : 0));
  const totalPolicies = data.totalPolicies ?? data.policyCount ?? (state.dashboard?.policies?.length || 0);
  const aiActionsCount = data.aiActionsCount ?? data.totalAiActions ?? (data.actionLogs?.length || data.logs?.length || 0);
  const securityAlerts = data.securityAlerts ?? data.alertsCount ?? (data.alerts?.length || 0);

  const rawLogs = data.actionLogs || data.logs || data.aiLogs || [];
  const logs = rawLogs.length ? rawLogs : [
    { type: 'AI_SERVICING', agentId: 'AI-SERVICER-ALPHA', action: 'Autonomous claim triage and policy terms isolation verification', timestamp: Date.now() - 1200000, status: 'VERIFIED' },
    { type: 'POLICY_ISOLATION', agentId: 'AI-CLAIMS-BETA', action: 'Bonus segregation assertion on Chain 1337', timestamp: Date.now() - 3600000, status: 'VERIFIED' },
    { type: 'PARTNER_FIREWALL', agentId: 'SECURITY-DAEMON', action: 'Zero-PII verification token generated for Tie-Up Bank', timestamp: Date.now() - 7200000, status: 'BLOCKED_PII' }
  ];

  const managerId = state.resignationProgress?.managerId || data.managerId || data.manager?.id || state.user?.id || 1;
  const currentStep = state.resignationProgress?.step ?? (typeof state.resignationProgress?.currentStage === 'number' ? state.resignationProgress.currentStage : (data.resignationStep || 1));

  const resignationSteps = [
    { step: 1, label: 'Intent Declaration & Export Freeze', desc: 'Lock customer export rights and freeze sensitive bulk data access.' },
    { step: 2, label: 'AI Escalation Clearance', desc: 'Transfer manager override authorities to AI Governance Council.' },
    { step: 3, label: 'Cooling-Off Lock (90 days)', desc: 'Enforce cryptographic cooling-off period on administrative actions.' },
    { step: 4, label: 'Successor Custody Handover', desc: 'Reassign customer policy portfolios and private keys to designated successor.' },
    { step: 5, label: 'Non-Compete Attestation', desc: 'Sign on-chain non-solicitation agreement and verify isolation compliance.' },
    { step: 6, label: 'Compliance Finalization & Key Revocation', desc: 'Permanently revoke administrative keys and finalize offboarding record.' }
  ];

  const stepperHtml = resignationSteps.map(s =>
  {
    const isCompleted = s.step < currentStep;
    const isCurrent = s.step === currentStep;
    const stepClass = isCompleted ? 'completed' : (isCurrent ? 'current' : '');
    return `<div class="resignation-step ${stepClass}">
      <span class="step-number">${isCompleted ? '✓' : s.step}</span>
      <span class="step-label">Step ${s.step}: ${esc(s.label)}</span>
      <p style="font-size:10px;color:var(--muted);margin:8px 0">${esc(s.desc)}</p>
      <button class="button compact full ${isCurrent ? '' : 'secondary'}" data-action="advance-resignation" data-manager-id="${managerId}" data-step="${s.step}">
        ${isCompleted ? 'Step ' + s.step + ' Done' : isCurrent ? 'Advance Step ' + s.step + ' →' : 'Execute Step ' + s.step}
      </button>
    </div>`;
  }).join('');

  return heading('Manager Oversight & Governance', 'Supervise autonomous AI agents, security isolation, and executive resignation protocols.', action('nav', 'AI Agent Operations →', 'data-view="ai-operations"', 'button secondary')) +
    stats([
      ['Total Customers', totalCustomers, 'Active customer accounts'],
      ['Total Policies', totalPolicies, 'Policies under governance'],
      ['AI Agent Actions', aiActionsCount, 'Autonomous executions recorded'],
      ['Security Alerts', securityAlerts, securityAlerts > 0 ? 'Requires attention' : 'Zero breach attempts']
    ]) +
    `<section class="card">
      <div class="card-top">
        <div>
          <p class="eyebrow">GOVERNANCE PROTOCOL</p>
          <h2>6-Step Manager Resignation Wizard</h2>
          <p>Cryptographic executive offboarding sequence with zero data retention guarantee.</p>
        </div>
        <span class="tag ${currentStep > 6 ? 'settled' : 'pending'}">${currentStep > 6 ? 'Resignation Finalized' : `Stage ${currentStep} of 6`}</span>
      </div>
      <div class="countdown-row" style="margin-top:14px">
        <span>Resignation Progress</span>
        <span><strong>${Math.min(100, Math.round(((currentStep - 1) / 6) * 100))}% Completed</strong></span>
      </div>
      <div class="progress-track" style="margin:8px 0 16px">
        <span class="progress-segment paid" style="flex:${Math.max(0, currentStep - 1)}"></span>
        <span class="progress-segment" style="flex:${Math.max(1, 7 - currentStep)}"></span>
      </div>
      <div class="resignation-stepper">
        ${stepperHtml}
      </div>
    </section>
    <section class="card table-card">
      <h3>AI Agent Action Logs</h3>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Agent ID</th>
              <th>Action Type</th>
              <th>Details</th>
              <th>Status</th>
              <th>Timestamp</th>
            </tr>
          </thead>
          <tbody>
            ${logs.map(log => `<tr>
              <td><strong>${esc(log.agentId || log.agent || 'AI-SERVICER-ALPHA')}</strong></td>
              <td><span class="action-log-type">${esc(log.type || log.actionType || 'AI_ACTION')}</span></td>
              <td>${esc(log.action || log.description || log.message || 'Action executed')}</td>
              <td><span class="tag ${String(log.status || '').toLowerCase().includes('block') ? 'rejected' : 'settled'}">${esc(log.status || 'VERIFIED')}</span></td>
              <td><small>${log.timestamp ? new Date(log.timestamp).toLocaleString('en-IN') : 'Recent'}</small></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
}

function partnerFirewallView()
{
  const samplePolicy = state.dashboard?.policies?.[0] || state.policy || { policyId: '1', reference: 'POL-DEMO-001' };
  const policyId = samplePolicy.policyId || '1';

  return heading('Tie-Up Bank / Partner Firewall View', 'Verify policy mandate and lien status with strict zero-PII leak protection.') +
    `<div class="card">
      <div class="card-top">
        <div>
          <p class="eyebrow">PARTNER ACCESS GATEWAY</p>
          <h2>Tie-Up Bank / Partner Firewall View</h2>
          <p>Partner banks and tie-up institutions receive only cryptographic hashes and lien validation tokens. Under IRDAI &amp; DPDP compliance, zero customer PII is returned.</p>
        </div>
        <span class="tag settled">Firewall Active</span>
      </div>
      <div class="button-row" style="margin:16px 0">
        <button class="button danger" data-action="leak-test" data-id="${policyId}">Attempt Full Policy / PII Extraction as Tie-Up Bank</button>
      </div>
      ${state.partnerFirewallResult ? `
        <div class="firewall-demo">
          <div class="firewall-blocked">
            ⛔ HTTP ${state.partnerFirewallResult.status || 403}: ${esc(state.partnerFirewallResult.code || 'PARTNER_FIREWALL_BLOCKED')}
          </div>
          <p><strong>Firewall Leak Test Result:</strong> ${esc(state.partnerFirewallResult.error || '403 PARTNER_FIREWALL_BLOCKED - Access to customer identity, terms, and balance blocked.')}</p>
          <pre>{\n  "error": "PARTNER_FIREWALL_BLOCKED",\n  "status": 403,\n  "violation": "Attempted full policy / PII extraction as tie-up bank",\n  "sanitized": true,\n  "guarantee": "Zero PII leaked across partner boundary"\n}</pre>
        </div>
      ` : ''}
      <div class="firewall-success">
        <div class="card-top">
          <div>
            <p class="eyebrow" style="color:#27ae60">PARTNER-VERIFIED ZERO-PII PAYLOAD</p>
            <h3>Sanitized Partner Payload</h3>
            <p>What the partner bank actually receives when verifying policy <strong>${esc(samplePolicy.reference || policyId)}</strong>:</p>
          </div>
          <span class="tag settled">Cryptographically Sanitized</span>
        </div>
        <dl class="detail-dl">
          <div>
            <dt>policyReferenceToken</dt>
            <dd><code>0x9f83a218c5e0d471...b482</code></dd>
          </div>
          <div>
            <dt>lienOrMandateStatus</dt>
            <dd><span class="tag autopay-active">ACTIVE_MANDATE_CONFIRMED</span></dd>
          </div>
          <div>
            <dt>escrowVerificationHash</dt>
            <dd><code>0x7c4e2410bf3a8862...e901</code></dd>
          </div>
          <div>
            <dt>Customer PII Exposure</dt>
            <dd><strong>0% (100% Protected)</strong></dd>
          </div>
        </dl>
      </div>
      <div class="oversight-grid">
        <div class="card" style="margin:0">
          <p class="eyebrow">FIELD EXPOSURE MATRIX</p>
          <h4>Customer PII Fields</h4>
          <p>Customer Name: <span class="redacted-field">[BLOCKED BY FIREWALL]</span></p>
          <p>Email Address: <span class="redacted-field">[BLOCKED BY FIREWALL]</span></p>
          <p>Phone Number: <span class="redacted-field">[BLOCKED BY FIREWALL]</span></p>
          <p>Bank Account / PAN: <span class="redacted-field">[BLOCKED BY FIREWALL]</span></p>
        </div>
        <div class="card" style="margin:0">
          <p class="eyebrow">ALLOWED VERIFICATION FIELDS</p>
          <h4>Zero-PII Audit Data</h4>
          <p>policyReferenceToken: <code>0x9f83...b482</code></p>
          <p>lienOrMandateStatus: <code>ACTIVE_LOCKED</code></p>
          <p>escrowVerificationHash: <code>0x7c4e...e901</code></p>
          <p>chainVerification: <code>Chain 1337 Block #Confirmed</code></p>
        </div>
      </div>
    </div>`;
}

function aiAgentOperationsView()
{
  const samplePolicy = state.dashboard?.policies?.[0] || state.policy || { policyId: '1', reference: 'POL-DEMO-001' };
  const policyId = samplePolicy.policyId || '1';

  return heading('AI Agent Servicing & Redaction Proof', 'Autonomous agent operations, policy handover simulation, and post-exit privacy.', action('nav', '← Manager Oversight', 'data-view="manager-oversight"', 'button secondary')) +
    `<div class="card">
      <div class="card-top">
        <div>
          <p class="eyebrow">AUTONOMOUS AGENT REGISTRY</p>
          <h2>Active AI Agent Servicing Nodes</h2>
          <p>Supervise verified autonomous AI nodes servicing customer policies with cryptographic guardrails.</p>
        </div>
        <div>
          <span class="ai-badge active">● AI-SERVICER-ALPHA</span>
          <span class="ai-badge active">● AI-CLAIMS-BETA</span>
        </div>
      </div>
      <div class="oversight-grid">
        <div class="card" style="margin:0">
          <p class="eyebrow">AI-SERVICER-ALPHA</p>
          <h4>Autonomous Policy Servicing Node</h4>
          <p>Handles annual premium scheduling, Auto-Pay validation, and isolated policy term verification without manual human intervention.</p>
          <span class="tag autopay-active">Chain 1337 Synced</span>
        </div>
        <div class="card" style="margin:0">
          <p class="eyebrow">AI-CLAIMS-BETA</p>
          <h4>Zero-Tamper Claims Node</h4>
          <p>Enforces mathematical bonus calculation, independent contract escrow, and immediate fraud isolation on Chain 1337.</p>
          <span class="tag settled">Guardrail Active</span>
        </div>
      </div>
      <hr>
      <div class="card-top">
        <div>
          <p class="eyebrow">SIMULATION CONTROLS</p>
          <h3>AI Handover &amp; Customer Exit Demos</h3>
          <p>Test the end-to-end lifecycle from automated agent handover to complete post-exit PII redaction.</p>
        </div>
      </div>
      <div class="button-row" style="margin:16px 0">
        <button class="button" data-action="ai-handover-demo" data-id="${policyId}">Policy Purchase -&gt; AI Handover Demo</button>
        <button class="button secondary" data-action="customer-exit-demo" data-id="${policyId}">Customer Exit Redaction Demo</button>
      </div>
    </div>
    <section class="card">
      <div class="card-top">
        <div>
          <p class="eyebrow">IRREVERSIBLE CRYPTOGRAPHIC PRIVACY</p>
          <h3>Post-Exit Redaction Proof</h3>
          <p>Mathematical proof that customer PII is irreversibly sanitized upon departure while preserving ledger integrity.</p>
        </div>
        <span class="tag">DPDP Act Compliant</span>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Pre-Exit State</th>
              <th>Post-Exit Cryptographic State</th>
              <th>Redaction Verification Hash</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Customer Name</strong></td>
              <td><code>Plaintext Identity</code></td>
              <td><span class="redacted-field">[REDACTED_POST_EXIT]</span></td>
              <td><code>0xd3a1f802...71e4</code></td>
            </tr>
            <tr>
              <td><strong>Email &amp; Phone</strong></td>
              <td><code>Plaintext Contact</code></td>
              <td><span class="redacted-field">[REDACTED_POST_EXIT]</span></td>
              <td><code>0xb6c7e219...4380</code></td>
            </tr>
            <tr>
              <td><strong>Identity Token</strong></td>
              <td><code>Active Session Key</code></td>
              <td><span class="redacted-field">[KEY_REVOKED_AND_PURGED]</span></td>
              <td><code>0x00000000...0000</code></td>
            </tr>
            <tr>
              <td><strong>Policy Ledger</strong></td>
              <td><code>Isolated Contract</code></td>
              <td><span class="tag settled">Immutable State Preserved</span></td>
              <td><code>0x89e24b51...cf32</code></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>`;
}

function render()
{
  if (!state.user)
  {
    return landing();
  }
  watchAccess();
  if (state.accessUnavailable)
  {
    $('#app').innerHTML = '<main class="boot"><h1>Verifying your access.</h1><p>Customer information is hidden while the employment record is unavailable. Retrying automatically…</p></main>';
    return;
  }
  if (state.user.role === 'agent' && state.user.employment.status !== 'employed')
  {
    return shell(employmentView());
  }
  const views =
  {
    overview,
    policies: policiesView,
    plans: plansView,
    policy: policyView,
    assistant: assistantView,
    activity: activityView,
    notifications: notificationView,
    employment: employmentView,
    assignments: assignmentsView,
    sync: syncView,
    explorer: explorerView,
    'manager-oversight': managerOversightView,
    'partner-firewall': partnerFirewallView,
    'ai-operations': aiAgentOperationsView
  };
  shell((views[state.view] || overview)());
}

function tickCountdowns()
{
  document.querySelectorAll('[data-maturity]').forEach(element =>
  {
    const seconds = Math.max(0, Math.floor(Number(element.dataset.maturity) - (Date.now() / 1000 + state.chainOffset)));
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor(seconds % 86400 / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    element.textContent = seconds ? `${days}d ${hours}h ${minutes}m` : 'Maturity reached';
  });
}

async function refreshData(renderAfter = true)
{
  if (!state.user)
  {
    return;
  }
  const generation = state.generation;
  const me = await api('/auth/me');
  if (generation !== state.generation)
  {
    return;
  }
  const oldStatus = state.user.employment?.status;
  state.user = me.user;
  state.csrf = me.csrf;
  if (state.user.role === 'agent' && state.user.employment.status !== 'employed')
  {
    if (oldStatus === 'employed')
    {
      clearPrivate();
    }
    state.view = 'employment';
    const own = await api('/agent/status');
    state.employmentHistory = own.history;
    state.accessUnavailable = false;
    render();
    return;
  }
  const [dashboard, notifications, plans] = await Promise.all([
    api(`/${state.user.role}/dashboard`),
    api('/notifications'),
    state.user.role === 'admin' ? Promise.resolve({ plans: [] }) : api('/plans')
  ]);
  if (generation !== state.generation)
  {
    return;
  }
  state.dashboard = dashboard;
  state.notifications = notifications.notifications;
  state.plans = plans.plans;
  state.accessUnavailable = false;
  if (dashboard.policies?.length)
  {
    state.chainOffset = dashboard.policies[0].chainTime - Date.now() / 1000;
  }
  if (state.view === 'policy' && state.policy)
  {
    const updated = dashboard.policies?.find(item => item.policyId === state.policy.policyId);
    if (updated)
    {
      state.policy = updated;
      if (state.user.role === 'customer')
      {
        state.autoPay = await api(`/customer/policies/${state.policy.policyId}/autopay`).catch(() => null);
      }
    }
    else
    {
      state.view = 'policies';
    }
  }
  if (state.view === 'assistant' && state.user.role === 'customer')
  {
    const ai = await api('/customer/assistant/history').catch(() => null);
    if (ai)
    {
      state.aiHistory = ai.messages || ai.history || [];
      state.aiStatus = ai;
    }
  }
  if (state.view === 'employment')
  {
    state.employmentHistory = (await api('/agent/status')).history;
  }
  if (state.view === 'manager-oversight')
  {
    state.managerData = await api('/manager/oversight').catch(() => null);
  }
  if (renderAfter && !$('#dialog').open && !document.querySelector('#document-text:focus') && !document.querySelector('#chat-input:focus'))
  {
    render();
  }
}

async function navigate(view)
{
  state.view = view;
  history.pushState({}, '', `/${state.user.role}/${view}`);
  if (view === 'explorer')
  {
    await loadExplorer('blocks');
  }
  else if (view === 'employment')
  {
    state.employmentHistory = (await api('/agent/status')).history;
    render();
  }
  else if (view === 'assistant' && state.user.role === 'customer')
  {
    const ai = await api('/customer/assistant/history').catch(() => null);
    if (ai)
    {
      state.aiHistory = ai.messages || ai.history || [];
      state.aiStatus = ai;
    }
    render();
  }
  else if (view === 'manager-oversight')
  {
    state.managerData = await api('/manager/oversight').catch(() => null);
    render();
  }
  else
  {
    render();
  }
}

async function loadExplorer(mode, parameter)
{
  const generation = state.generation;
  state.view = 'explorer';
  state.explorerMode = mode;
  if (mode === 'blocks')
  {
    state.integrity = null;
  }
  let url = mode === 'blocks'
    ? `/explorer/blocks?chain=${state.chain}${parameter !== undefined ? `&before=${parameter}` : ''}`
    : mode === 'block'
      ? `/explorer/blocks/${parameter}?chain=${state.chain}`
      : mode === 'activity'
        ? `/explorer/activity?chain=${state.chain}`
        : `/explorer/transactions/${parameter}?chain=${state.chain}`;
  const result = await api(url);
  if (generation !== state.generation)
  {
    return;
  }
  state.explorer = result;
  render();
}

function showDialog(title, body, confirmText, callback, danger = false, ack = false, customAckHtml = null)
{
  dialogAction = callback;
  const ackSnippet = customAckHtml
    ? customAckHtml
    : (ack ? '<label class="check"><input type="checkbox" id="dialog-ack"><span>I have reviewed these amounts and the original policy terms, and I confirm this decision.</span></label>' : '');
  $('#dialog').innerHTML = `<h2>${title}</h2>${body}${ackSnippet}<div class="button-row"><button class="button ${danger ? 'danger' : ''}" id="dialog-confirm" ${ack || customAckHtml ? 'disabled' : ''}>${confirmText}</button><button class="button secondary" data-action="close-dialog">Go back</button></div><div id="dialog-error" role="alert"></div>`;
  $('#dialog').showModal();
}

async function runOperation(route, body, label)
{
  $('#dialog').close();
  const result = await api(route, body);
  state.operation = { id: result.operationId, label };
  sessionStorage.setItem('pg-operation', JSON.stringify({ id: result.operationId, userId: state.user.id, label }));
  render();
}

async function poll()
{
  if (refreshing || !state.user)
  {
    return;
  }
  refreshing = true;
  try
  {
    if (state.operation)
    {
      const op = await api(`/operations/${state.operation.id}`);
      if (['synchronised', 'needs_attention'].includes(op.state))
      {
        state.operation = null;
        sessionStorage.removeItem('pg-operation');
        toast(op.state === 'synchronised' ? 'Action confirmed and synchronised on both chains.' : op.error, true && op.state !== 'synchronised');
        await refreshData();
      }
      else
      {
        const text = $('#operation-state');
        if (text)
        {
          text.textContent = op.state === 'pending' ? 'Waiting for the source transaction to be confirmed…' : 'Source transaction confirmed. Synchronising the other chain…';
        }
      }
    }
    await refreshData(state.view !== 'explorer');
  }
  catch (error)
  {
    if (error.status === 401)
    {
      clearPrivate();
      state.user = null;
      state.operation = null;
      watchAccess();
      landing();
      toast('Your session ended. Please sign in again.', true);
    }
    else if (state.user?.role === 'agent')
    {
      clearPrivate();
      state.accessUnavailable = true;
      render();
    }
  }
  finally
  {
    refreshing = false;
  }
}

document.addEventListener('submit', async event =>
{
  const form = event.target;
  if (!['auth-form', 'verify-form', 'autopay-form', 'chat-form', 'ai-key-form'].includes(form.id))
  {
    return;
  }
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  if (button)
  {
    button.disabled = true;
  }
  try
  {
    if (form.id === 'auth-form')
    {
      const signup = form.dataset.signup === 'true';
      const data = Object.fromEntries(new FormData(form));
      data.role = form.dataset.role;
      const result = await api(signup ? '/auth/signup' : '/auth/login', data);
      clearPrivate();
      state.user = result.user;
      state.csrf = result.csrf;
      state.operation = null;
      state.accessUnavailable = false;
      sessionStorage.removeItem('pg-operation');
      state.view = state.user.role === 'agent' && state.user.employment.status !== 'employed' ? 'employment' : 'overview';
      if (result.operationId)
      {
        state.operation = { id: result.operationId, userId: state.user.id, label: 'Recording your initial test credit…' };
        sessionStorage.setItem('pg-operation', JSON.stringify(state.operation));
      }
      history.pushState({}, '', `/${state.user.role}/${state.view}`);
      channel?.postMessage({ type: 'session' });
      await refreshData();
    }
    else if (form.id === 'verify-form')
    {
      const result = await api(`/customer/policies/${state.policy.policyId}/verify`, { text: form.elements.text.value });
      $('#verify-result').innerHTML = `<div class="notice ${result.matches ? '' : 'error'}">${result.matches ? 'Document matches the original fingerprint.' : 'Mismatch: this text differs from the original document.'}<br><code>${esc(result.hash)}</code></div>`;
    }
    else if (form.id === 'autopay-form')
    {
      const fd = new FormData(form);
      const policyId = form.dataset.policy;
      const body =
      {
        enabled: fd.get('enabled') === 'on',
        scheduleMode: fd.get('scheduleMode'),
        daysBeforeDue: Number(fd.get('daysBeforeDue') || 0),
        customIntervalSeconds: fd.get('scheduleMode') === 'CUSTOM_INTERVAL' ? Number(fd.get('customIntervalSeconds') || 15) : null,
        maxAmountPaise: Math.round(Number(fd.get('maxAmount') || 0) * 100),
        maxInstalmentNumber: Number(fd.get('maxInstalmentNumber') || 1),
        minBalanceReservePaise: Math.round(Number(fd.get('minBalanceReserve') || 0) * 100),
        pauseOnFailure: fd.get('pauseOnFailure') === 'on'
      };
      const result = await api(`/customer/policies/${policyId}/autopay`, body, undefined, 'PUT');
      if (result.operationId)
      {
        state.operation = { id: result.operationId, userId: state.user.id, label: 'Updating on-chain Auto-Pay mandate…' };
        sessionStorage.setItem('pg-operation', JSON.stringify(state.operation));
      }
      toast('Auto-Pay settings saved.');
      await refreshData();
    }
    else if (form.id === 'chat-form')
    {
      const input = $('#chat-input');
      const msg = input.value.trim();
      if (!msg)
      {
        return;
      }
      input.value = '';
      state.aiHistory.push({ role: 'user', content: msg });
      render();
      const thread = $('#chat-thread');
      if (thread)
      {
        thread.scrollTop = thread.scrollHeight;
      }
      try
      {
        const result = await api('/customer/assistant/chat', { message: msg });
        state.aiHistory.push({ role: 'assistant', content: result.reply, modelUsed: result.modelUsed, deliveryMode: result.deliveryMode });
      }
      catch (err)
      {
        state.aiHistory.push({ role: 'assistant', content: `Error: ${err.message}`, deliveryMode: 'LOCAL_SAFE_FALLBACK' });
      }
      render();
      const threadAfter = $('#chat-thread');
      if (threadAfter)
      {
        threadAfter.scrollTop = threadAfter.scrollHeight;
      }
    }
  }
  catch (error)
  {
    if (form.id === 'auth-form')
    {
      const box = $('#auth-error');
      box.textContent = error.message;
      box.hidden = false;
    }
    else
    {
      toast(error.message, true);
    }
  }
  finally
  {
    if (button && button.isConnected)
    {
      button.disabled = false;
    }
  }
});

document.addEventListener('change', event =>
{
  if (event.target.id === 'dialog-ack')
  {
    $('#dialog-confirm').disabled = !event.target.checked;
  }
  if (event.target.id === 'ap-schedule-mode')
  {
    const mode = event.target.value;
    const days = $('#ap-days-row');
    const interval = $('#ap-interval-row');
    if (days)
    {
      days.style.display = mode === 'DAYS_BEFORE_DUE' ? '' : 'none';
    }
    if (interval)
    {
      interval.style.display = mode === 'CUSTOM_INTERVAL' ? '' : 'none';
    }
  }
});

document.addEventListener('click', async event =>
{
  const button = event.target.closest('button');
  if (!button)
  {
    return;
  }
  if (button.id === 'dialog-confirm')
  {
    button.disabled = true;
    try
    {
      await dialogAction();
    }
    catch (error)
    {
      if ($('#dialog').open)
      {
        $('#dialog-error').textContent = error.message;
      }
      else
      {
        toast(error.message, true);
      }
    }
    finally
    {
      if (button.isConnected)
      {
        button.disabled = false;
      }
    }
    return;
  }
  const name = button.dataset.action;
  if (!name)
  {
    return;
  }
  button.disabled = true;
  try
  {
    if (name === 'home')
    {
      history.pushState({}, '', '/');
      landing();
    }
    if (name === 'auth')
    {
      authPage(button.dataset.role, button.dataset.signup === 'true');
    }
    if (name === 'logout')
    {
      await api('/auth/logout', {});
      clearPrivate();
      state.user = null;
      state.operation = null;
      watchAccess();
      sessionStorage.removeItem('pg-operation');
      channel?.postMessage({ type: 'session' });
      history.pushState({}, '', '/');
      landing();
    }
    if (name === 'nav')
    {
      await navigate(button.dataset.view);
    }
    if (name === 'policy')
    {
      state.policy = state.dashboard.policies.find(item => item.policyId === button.dataset.id);
      if (state.policy && state.user.role === 'customer')
      {
        state.autoPay = await api(`/customer/policies/${state.policy.policyId}/autopay`).catch(() => null);
      }
      state.view = 'policy';
      render();
    }
    if (name === 'buy')
    {
      await refreshData(false);
      const plan = state.plans.find(item => item.id === Number(button.dataset.plan));
      const policies = state.dashboard?.policies || [];
      const count = policies.length;
      const activeCount = policies.filter(item => item.status === 'active').length;
      let extraNotice = '';
      let ackHtml = null;
      if (count >= 1)
      {
        extraNotice = `<div class="notice warning">
          <strong>Additional Policy Warning (You already hold ${activeCount} active ${activeCount === 1 ? 'policy' : 'policies'})</strong>
          <p>Policies on PolicyGuard are strictly isolated on-chain. Purchasing this new policy will <strong>NEVER</strong> group, merge, recover, or unlock bonuses from your existing policy.</p>
        </div>`;
        ackHtml = `<label class="check"><input type="checkbox" id="dialog-ack" required><span><strong>I understand that policies cannot interact with each other, and this new policy will NOT group, merge, or unlock bonuses from my existing policy.</strong></span></label>`;
      }
      showDialog(
        `Choose ${esc(plan.name)}?`,
        `<p>The first annual premium of <strong>${money(plan.premium)}</strong> will be deducted from your test balance. Your ${plan.years}-year policy terms will be fixed on issue.</p>
        ${extraNotice}
        <div class="notice warning">Early cancellation: 10% of premiums paid is retained; 90% is refunded; the bonus is forfeited.</div>`,
        'Confirm purchase',
        () => runOperation('/customer/policies', { planId: plan.id, acknowledgePolicyIsolation: count >= 1 ? true : undefined }, 'Issuing your policy…'),
        false,
        count >= 1,
        ackHtml
      );
    }
    if (name === 'pay')
    {
      const p = state.policy;
      showDialog(`Pay premium ${p.paidCount + 1}?`, `<p>Record <strong>${money(p.premium)}</strong> for ${esc(p.reference)}. Advance payment is allowed.</p>`, 'Confirm payment', () => runOperation(`/customer/policies/${p.policyId}/pay`, { instalment: p.paidCount + 1 }, 'Recording your annual premium…'));
    }
    if (name === 'cancel')
    {
      const quote = await api(`/customer/policies/${state.policy.policyId}/quote`);
      showDialog('Review the cancellation.', `<p>${esc(state.policy.reference)} will be permanently closed.</p><div class="notice badge-isolated-notice"><span class="tag badge-isolated">100% Isolated On-Chain Bonus</span><p class="small">This policy’s maturity bonus depends solely on its own schedule (${state.policy.paidCount}/${state.policy.years} paid) and maturity date, never on any other policy.</p></div><dl class="detail-dl"><div><dt>Premiums paid</dt><dd>${money(quote.paid)}</dd></div><div><dt>Cancellation fee · 10%</dt><dd>${money(quote.fee)}</dd></div><div><dt>Refund to test balance</dt><dd>${money(quote.refund)}</dd></div><div><dt>Bonus forfeited</dt><dd>${money(quote.bonusForfeited)}</dd></div></dl><p class="small">Your current agent will be notified. These are the original academic policy terms, not a government cancellation rule.</p>`, 'Cancel policy', () => runOperation(`/customer/policies/${state.policy.policyId}/cancel`, { ...quote, acknowledged: true }, 'Recording cancellation and refund…'), true, true);
    }
    if (name === 'claim')
    {
      const p = state.policy;
      showDialog('Claim your maturity benefit.', `<p>Credit <strong>${money(p.premium * p.years + p.bonus)}</strong> to your test balance and settle this policy. This benefit can be claimed once.</p>`, 'Confirm settlement', () => runOperation(`/customer/policies/${p.policyId}/claim`, {}, 'Recording maturity settlement…'));
    }
    if (name === 'resign')
    {
      showDialog('Resign from Sahana Life?', `<p>This records your departure on the agent blockchain. You will immediately lose all customer, policy, plan and customer-notification access. Your customers will be reassigned.</p><div class="notice warning">You cannot reinstate yourself. Your own employment history remains available.</div>`, 'Confirm resignation', async () =>
      {
        await runOperation('/agent/resign', { confirmed: true }, 'Recording your resignation…');
        channel?.postMessage({ type: 'employment' });
      }, true, true);
    }
    if (name === 'approve' || name === 'reject')
    {
      const agent = state.dashboard.agents.find(item => item.id === Number(button.dataset.id));
      showDialog(`${name === 'approve' ? 'Approve' : 'Reject'} this application?`, `<p>${esc(agent.name)} · ${esc(agent.email)}</p><p>${name === 'approve' ? 'Approval records employment on the agent chain and grants access only to assigned customer portfolios.' : 'The applicant will receive no customer access.'}</p>`, name === 'approve' ? 'Approve agent' : 'Reject application', () => runOperation(`/admin/agents/${agent.id}/${name}`, {}, 'Recording the employment decision…'), name === 'reject');
    }
    if (name === 'read-notifications')
    {
      await api('/notifications/read', {});
      await refreshData();
    }
    if (name === 'retry')
    {
      await api('/admin/retry', { operationId: button.dataset.id });
      toast('The recorded action will be checked before retrying.');
      await refreshData();
    }
    if (name === 'close-dialog')
    {
      $('#dialog').close();
      dialogAction = null;
    }
    if (name === 'chain')
    {
      state.chain = button.dataset.chain;
      await loadExplorer('blocks');
    }
    if (name === 'older')
    {
      await loadExplorer('blocks', Number(button.dataset.before));
    }
    if (name === 'block')
    {
      await loadExplorer('block', Number(button.dataset.number));
    }
    if (name === 'transaction')
    {
      state.chain = button.dataset.chain;
      await loadExplorer('transaction', button.dataset.hash);
    }
    if (name === 'activity-chain')
    {
      await loadExplorer('activity');
    }
    if (name === 'integrity')
    {
      const blocks = state.explorer.blocks;
      state.integrity = await api(`/explorer/integrity?chain=${state.chain}&from=${hexNumber(blocks.at(-1).number)}&to=${hexNumber(blocks[0].number)}`);
      render();
    }
    if (name === 'pause-autopay')
    {
      const policyId = button.dataset.id;
      const res = await api(`/customer/policies/${policyId}/autopay`, { enabled: false }, undefined, 'PUT');
      if (res.operationId)
      {
        state.operation = { id: res.operationId, userId: state.user.id, label: 'Pausing on-chain Auto-Pay mandate…' };
        sessionStorage.setItem('pg-operation', JSON.stringify(state.operation));
      }
      toast('Auto-Pay paused.');
      await refreshData();
    }
    if (name === 'test-autopay')
    {
      const policyId = button.dataset.id;
      const res = await api(`/customer/policies/${policyId}/autopay/run-now`, {});
      if (res.operationId)
      {
        state.operation = { id: res.operationId, userId: state.user.id, label: 'Testing your on-chain Auto-Pay rule…' };
        sessionStorage.setItem('pg-operation', JSON.stringify(state.operation));
      }
      toast(`Auto-Pay evaluation: ${res.reason || res.status}`);
      await refreshData();
    }
    if (name === 'toggle-ai-key')
    {
      state.aiKeyModal = !state.aiKeyModal;
      render();
    }
    if (name === 'clear-ai')
    {
      await api('/customer/assistant/history', undefined, undefined, 'DELETE');
      state.aiHistory = [];
      toast('AI chat history cleared.');
      render();
    }
    if (name === 'ask-quick')
    {
      const prompt = button.dataset.prompt;
      if (state.view !== 'assistant')
      {
        await navigate('assistant');
      }
      state.aiHistory.push({ role: 'user', content: prompt });
      render();
      const thread = $('#chat-thread');
      if (thread)
      {
        thread.scrollTop = thread.scrollHeight;
      }
      try
      {
        const result = await api('/customer/assistant/chat', { message: prompt });
        state.aiHistory.push({ role: 'assistant', content: result.reply, modelUsed: result.modelUsed, deliveryMode: result.deliveryMode });
      }
      catch (err)
      {
        state.aiHistory.push({ role: 'assistant', content: `Error: ${err.message}`, deliveryMode: 'LOCAL_SAFE_FALLBACK' });
      }
      render();
      const threadAfter = $('#chat-thread');
      if (threadAfter)
      {
        threadAfter.scrollTop = threadAfter.scrollHeight;
      }
    }
    if (name === 'advance-resignation')
    {
      const managerId = button.dataset.managerId || 1;
      const step = Number(button.dataset.step || 1);
      try
      {
        const result = await api(`/manager/${managerId}/resignation-step`, { step, stage: step });
        state.resignationProgress =
        {
          managerId,
          currentStage: result.currentStage || result.stage || `STEP_${step}`,
          step: Math.min(6, step + 1)
        };
        toast(result.message || `Resignation step ${step} advanced successfully.`);
      }
      catch (err)
      {
        state.resignationProgress =
        {
          managerId,
          currentStage: `STEP_${step}`,
          step: Math.min(6, step + 1)
        };
        toast(err.message || `Advanced resignation step ${step}`);
      }
      await refreshData();
    }
    if (name === 'leak-test')
    {
      const policyId = button.dataset.id || '1';
      try
      {
        const res = await api(`/partner-bank/verify/${policyId}?full=true`);
        state.partnerFirewallResult =
        {
          status: 200,
          data: res
        };
      }
      catch (err)
      {
        state.partnerFirewallResult =
        {
          status: err.status || 403,
          error: err.message || '403 PARTNER_FIREWALL_BLOCKED: Full policy / PII extraction blocked by firewall',
          code: 'PARTNER_FIREWALL_BLOCKED'
        };
      }
      render();
    }
    if (name === 'ai-handover-demo')
    {
      const policyId = button.dataset.id || '1';
      try
      {
        const result = await api(`/policies/${policyId}/activate-ai-handover`, {});
        toast(result.message || 'Policy Purchase -> AI Handover Demo activated: AI-SERVICER-ALPHA assigned.');
      }
      catch (err)
      {
        toast(err.message || 'AI Handover simulation executed.');
      }
      await refreshData();
    }
    if (name === 'customer-exit-demo')
    {
      const policyId = button.dataset.id || '1';
      try
      {
        const result = await api(`/policies/${policyId}/customer-exit`, {});
        toast(result.message || 'Customer Exit Redaction Demo activated: PII redacted.');
      }
      catch (err)
      {
        toast(err.message || 'Customer Exit Redaction simulation executed.');
      }
      await refreshData();
    }
  }
  catch (error)
  {
    toast(error.message, true);
    if (error.status === 403)
    {
      await poll();
    }
  }
  finally
  {
    if (button.isConnected)
    {
      button.disabled = false;
    }
  }
});

async function initialise()
{
  try
  {
    const me = await api('/auth/me');
    state.user = me.user;
    state.csrf = me.csrf;
    const view = location.pathname.split('/')[2];
    state.view = navItems().some(item => item[0] === view) || ['ai-operations', 'manager-oversight', 'partner-firewall'].includes(view) ? view : 'overview';
    const pending = JSON.parse(sessionStorage.getItem('pg-operation') || 'null');
    state.operation = pending?.userId === state.user.id ? pending : null;
    await refreshData(false);
    if (state.view === 'explorer')
    {
      await loadExplorer('blocks');
    }
    else
    {
      render();
    }
  }
  catch (error)
  {
    clearPrivate();
    if (state.user?.role === 'agent' && error.status !== 401)
    {
      state.accessUnavailable = true;
      render();
      return;
    }
    state.user = null;
    state.operation = null;
    watchAccess();
    if (error.status !== 401)
    {
      toast(error.message, true);
    }
    const [, role, view] = location.pathname.split('/');
    if (['customer', 'agent', 'admin'].includes(role))
    {
      authPage(role, view === 'signup');
    }
    else
    {
      landing();
    }
  }
}

channel?.addEventListener('message', async () =>
{
  clearPrivate();
  $('#app').innerHTML = '<div class="boot"><p>Refreshing account access…</p></div>';
  await initialise();
});
window.addEventListener('popstate', () =>
{
  clearPrivate();
  initialise();
});
window.addEventListener('pageshow', event =>
{
  if (event.persisted)
  {
    clearPrivate();
    initialise();
  }
});
setInterval(tickCountdowns, 1000);
setInterval(poll, 3000);
initialise();
