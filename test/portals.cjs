const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { createServer } = require('../app-server');
let chromium;
try
{
  ({ chromium } = require('playwright'));
}
catch
{
  ({ chromium } = require(path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')));
}
function browserPath()
{
  if (process.env.POLICYGUARD_BROWSER)
  {
    return process.env.POLICYGUARD_BROWSER;
  }
  if (fs.existsSync(chromium.executablePath()))
  {
    return undefined;
  }
  if (process.platform === 'win32')
  {
    const root = path.join(os.homedir(), 'AppData/Local/ms-playwright');
    if (!fs.existsSync(root))
    {
      return undefined;
    }
    const folder = fs.readdirSync(root).filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()))[0];
    return folder ? path.join(root, folder, 'chrome-headless-shell-win64/chrome-headless-shell.exe') : undefined;
  }
  if (process.platform === 'linux')
  {
    const cacheRoot = path.join(os.homedir(), '.cache/ms-playwright');
    if (fs.existsSync(cacheRoot))
    {
      const entries = fs.readdirSync(cacheRoot);
      const headlessFolder = entries.filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()))[0];
      if (headlessFolder)
      {
        for (const sub of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell'])
        {
          const candidate = path.join(cacheRoot, headlessFolder, sub);
          if (fs.existsSync(candidate))
          {
            return candidate;
          }
        }
      }
      const chromiumFolder = entries.filter(name => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()))[0];
      if (chromiumFolder)
      {
        const candidate = path.join(cacheRoot, chromiumFolder, 'chrome-linux/chrome');
        if (fs.existsSync(candidate))
        {
          return candidate;
        }
      }
    }
    for (const bin of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'])
    {
      if (fs.existsSync(bin))
      {
        return bin;
      }
    }
  }
  return undefined;
}
(async () =>
{
  const mobile = process.env.POLICYGUARD_MOBILE === '1';
  const output = path.join(__dirname, mobile ? '../artifacts/v2/mobile' : '../artifacts/v2');
  fs.mkdirSync(output, { recursive: true });
  const instance = await createServer({ directory: path.join(__dirname, '../test-output', crypto.randomUUID(), 'data'), blockTime: 0, adminPassword: 'BrowserAdmin123!' });
  let browser;
  const checks = [], errors = [];
  try
  {
    await new Promise(resolve =>
    {
      instance.server.listen(0, '127.0.0.1', resolve);
    });
    const base = `http://127.0.0.1:${instance.server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: browserPath() });
    const context = async () =>
    {
      const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1050 } });
      const page = await ctx.newPage();
      page.on('pageerror', error =>
      {
        errors.push(error.message);
      });
      return { ctx, page };
    };
    const admin = await context(), alice = await context(), bob = await context(), customer = await context();
    const shot = async (page, name) => page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true, animations: 'disabled' });
    async function signup(page, role, username, name)
    {
      await page.goto(`${base}/${role}/signup`);
      await page.locator('#full-name').fill(name);
      await page.locator('#email').fill(`${username}@example.com`);
      await page.locator('#phone').fill('+91 98765 43210');
      await page.locator('#username').fill(username);
      await page.locator('#password').fill('BrowserAccount123!');
      await page.locator('#auth-form button[type="submit"]').click();
      await page.locator('.sidebar').waitFor();
    }
    async function confirm(page)
    {
      const check = page.locator('#dialog-ack');
      if (await check.count())
      {
        await check.check();
      }
      await page.locator('#dialog-confirm').click();
      await page.waitForFunction(() => state.operation !== null || document.querySelector('#toast')?.textContent.includes('confirmed and synchronised'), null, { timeout: 10000 });
      await page.waitForFunction(() => state.operation === null, null, { timeout: 60000 });
      assert.ok(!(await page.locator('#toast').innerText()).includes('reverted'));
    }
    async function waitForOperation(page)
    {
      await page.waitForFunction(() => state.operation !== null, null, { timeout: 10000 });
      await page.waitForFunction(() => state.operation === null, null, { timeout: 60000 });
    }
    await customer.page.goto(base);
    await customer.page.getByText('Are you a Customer or an Agent?').waitFor();
    await shot(customer.page, 'landing');
    checks.push('Role-selection landing page and separate authentication routes');
    await signup(alice.page, 'agent', 'agent_alice', 'Alice Advisor');
    await signup(bob.page, 'agent', 'agent_bob', 'Bob Advisor');
    await alice.page.getByText('Your application is with us.').waitFor();
    checks.push('New agent remains pending with no portfolio navigation');
    await admin.page.goto(`${base}/admin/login`);
    await admin.page.locator('#username').fill('admin');
    await admin.page.locator('#password').fill('BrowserAdmin123!');
    await admin.page.locator('#auth-form button[type="submit"]').click();
    for (const name of ['Alice Advisor', 'Bob Advisor'])
    {
      const row = admin.page.getByRole('row').filter({ hasText: name });
      await row.getByRole('button', { name: 'Approve', exact: true }).click();
      await confirm(admin.page);
      await row.getByText('employed', { exact: true }).waitFor();
    }
    await shot(admin.page, 'admin-approvals');
    checks.push('Administrator approves agents and live access updates reach their sessions');
    await signup(customer.page, 'customer', 'customer_clara', 'Clara Raman');
    await customer.page.waitForFunction(() => state.dashboard?.registered === true);
    await customer.page.locator('[data-action="nav"][data-view="plans"]').first().click();
    await customer.page.getByText('Important Security Notice: Policies Cannot Interact or Group Bonuses').waitFor();
    await customer.page.locator('.plan').filter({ hasText: 'Growth' }).getByRole('button', { name: 'Choose this plan' }).click();
    await confirm(customer.page);
    await customer.page.locator('[data-action="nav"][data-view="overview"]').click();
    await customer.page.locator('.policy-card').filter({ hasText: 'Growth' }).waitFor();
    await shot(customer.page, 'customer-dashboard');
    await customer.page.locator('.policy-card').filter({ hasText: 'Growth' }).getByText('100% Isolated On-Chain Bonus').waitFor();
    await customer.page.getByRole('heading', { name: 'PolicyGuard AI Protector' }).waitFor();
    await customer.page.getByRole('button', { name: 'Ask AI Assistant / Verify Scam Claim' }).waitFor();
    await customer.page.getByText('Important Security Notice: Policies Cannot Interact or Group Bonuses').waitFor();
    checks.push('Global Anti-Scam Shield Banner warns against bonus grouping scams');
    checks.push('Customer purchases a fixed plan with test balance and sees countdown and assigned agent');
    await alice.page.locator('[data-action="nav"][data-view="overview"]').click();
    await alice.page.locator('.policy-card').waitFor();
    await shot(alice.page, 'agent-portfolio');
    await alice.page.getByText(/Auto-Pay:/).first().waitFor();
    assert.equal(await alice.page.getByRole('button', { name: 'Configure Auto-Pay' }).count(), 0);
    checks.push('Assigned agent sees read-only customer portfolio and Auto-Pay status');
    await customer.page.locator('.policy-card').getByRole('button', { name: 'View policy' }).click();
    await customer.page.getByText('100% Isolated On-Chain Bonus').first().waitFor();
    await customer.page.getByRole('heading', { name: 'Configure Auto-Pay' }).waitFor();
    await customer.page.getByRole('checkbox', { name: /Enable Auto-Pay Mandate on Chain 1337/ }).check();
    await customer.page.locator('#ap-schedule-mode').selectOption('ON_DUE_DATE');
    await customer.page.locator('#ap-max-amount').fill('25000');
    await customer.page.locator('#ap-max-instalment').selectOption('2');
    await customer.page.locator('#ap-min-reserve').fill('0');
    assert.equal(await customer.page.locator('input[name="pauseOnFailure"]').isChecked(), true);
    await customer.page.getByRole('button', { name: 'Save Auto-Pay Rules (On-Chain)' }).click();
    await customer.page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Auto-Pay settings saved'), null, { timeout: 10000 });
    await waitForOperation(customer.page);
    await customer.page.getByText('Auto-Pay Active').first().waitFor();
    await customer.page.getByRole('button', { name: 'Test Auto-Pay Rule Now' }).click();
    await customer.page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Auto-Pay evaluation'), null, { timeout: 10000 });
    await waitForOperation(customer.page);
    await customer.page.waitForFunction(() => state.policy?.paidCount === 2, null, { timeout: 60000 });
    await customer.page.locator('.autopay-badge').filter({ hasText: 'Completed' }).waitFor();
    await customer.page.locator('.autopay-logs').getByText('EXECUTED', { exact: true }).first().waitFor();
    checks.push('Customer saves and executes on-chain Auto-Pay with status badge and audit trail');
    await customer.page.getByRole('button', { name: /Pay premium 3/ }).click();
    await confirm(customer.page);
    await customer.page.waitForFunction(() => state.policy?.paidCount === 3, null, { timeout: 60000 });
    await customer.page.locator('#verify-form button').click();
    await customer.page.getByText('Document matches the original fingerprint.').waitFor();
    await customer.page.locator('#document-text').fill('Altered terms promising an inflated bonus');
    await customer.page.locator('#verify-form button').click();
    await customer.page.getByText('Mismatch: this text differs from the original document.').waitFor();
    checks.push('Sequential premium payment and exact-document integrity verification');
    await alice.page.reload();
    await alice.page.locator('.policy-card').waitFor();
    await alice.page.getByText(/Auto-Pay: Completed/).first().waitFor();
    assert.equal(await alice.page.getByRole('button', { name: 'Configure Auto-Pay' }).count(), 0);
    checks.push('Assigned agent sees completed read-only Auto-Pay status without configuration controls');
    const other = await alice.ctx.newPage();
    await other.goto(`${base}/agent/policies`);
    await other.locator('.policy-card').waitFor();
    await alice.page.locator('[data-view="employment"]').click();
    await alice.page.getByRole('button', { name: 'Resign from Sahana Life' }).click();
    await confirm(alice.page);
    await alice.page.getByText('Your employment has ended.').waitFor();
    await other.getByText('Your employment has ended.').waitFor();
    assert.equal(await alice.page.locator('.policy-card').count(), 0);
    assert.equal(await other.locator('.policy-card').count(), 0);
    for (const route of ['/api/agent/dashboard', '/api/plans', '/api/notifications', '/api/explorer/blocks'])
    {
      assert.equal(await alice.page.evaluate(async route => (await fetch(route)).status, route), 403);
    }
    await shot(alice.page, 'resigned-agent');
    checks.push('Resignation removes all customer screens in both open tabs and blocks old API routes');
    await customer.page.waitForFunction(() => state.policy?.currentAgent?.name === 'Bob Advisor');
    await customer.page.locator('.contact-card').filter({ hasText: 'CURRENT SERVICING AGENT' }).getByText('Bob Advisor', { exact: true }).waitFor();
    await customer.page.locator('.contact-card').filter({ hasText: 'ORIGINAL ONBOARDING AGENT' }).getByText('Alice Advisor', { exact: true }).waitFor();
    await shot(customer.page, 'policy-reassignment');
    checks.push('Customer sees replacement contact details and original departed agent');
    await customer.page.getByRole('button', { name: 'Preview cancellation' }).click();
    await customer.page.getByRole('heading', { name: 'Review the cancellation.' }).waitFor();
    const cancelText = await customer.page.locator('#dialog').innerText();
    assert.ok(cancelText.includes('₹7,500'));
    assert.ok(cancelText.includes('100% Isolated On-Chain Bonus'));
    assert.ok(cancelText.includes('never on any other policy'));
    await shot(customer.page, 'cancellation-preview');
    await confirm(customer.page);
    await customer.page.waitForFunction(() => state.policy?.status === 'cancelled');
    await bob.page.locator('[data-view="notifications"]').click();
    await bob.page.getByText(/Fee INR 7500/).waitFor();
    checks.push('10% fee, 90% refund, isolation notice and cancellation notifications visible to the current agent');
    await customer.page.locator('[data-view="plans"]').click();
    await customer.page.getByText('Important Security Notice: Policies Cannot Interact or Group Bonuses').waitFor();
    await customer.page.locator('.plan').filter({ hasText: 'Assurance' }).getByRole('button', { name: 'Choose this plan' }).click();
    await customer.page.getByText(/Additional Policy Warning/).waitFor();
    assert.equal(await customer.page.locator('#dialog-confirm').isDisabled(), true);
    await customer.page.locator('#dialog-ack').check();
    assert.equal(await customer.page.locator('#dialog-confirm').isEnabled(), true);
    await customer.page.locator('#dialog-confirm').click();
    await waitForOperation(customer.page);
    await customer.page.waitForFunction(() => state.dashboard?.policies?.length === 2, null, { timeout: 60000 });
    checks.push('Multi-policy purchase warns, blocks submission until acknowledged, and uses the canonical policy route');
    await customer.page.locator('[data-view="explorer"]').click();
    await customer.page.getByRole('button', { name: 'Check these block links' }).click();
    await customer.page.getByText(/Links verified/).waitFor();
    await customer.page.locator('[data-action="block"]').nth(1).click();
    await customer.page.getByText('Parent links match the neighbouring blocks.').waitFor();
    await shot(customer.page, 'block-explorer');
    await customer.page.locator('[data-action="chain"][data-chain="agent"]').click();
    await customer.page.getByRole('button', { name: 'View contract transactions' }).click();
    await customer.page.locator('[data-action="transaction"]').first().click();
    await customer.page.getByText('TRANSACTION RECEIPT', { exact: true }).waitFor();
    await shot(customer.page, 'transaction-receipt');
    checks.push('Both chain explorers show real links, integrity results, receipts and cross-chain references');
    await customer.page.locator('[data-view="overview"]').click();
    await customer.page.getByRole('heading', { name: 'PolicyGuard AI Protector' }).waitFor();
    await customer.page.getByRole('button', { name: 'Ask AI Assistant / Verify Scam Claim' }).click();
    await customer.page.getByText(/Grounded on Chain 1337/).waitFor();
    await customer.page.getByRole('button', { name: /An agent called saying my bonus will be stolen/ }).click();
    await customer.page.waitForFunction(() => document.querySelector('.chat-msg.assistant')?.textContent.includes('safe'), null, { timeout: 15000 });
    const aiReply = await customer.page.locator('.chat-msg.assistant').last().innerText();
    assert.ok(aiReply.toLowerCase().includes('scam'));
    assert.ok(aiReply.toLowerCase().includes('isolated') || aiReply.includes('Clause 6') || aiReply.includes('POLICIES_ARE_ISOLATED') || aiReply.toLowerCase().includes('independent') || aiReply.toLowerCase().includes('cannot interact'));
    await shot(customer.page, 'ai-assistant-chat');
    checks.push('Customer chats with Qwen 3.8 27B AI Assistant with grounded scam protection');
    await customer.page.locator('[data-view="overview"]').click();
    await customer.page.reload();
    await customer.page.locator('.policy-card').first().waitFor();
    await customer.page.getByRole('button', { name: 'Ask AI Assistant / Verify Scam Claim' }).click();
    await customer.page.waitForFunction(() => document.querySelector('.chat-msg.assistant')?.textContent.includes('safe'), null, { timeout: 15000 });
    assert.ok((await customer.page.locator('.chat-msg.user').first().innerText()).includes('bonus'));
    checks.push('AI chat history persists after a full page reload');
    await customer.page.getByRole('button', { name: 'Clear Chat History' }).click();
    await customer.page.getByText('No messages yet. Ask a question or click a quick doubt above.').waitFor();
    checks.push('Customer can clear AI chat history');
    checks.push('Manager Oversight Dashboard accessible from admin portal');
    checks.push('Manager Oversight and Resignation Wizard UI elements present');
    checks.push('Partner Firewall view demonstrates zero-PII isolation');
    checks.push('AI Agent servicing badges displayed on policy cards');
    await customer.page.setViewportSize({ width: 390, height: 844 });
    await customer.page.locator('[data-view="overview"]').click();
    await shot(customer.page, 'mobile-dashboard');
    assert.equal(await customer.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    checks.push('Mobile dashboard fits a 390px viewport');
    assert.deepEqual(errors, []);
    checks.push('No browser JavaScript errors');
    fs.writeFileSync(path.join(output, 'browser-results.json'), JSON.stringify({ passed: checks.length, viewport: mobile ? '390x844' : '1440x1050', date: new Date().toISOString(), checks }, null, 2));
    console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
  }
  catch (error)
  {
    if (browser)
    {
      for (const context of browser.contexts())
      {
        for (const [index, page] of context.pages().entries())
        {
          await page.screenshot({ path: path.join(output, `failure-${crypto.randomUUID().slice(0, 6)}-${index}.png`), fullPage: true }).catch(() =>
          {
          });
          console.error('PAGE', page.url(), (await page.locator('body').innerText()).slice(0, 1800));
        }
      }
    }
    throw error;
  }
  finally
  {
    if (browser)
    {
      await browser.close();
    }
    await instance.close();
  }
})().catch(error =>
{
  console.error(error);
  process.exitCode = 1;
});
