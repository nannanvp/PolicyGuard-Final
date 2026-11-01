# PolicyGuard V2 — Technical Architectural Brief & System Intricacies

---

## 1. Executive Summary & Problem Space

The Indian insurance sector (regulated by IRDAI and subject to the Digital Personal Data Protection Act) faces three systemic vulnerabilities:

1. **Agent Poaching & Churn Risk:** Insurance agents frequently jump between rival insurers every 2–3 years. When leaving, agents routinely exfiltrate confidential customer portfolios, contact information, and policy schedules to poach policyholders or lure them into surrendering healthy policies.
2. **The "Bonus Grouping" Deception:** Malicious agents contact elderly or vulnerable policyholders claiming their accrued bonuses are "frozen" or "at risk of being stolen by the insurer" unless they purchase a second policy to "group or unlock" bonuses. In reality, each policy is strictly independent, and the agent's claim is an aggressive scam designed to earn fresh sales commissions.
3. **Bancassurance / Partner Bank Scraping:** Partner tie-up banks and financial aggregators attempting to verify policy liens routinely scrape full policy parameters, customer PII (phone, email, bank account, medical history, and sum assured) to cross-sell predatory loans or competing financial products.

**PolicyGuard V2** solves these vulnerabilities by pairing **dual-chain Ethereum smart contracts** with **autonomous AI policy servicing**, **strict cryptographic plan redaction**, a **6-stage sequential Manager anti-poaching lock**, and an **uncompromising Partner Bank Zero-PII Firewall**.

---

## 2. Dual-Chain Blockchain Architecture

PolicyGuard separates financial policy state from human employment records across two independent, locally simulated Ethereum networks (via Ganache & Ethers v6):

```
┌──────────────────────────────────────────────┐        ┌──────────────────────────────────────────────┐
│         CUSTOMER CHAIN (Chain ID: 1337)      │        │          AGENT CHAIN (Chain ID: 1338)        │
├──────────────────────────────────────────────┤        ├──────────────────────────────────────────────┤
│ • CustomerLedger.sol                         │        │ • AgentLedger.sol                            │
│ • Policy issuance, terms fingerprinting      │        │ • Human agent employment vetting             │
│ • Locked maturity bonus calculation          │◄──────►│ • Real-time employment revocation on resign  │
│ • Sequential premium payments                │ Cross- │ • 6-Stage Manager Resignation State Machine  │
│ • On-Chain Auto-Pay mandates & limits        │ Chain  │ • Onboarding referral history registry       │
│ • Cryptographic Policy Isolation Invariant   │ Relay  │ • Zero customer PII stored on this chain     │
└──────────────────────────────────────────────┘        └──────────────────────────────────────────────┘
```

### Key Invariants Enforced by Smart Contracts:
* **Strict Policy Isolation (`POLICIES_ARE_ISOLATED`):** Every policy is an independent smart contract record. No policy can interact with, inherit bonuses from, or merge with any other policy under any circumstance.
* **Document Fingerprinting (Clause 6):** When a policy is issued, the exact-text terms are hashed with SHA-256 (`termsHash`). Any altered document presented later is immediately flagged as a fingerprint mismatch.
* **Dual-Ledger Employment Verification:** A policy transaction will fail closed on Chain 1337 if the servicing or onboarding agent's active employment cannot be independently attested on Chain 1338.

---

## 3. Core Functional Pillars & Security Innovations

### Feature A: Immediate AI Agent Takeover on Policy Issuance
* **The Vulnerability:** Human agents maintain ongoing relationships with customers, allowing them to exploit customer trust over years.
* **The V2 Solution:** The instant a policy is issued and marked `ACTIVE`, the human onboarding agent is **permanently detached** from policy servicing (`humanAgentAccessRevoked: true`).
* **Autonomous AI Servicing:** Servicing is transferred to autonomous AI agent nodes (`AI-SERVICER-ALPHA` / `AI-AGENT-CORE`). The AI Agent handles:
  * Annual premium countdowns and maturity tracking.
  * Routine coverage queries and terms explanations.
  * Pre-execution verification of on-chain Auto-Pay rules.
  * Every autonomous action is recorded in an immutable ledger (`aiActionLogs`) visible to overseeing managers.

### Feature B: Post-Issuance & Post-Exit Insurance Plan Redaction
* **Post-Issuance Human Redaction:** Once the AI Agent takes over, the human onboarding agent's dashboard retains only an anonymized commission/referral reference. Full plan details (sum assured, nominees, riders, bank account masks, and medical underwriting notes) are permanently scrubbed.
* **Post-Exit Redaction:** When a customer cancels, ports, or exits a policy (`EXITED` or `CANCELLED`), the servicing context is sealed:
  * All sensitive fields in agent-accessible projections are replaced with `[REDACTED_POST_EXIT]`.
  * A cryptographic SHA-256 audit digest (`planSummaryHash`) is recorded on the ledger to satisfy regulatory auditability without retaining raw customer PII.

### Feature C: Manager Oversight Command Center
* **Role Definition:** The `MANAGER` role provides supervisory governance over the autonomous AI agents and customer portfolio health.
* **Dashboard Capabilities (`/api/manager/oversight`):**
  * Supervise all active, cancelled, and exited customer policies.
  * Audit the live **AI Agent Action Ledger** (`AUTO_RENEWAL_PROCESSED`, `CLAIM_TRIAGED`, `RISK_FLAG_RAISED`).
  * Review, approve, or override high-impact AI Agent decisions.
  * Monitor the **Security Audit Feed** tracking blocked partner bank leak attempts.

### Feature D: 6-Stage Manager Resignation Lock (Anti-Poaching)
To prevent managers from abruptly defecting to competing insurers with customer portfolio intelligence, a Manager cannot resign with a single click. The system enforces a strict sequential 6-stage lock:

```
[ Stage 1: DECLARE_INTENT ]
  │  • Freezes raw customer data export capabilities immediately.
  ▼
[ Stage 2: CLEAR_AI_ESCALATIONS ]
  │  • Verifies all pending AI agent override queues are transferred or resolved (pendingApprovals === 0).
  ▼
[ Stage 3: VERIFY_COOLING_OFF ]
  │  • Enforces cryptographic time-lock (90-day anti-poaching cooling-off period).
  ▼
[ Stage 4: ASSIGN_SUCCESSOR ]
  │  • Custody of portfolios and AI agent supervision transferred to a verified successor (successorManagerId).
  ▼
[ Stage 5: SIGN_NON_COMPETE ]
  │  • departing manager signs and records a cryptographic non-poaching & zero-data-retention attestation hash.
  ▼
[ Stage 6: FINALIZE_RESIGNATION ]
     • Compliance Board (Admin) executes final multi-sig; manager credentials permanently revoked and encryption keys rotated.
```
* **Sequential Integrity:** Skipping any stage (e.g., trying to jump from Stage 1 to Stage 4) throws an error and is strictly rejected by both backend validation and on-chain modifiers.

### Feature E: Tie-Up Organization / Partner Bank Data Firewall
* **Threat Model:** Bancassurance tie-up banks frequently attempt to scrape policyholder details, contact info, and premium amounts to market competing credit cards and personal loans.
* **Firewall Enforcement (`/api/partner-bank/verify/:id`):**
  * When a tie-up bank requests policy verification, the request passes through the **Partner Bank Firewall**.
  * The bank receives only a **Sanitized Zero-PII Payload**:
    * `policyReferenceToken`: Opaque verification UUID.
    * `lienOrMandateStatus`: `"ACTIVE"`.
    * `escrowVerificationHash`: SHA-256 cryptographic proof that an escrowed lien exists on Chain 1337.
  * **Strictly Blocked Fields:** Customer Name, Email, Phone, Address, PAN, Wallet Balance, Nominee, Medical History, Sum Assured, and Premium Amount.
  * **Scraping Defense:** If a partner bank attempts to append `?full=true` or query full customer endpoints, the request is terminated with **HTTP 403 `PARTNER_FIREWALL_BLOCKED`** and logged into the manager's security audit ledger.

---

## 4. AI Protector (Live Groq Inference & Grounding)

PolicyGuard V2 integrates live LLM inference to protect policyholders against social engineering and fraud:

* **Engine:** Powered by Alibaba's **Qwen 3.8 27B** (`qwen/qwen3.8-27b`) running on Groq Free Tier API with ultra-low latency.
* **On-Chain Grounding:** The assistant is supplied with a dynamic, authenticated context containing the customer's live policies on Chain 1337 and servicing agent status on Chain 1338.
* **Anti-Scam Invariants:** Hardcoded platform rules within the prompt instruct the model to immediately reassure anxious customers, explain that policies cannot group bonuses, and flag suspicious former agent calls as active scams.
* **Graceful Degradation:** If the Groq API key is absent, depleted, or offline, the engine seamlessly engages a deterministic, privacy-safe fallback (`LOCAL_SAFE_FALLBACK`) ensuring the customer is never left without assistance.
* **Rate-Limiting:** Sliding-window rate limiter (12 requests/minute) protects inference infrastructure against denial-of-service bursts.

---

## 5. On-Chain Auto-Pay Engine

To eliminate human error and predatory debit schemes, Auto-Pay is governed on-chain:
* **Mandate Configuration:** Customers configure rules on CustomerLedger:
  * `scheduleMode`: Automated execution on exact due dates.
  * `maxAmountPaise`: Hard cap on the maximum allowable single debit.
  * `stopAfterInstalment`: Pre-agreed instalment limit.
  * `minBalanceReservePaise`: If debiting premium would drop wallet balance below this reserve, the transaction safely skips and pauses without touching funds.
* **Audit Trail:** Every execution or guardrail skip records an on-chain receipt and an entry in `autoPayLogs`.
* **Mandate Revocation:** Early cancellation of the policy automatically revokes the mandate on Chain 1337.

---

## 6. Pre-Enrollment vs. Post-Enrollment Role Matrix

| Capability / Permission | Role | Before Policy Enrollment | After Policy Enrollment |
| :--- | :--- | :--- | :--- |
| **Policy Terms & Bonus** | **Customer** | Explores catalog; inspects fixed premium & terms | Locked on Chain 1337 with unalterable SHA-256 terms fingerprint |
| **Servicing Relationship** | **Customer** | Assigned least-loaded human onboarding advisor | Human agent detached; serviced 100% by autonomous AI Agent |
| **Auto-Pay Governance** | **Customer** | Mandate inactive | Full control over on-chain caps, reserve limits, and pause triggers |
| **Anti-Scam AI Advisory** | **Customer** | Pre-purchase scam & terms advice | Grounded live scam verification, Auto-Pay queries, and cancellation previews |
| **Cancellation & Refund** | **Customer** | N/A | Previews 10% fee deduction, 90% wallet refund, and bonus forfeiture |
| **Portfolio Supervision** | **Manager** | Monitors agent onboarding readiness & leads | Central Command Center: supervises all active/exited policies & AI action logs |
| **AI Action Governance** | **Manager** | Verifies active AI agent node health | Inspects immutable `aiActionLogs`; reviews, approves, or overrides AI decisions |
| **Resignation Workflow** | **Manager** | Normal active executive | Bound by 6-stage anti-poaching lock; data exports frozen immediately |
| **Compliance Vetting** | **Admin** | Approves human agent employment on Chain 1338 | Authorizes AI handover, triggers exit redaction, rotates encryption keys |
| **Relay Intervention** | **Admin** | Monitors cross-chain relay queues | Resolves stuck cross-chain relay jobs via `/admin/retry` |
| **Partner Bank Visibility**| **Partner Bank**| Zero access | Zero-PII only: opaque reference token, lien status, and escrow hash |

---

## 7. Technology Stack & Verification Metrics

* **Runtime:** Node.js v24 LTS (`node:sqlite` DatabaseSync, Native Fetch, Web Crypto API)
* **Blockchain Layer:** Ganache v7.9.2, Ethers.js v6.15.0, Solidity v0.8.30
* **AI Inference:** Groq Cloud Chat Completions API (`qwen/qwen3.8-27b`)
* **Browser Automation:** Playwright Chromium headless engine

### Test Verification Summary:
```
✔ Core Acceptance Suite (npm test):                32 / 32 Passed
✔ End-to-End Multi-Role Browser (portals.cjs):     23 / 23 Checks Passed
✔ Deep Security & Invariant Suite (deep-system):   20 / 20 Checks Passed
─────────────────────────────────────────────────────────────────────────
TOTAL VERIFIED INVARIANTS:                         75 / 75 PASSED (100%)
```

---
*Document generated for PolicyGuard V2 academic insurance environment · Sahana Life.*
