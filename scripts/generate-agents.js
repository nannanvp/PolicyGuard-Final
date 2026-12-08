'use strict';

/*
 * PolicyGuard field-agent registry generator.
 *
 * Produces `public/agents.json` — a deterministic, fictional academic dataset of
 * 1,000 agents who visit customers for policy servicing. Almost every agent is
 * clear. A very small number carry complaint histories so the customer-facing
 * verification tool can demonstrate the fake-bonus-claim fraud pattern.
 *
 * Run: node scripts/generate-agents.js
 */

const fs = require('node:fs');
const path = require('node:path');

const FIRST_NAMES = [
  'Aarav', 'Aditi', 'Ajay', 'Akhil', 'Akshay', 'Amit', 'Ananya', 'Anil', 'Anjali', 'Arjun',
  'Arun', 'Asha', 'Ashok', 'Balaji', 'Bhavna', 'Chetan', 'Deepa', 'Deepak', 'Devika', 'Dhruv',
  'Divya', 'Ganesh', 'Gauri', 'Harish', 'Isha', 'Imran', 'Jaya', 'Karthik', 'Kavita', 'Kiran',
  'Lakshmi', 'Madhav', 'Meera', 'Mohan', 'Nandini', 'Naveen', 'Neha', 'Nikhil', 'Pallavi', 'Pooja',
  'Prakash', 'Priya', 'Rahul', 'Rajesh', 'Rakesh', 'Ramesh', 'Ravi', 'Ritu', 'Rohit', 'Sahana',
  'Sanjay', 'Sneha', 'Sourav', 'Sunita', 'Suresh', 'Swati', 'Tanvi', 'Uday', 'Varun', 'Vidya',
  'Vijay', 'Vikram', 'Vinod', 'Yash', 'Zoya'
];

const LAST_NAMES = [
  'Agarwal', 'Bhat', 'Chandra', 'Chaudhary', 'Das', 'Deshmukh', 'Desai', 'Dubey', 'Gandhi', 'Gill',
  'Gupta', 'Hegde', 'Iyer', 'Jain', 'Joshi', 'Kapoor', 'Kaur', 'Khan', 'Khatri', 'Kulkarni',
  'Kumar', 'Malhotra', 'Menon', 'Mehta', 'Mishra', 'Nair', 'Naidu', 'Pandey', 'Patel', 'Patil',
  'Pillai', 'Rao', 'Reddy', 'Roy', 'Saxena', 'Sen', 'Shah', 'Sharma', 'Sheikh', 'Shetty',
  'Singh', 'Sinha', 'Srinivasan', 'Sundaram', 'Swamy', 'Thakur', 'Tripathi', 'Varma', 'Verma', 'Yadav'
];

const BRANCHES = [
  ['Bengaluru', 'Karnataka', 'Indiranagar'], ['Mumbai', 'Maharashtra', 'Andheri East'],
  ['Pune', 'Maharashtra', 'Kothrud'], ['Chennai', 'Tamil Nadu', 'T. Nagar'],
  ['Hyderabad', 'Telangana', 'Banjara Hills'], ['Kochi', 'Kerala', 'Kakkanad'],
  ['Thiruvananthapuram', 'Kerala', 'Vazhuthacaud'], ['Coimbatore', 'Tamil Nadu', 'RS Puram'],
  ['Mysuru', 'Karnataka', 'Vijayanagar'], ['Mangaluru', 'Karnataka', 'Kadri'],
  ['Delhi', 'Delhi', 'Connaught Place'], ['Gurugram', 'Haryana', 'Sector 29'],
  ['Noida', 'Uttar Pradesh', 'Sector 18'], ['Jaipur', 'Rajasthan', 'C-Scheme'],
  ['Ahmedabad', 'Gujarat', 'Navrangpura'], ['Surat', 'Gujarat', 'Adajan'],
  ['Kolkata', 'West Bengal', 'Salt Lake'], ['Bhubaneswar', 'Odisha', 'Saheed Nagar'],
  ['Patna', 'Bihar', 'Boring Road'], ['Lucknow', 'Uttar Pradesh', 'Gomti Nagar'],
  ['Kanpur', 'Uttar Pradesh', 'Swaroop Nagar'], ['Indore', 'Madhya Pradesh', 'Vijay Nagar'],
  ['Bhopal', 'Madhya Pradesh', 'Arera Colony'], ['Nagpur', 'Maharashtra', 'Dharampeth'],
  ['Nashik', 'Maharashtra', 'College Road'], ['Vadodara', 'Gujarat', 'Alkapuri'],
  ['Visakhapatnam', 'Andhra Pradesh', 'Dwaraka Nagar'], ['Vijayawada', 'Andhra Pradesh', 'Benz Circle'],
  ['Madurai', 'Tamil Nadu', 'Anna Nagar'], ['Tiruchirappalli', 'Tamil Nadu', 'Thillai Nagar'],
  ['Guwahati', 'Assam', 'Zoo Road'], ['Ranchi', 'Jharkhand', 'Lalpur'],
  ['Raipur', 'Chhattisgarh', 'Shankar Nagar'], ['Dehradun', 'Uttarakhand', 'Rajpur Road'],
  ['Chandigarh', 'Chandigarh', 'Sector 17'], ['Ludhiana', 'Punjab', 'Model Town'],
  ['Amritsar', 'Punjab', 'Ranjit Avenue'], ['Jodhpur', 'Rajasthan', 'Sardarpura'],
  ['Udaipur', 'Rajasthan', 'Fateh Sagar'], ['Varanasi', 'Uttar Pradesh', 'Sigra'],
  ['Agra', 'Uttar Pradesh', 'Sanjay Place'], ['Meerut', 'Uttar Pradesh', 'Abulane'],
  ['Rajkot', 'Gujarat', 'Kalawad Road'], ['Jabalpur', 'Madhya Pradesh', 'Napier Town'],
  ['Gwalior', 'Madhya Pradesh', 'City Centre'], ['Aurangabad', 'Maharashtra', 'CIDCO'],
  ['Hubballi', 'Karnataka', 'Vidyanagar'], ['Belagavi', 'Karnataka', 'Tilakwadi'],
  ['Thrissur', 'Kerala', 'Round South'], ['Kozhikode', 'Kerala', 'Mavoor Road']
];

const TODAY = '2026-12-08';
const REGISTRY_VERSION = 'PG-FIELD-AGENTS-2026.12';

const RESERVED = [
  { index: 0, name: 'Ananya Sharma', projectAgent: true },
  { index: 1, name: 'Vikram Menon', projectAgent: true },
  { index: 41, name: 'Rakesh Deshmukh', fraud: true },
  { index: 176, name: 'Sunita Rao', flagged: true },
  { index: 309, name: 'Imran Sheikh', flagged: true },
  { index: 143, name: 'Naveen Kulkarni', review: true },
  { index: 231, name: 'Pallavi Desai', review: true },
  { index: 387, name: 'Harish Pillai', review: true },
  { index: 448, name: 'Bhavna Joshi', review: true },
  { index: 676, name: 'Uday Bhat', review: true }
];

const MODUS_OPERANDI = [
  {
    title: 'False bonus claims',
    detail: 'The agent repeatedly told the victim that a bonus had accumulated on the first policy, that the bonus could not be released unless the victim purchased a new policy, and that each new policy would unlock the bonus from the previous one. The narrative was repeated for years, creating a cycle of dependency.'
  },
  {
    title: 'Forced policy stacking',
    detail: 'Between 2009 and 2024 the victim was placed into numerous policies, often without a full explanation of premium obligations, policy terms or actual bonus eligibility. The agent filled forms on behalf of the victim, sometimes without proper consent or clarity.'
  },
  {
    title: 'Bonus diversion',
    detail: 'Whenever a policy matured or generated a bonus, the agent intercepted communication from the insurer and redirected payouts to himself using forged documents or manipulated contact details. The victim was told the bonus was still processing, blocked due to compliance issues, or adjusted into a new policy.'
  },
  {
    title: 'Information control',
    detail: 'To maintain the scam the agent discouraged the victim from visiting the insurer branch, insisted that internal staff would mishandle the case, and used fear tactics such as penalties, lapses or loss of benefits to prevent independent verification.'
  }
];

const FRAUD_COMPLAINTS = [
  {
    reference: 'CMP-2009-0142', year: 2009, category: 'False bonus claim', severity: 'critical',
    summary: 'Told a policyholder that a bonus had accumulated on an old policy and could only be released by buying another policy. The bonus did not exist as described.',
    status: 'Referred to the insurance ombudsman and police; agent record flagged'
  },
  {
    reference: 'CMP-2014-0318', year: 2014, category: 'Forced policy stacking', severity: 'critical',
    summary: 'Placed the same customer into multiple policies over several years and filled proposal forms without explaining premiums, terms or bonus eligibility.',
    status: 'Upheld by internal review; repeated pattern recorded'
  },
  {
    reference: 'CMP-2018-0871', year: 2018, category: 'Bonus diversion', severity: 'critical',
    summary: 'Intercepted maturity correspondence, changed contact details and redirected a payout. The customer was told the bonus was blocked for compliance.',
    status: 'Referred to authorities; payout-redirection evidence preserved'
  },
  {
    reference: 'CMP-2021-0446', year: 2021, category: 'Information control and fear tactics', severity: 'high',
    summary: 'Warned the customer that visiting the branch would cause penalties and lapse the policy, preventing independent verification of the bonus.',
    status: 'Recorded; agent instructed to stop customer contact'
  },
  {
    reference: 'CMP-2024-0199', year: 2024, category: 'Advance-fee fraud — ₹7 lakh bonus example', severity: 'critical',
    summary: 'A retired person received a call claiming an old LIC policy was eligible for a ₹7 lakh loyalty bonus. The caller demanded ₹35,000 as a processing fee, then another ₹50,000 as tax clearance. The promised bonus never arrived.',
    status: 'Under investigation; affected customers advised to meet the office'
  },
  {
    reference: 'CMP-2024-0207', year: 2024, category: 'False bonus claim / policy stacking', severity: 'critical',
    summary: 'Repeated the claim that each new policy would unlock the previous policy bonus. The victim remained in a dependency cycle for years.',
    status: 'Referred to authorities'
  },
  {
    reference: 'CMP-2024-0221', year: 2024, category: 'Bonus diversion', severity: 'critical',
    summary: 'Customer was told the matured bonus was "still processing" and later "adjusted" into a new policy without consent.',
    status: 'Referred to authorities'
  }
];

const FLAGGED_COMPLAINTS = {
  'PG-0177': [
    {
      reference: 'CMP-2022-0512', year: 2022, category: 'False bonus claim / advance fee', severity: 'high',
      summary: 'Called a customer about a fictitious pending bonus and requested a ₹28,000 processing fee before release.',
      status: 'Complaint upheld; agent under restriction'
    },
    {
      reference: 'CMP-2023-0674', year: 2023, category: 'False bonus claim', severity: 'high',
      summary: 'Claimed a new policy was required to unlock an old policy bonus. No such product rule exists.',
      status: 'Referred for disciplinary review'
    },
    {
      reference: 'CMP-2024-0810', year: 2024, category: 'Advance fee / urgency', severity: 'high',
      summary: 'Told a customer the bonus would expire within 24 hours unless GST and service fees were paid immediately.',
      status: 'Under investigation'
    }
  ],
  'PG-0310': [
    {
      reference: 'CMP-2021-0733', year: 2021, category: 'Forced policy stacking', severity: 'high',
      summary: 'Placed a customer in three policies in one year without explaining premium obligations or bonus eligibility.',
      status: 'Complaint upheld; remediation recorded'
    },
    {
      reference: 'CMP-2023-0919', year: 2023, category: 'Mis-selling / documentation', severity: 'medium',
      summary: 'Proposal forms were completed on the customer\'s behalf without confirming the declared details.',
      status: 'Warning issued; follow-up audit required'
    }
  ]
};

const REVIEW_COMPLAINTS = [
  {
    reference: 'CMP-2025-0304', year: 2025, category: 'Documentation discrepancy', severity: 'medium',
    summary: 'A contact number on a proposal form differed from the customer\'s verified number. No money was lost.',
    status: 'Under review; identity re-verification pending'
  }
];

const CLEAR_NOTES = [
  'No complaints recorded. Employment and identity verified on the agent ledger.',
  'No customer complaints. Last verification completed this quarter.',
  'Registry clear. No fake-bonus, advance-fee or policy-stacking complaints on record.',
  'Verified field agent. No scam-related complaints from previous customers.',
  'Clear record. Customer feedback and documentation checks completed.'
];

function pad(value, size)
{
  return String(value).padStart(size, '0');
}

function normaliseName(name)
{
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '.');
}

function buildNames()
{
  const reservedNames = new Set(RESERVED.map(item => item.name));
  const generated = [];
  for (const first of FIRST_NAMES)
  {
    for (const last of LAST_NAMES)
    {
      const name = `${first} ${last}`;
      if (!reservedNames.has(name))
      {
        generated.push(name);
      }
    }
  }
  const target = 1000 - RESERVED.length;
  if (generated.length < target)
  {
    throw new Error('Not enough unique name combinations.');
  }
  const names = new Array(1000);
  for (const reserved of RESERVED)
  {
    names[reserved.index] = reserved.name;
  }
  let cursor = 0;
  for (let index = 0; index < names.length; index++)
  {
    if (!names[index])
    {
      names[index] = generated[cursor++];
    }
  }
  return names;
}

function buildAgents()
{
  const names = buildNames();
  const reservedByName = new Map(RESERVED.map(item => [item.name, item]));
  return names.map((name, index) =>
  {
    const id = `PG-${pad(index + 1, 4)}`;
    const special = reservedByName.get(name) || {};
    const [city, state, area] = BRANCHES[index % BRANCHES.length];
    const licensedSince = special.fraud ? 1999 : 1998 + ((index * 7) % 27);
    const base =
    {
      id,
      name,
      phone: `+91 9${pad((800000000 + ((index + 1) * 104729)) % 100000000, 9)}`,
      email: `${normaliseName(name)}.${id.toLowerCase()}@agent.sahana.example`,
      branch: `${city} — ${area}`,
      city,
      region: state,
      licensedSince,
      status: 'CLEAR',
      riskLevel: 'LOW',
      complaintCount: 0,
      scamRelatedComplaints: 0,
      complaints: [],
      lastVerified: `2026-${pad(9 + (index % 3), 2)}-${pad(1 + (index % 27), 2)}`,
      notes: CLEAR_NOTES[index % CLEAR_NOTES.length],
      registryVersion: REGISTRY_VERSION,
      safeToProceed: true
    };

    if (special.projectAgent)
    {
      base.notes = 'Project-assigned agent. Employment, identity and customer servicing record verified on the agent ledger. No complaint history.';
      base.projectAgent = true;
    }

    if (special.fraud)
    {
      base.licensedSince = 1999;
      base.status = 'FLAGGED';
      base.riskLevel = 'CRITICAL';
      base.complaintCount = FRAUD_COMPLAINTS.length;
      base.scamRelatedComplaints = FRAUD_COMPLAINTS.length;
      base.complaints = FRAUD_COMPLAINTS;
      base.modusOperandi = MODUS_OPERANDI;
      base.lastVerified = TODAY;
      base.notes = 'A 25-year fake-bonus-claim pattern recorded between 2009 and 2024. False bonus claims, forced policy stacking, bonus diversion and information control. Referred to the insurance ombudsman and police. Do not proceed without an in-person office verification.';
      base.safeToProceed = false;
      base.actionStatus = 'Referred to authorities';
    }
    else if (special.flagged)
    {
      base.status = 'FLAGGED';
      base.riskLevel = 'HIGH';
      base.complaints = FLAGGED_COMPLAINTS[id] || [];
      base.complaintCount = base.complaints.length;
      base.scamRelatedComplaints = base.complaints.filter(item => /bonus|advance|fee|stacking/i.test(`${item.category} ${item.summary}`)).length;
      base.lastVerified = TODAY;
      base.notes = 'Scam-related complaints upheld or under investigation. Customer must meet the Sahana Life office before proceeding with a new policy.';
      base.safeToProceed = false;
      base.actionStatus = 'Subject to office review';
    }
    else if (special.review)
    {
      base.status = 'UNDER_REVIEW';
      base.riskLevel = 'MEDIUM';
      base.complaints = REVIEW_COMPLAINTS;
      base.complaintCount = 1;
      base.scamRelatedComplaints = 0;
      base.lastVerified = TODAY;
      base.notes = 'A minor documentation complaint is under review. No fake-bonus or advance-fee complaint is recorded, but office confirmation is advised before proceeding.';
      base.safeToProceed = false;
      base.actionStatus = 'Verification pending';
    }

    return base;
  });
}

const agents = buildAgents();
const summary =
{
  total: agents.length,
  clear: agents.filter(agent => agent.status === 'CLEAR').length,
  flagged: agents.filter(agent => agent.status === 'FLAGGED').length,
  underReview: agents.filter(agent => agent.status === 'UNDER_REVIEW').length,
  withComplaints: agents.filter(agent => agent.complaintCount > 0).length,
  scamRelatedComplaints: agents.reduce((sum, agent) => sum + agent.scamRelatedComplaints, 0)
};

const output =
{
  registry: 'PolicyGuard field-agent verification registry',
  version: REGISTRY_VERSION,
  generatedAt: new Date().toISOString(),
  disclaimer: 'Fictional academic dataset. Names, phone numbers and complaint records are invented for the BACSE350 PolicyGuard demonstration and do not describe real people. Project-assigned agents are verified and clear; a very small number of records are deliberately flagged to demonstrate fake-bonus-claim fraud awareness.',
  summary,
  fraudPattern: {
    name: 'Typical fake bonus claim fraud',
    duration: '25 years',
    steps: [
      'Collect policyholder information — criminals obtain policy numbers, phone numbers and personal details through leaked databases or other sources.',
      'Make a fake bonus announcement — the victim receives a call claiming that their old insurance policy has accumulated a bonus of ₹5 lakh or ₹10 lakh.',
      'Create urgency and trust — the caller claims that the bonus will expire unless the policyholder completes verification immediately.',
      'Demand advance payments — the victim is asked to pay processing charges, GST, service fees, TDS, registration fees or policy activation charges.',
      'Collect additional payments — after receiving the first payment, criminals invent further charges to release the promised bonus.',
      'Disappear — once sufficient money is collected, the callers disconnect their phones and disappear.'
    ],
    example: 'A retired person receives a call claiming that an old LIC policy is eligible for a ₹7 lakh loyalty bonus. The caller demands ₹35,000 as a processing fee. After payment, another person claiming to be an accounts officer demands ₹50,000 as tax clearance. The promised bonus never arrives.',
    modusOperandi: MODUS_OPERANDI
  },
  agents
};

const destination = path.join(__dirname, '..', 'public', 'agents.json');
fs.writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(`Wrote ${agents.length} agents to ${destination}`);
console.log(JSON.stringify(summary, null, 2));
console.log(`Fraud demo agent: ${agents[41].name} (${agents[41].id}) with ${agents[41].complaintCount} complaints.`);
