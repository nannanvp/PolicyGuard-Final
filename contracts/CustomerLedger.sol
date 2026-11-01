pragma solidity ^0.8.24;

contract CustomerLedger
{
    uint256 public constant YEAR = 365 days;
    bool public constant POLICIES_ARE_ISOLATED = true;

    struct Policy
    {
        address holder;
        address onboardingAgent;
        uint8 plan;
        uint256 annualPremium;
        uint256 yearsCount;
        uint256 bonus;
        uint256 issuedAt;
        bytes32 termsHash;
        uint256 instalmentsPaid;
        uint8 status;
        uint256 fee;
        uint256 returnedAmount;
    }

    struct AutoPayMandate
    {
        bool enabled;
        uint256 maxAmountPaise;
        uint256 maxInstalmentNumber;
        uint256 minBalanceReservePaise;
        uint64 updatedAt;
    }

    address public immutable administrator;
    address public immutable relay;

    mapping(bytes32 => Policy) private policies;
    mapping(bytes32 => AutoPayMandate) private autoPayMandates;
    mapping(address => uint256) public balances;
    mapping(address => bool) public customers;
    mapping(address => bool) public employed;
    mapping(address => address) public servicingAgent;
    mapping(bytes32 => bool) public applied;
    mapping(bytes32 => address) public assignedAiAgent;
    mapping(bytes32 => bool) public humanAgentAccessRevoked;
    mapping(bytes32 => bytes32) public planSummaryHash;
    mapping(address => bool) public tieUpOrgs;

    event OperationApplied(bytes32 indexed operationId);
    event CustomerRegistered(address indexed customer, uint256 credit);
    event PolicyPurchased(
        bytes32 indexed policyId,
        address indexed holder,
        address indexed onboardingAgent,
        uint8 plan,
        uint256 annualPremium,
        uint256 yearsCount,
        uint256 bonus,
        uint256 issuedAt,
        bytes32 termsHash
    );
    event PremiumPaid(
        bytes32 indexed policyId,
        address indexed holder,
        uint256 instalment,
        uint256 amount,
        uint256 totalPaid
    );
    event PolicyClosed(
        bytes32 indexed policyId,
        address indexed holder,
        uint8 status,
        uint256 fee,
        uint256 refund,
        uint256 bonusPaid
    );
    event AutoPayConfigured(
        bytes32 indexed policyId,
        address indexed holder,
        bool enabled,
        uint256 maxAmountPaise,
        uint256 maxInstalmentNumber,
        uint256 minBalanceReservePaise
    );
    event AutoPayExecuted(
        bytes32 indexed policyId,
        uint256 instalmentNumber,
        uint256 amountPaise,
        uint256 remainingBalancePaise
    );
    event MirrorApplied(bytes32 indexed sourceEvent);

    constructor(address relayAddress)
    {
        administrator = msg.sender;
        relay = relayAddress;
    }

    modifier once(bytes32 operationId)
    {
        require(operationId != bytes32(0) && !applied[operationId], "Operation already applied");
        applied[operationId] = true;
        _;
        emit OperationApplied(operationId);
    }

    modifier onlyRelay()
    {
        require(msg.sender == relay, "Only relay");
        _;
    }

    modifier onlyHolder(bytes32 policyId)
    {
        require(policies[policyId].holder == msg.sender, "Only policyholder");
        _;
    }

    modifier onlyAuthorizedInternal()
    {
        require(!tieUpOrgs[msg.sender], "PARTNER_FIREWALL_BLOCKED");
        _;
    }

    function registerCustomer(address customer, bytes32 operationId) external once(operationId)
    {
        require(msg.sender == administrator, "Only administrator");
        require(customer != address(0) && !customers[customer], "Customer already registered");
        customers[customer] = true;
        balances[customer] = 50000000;
        emit CustomerRegistered(customer, 50000000);
    }

    function planTerms(uint8 plan) public pure returns (uint256 premium, uint256 yearsCount, uint256 bonus)
    {
        if (plan == 1)
        {
            return (1200000, 1, 100000);
        }
        if (plan == 2)
        {
            return (2500000, 3, 1000000);
        }
        require(plan == 3, "Unknown plan");
        return (4000000, 5, 4000000);
    }

    function purchase(
        bytes32 policyId,
        uint8 plan,
        address agent,
        bytes32 documentHash,
        bytes32 operationId
    ) external once(operationId)
    {
        require(customers[msg.sender], "Only registered customer");
        require(policyId != bytes32(0) && policies[policyId].holder == address(0), "Policy already exists");
        require(employed[agent], "Agent is not employed");
        require(servicingAgent[msg.sender] == address(0) || servicingAgent[msg.sender] == agent, "Use current servicing agent");
        require(documentHash != bytes32(0), "Missing document hash");
        (uint256 premium, uint256 yearsCount, uint256 bonus) = planTerms(plan);
        require(balances[msg.sender] >= premium, "Insufficient test balance");
        balances[msg.sender] -= premium;
        policies[policyId] = Policy(
            msg.sender,
            agent,
            plan,
            premium,
            yearsCount,
            bonus,
            block.timestamp,
            documentHash,
            1,
            0,
            0,
            0
        );
        emit PolicyPurchased(policyId, msg.sender, agent, plan, premium, yearsCount, bonus, block.timestamp, documentHash);
        emit PremiumPaid(policyId, msg.sender, 1, premium, premium);
    }

    function verifyPolicyIsolation(uint256, uint256) public pure returns (bool isolated, string memory rule)
    {
        return (
            POLICIES_ARE_ISOLATED,
            "Each policy is an independent financial record. Policies cannot interact, merge, group bonuses, unlock bonuses, or mutate one another's state."
        );
    }

    function getPolicy(bytes32 policyId) public view onlyAuthorizedInternal returns (Policy memory)
    {
        require(policies[policyId].holder != address(0), "Policy not found");
        return policies[policyId];
    }

    function getAutoPayMandate(bytes32 policyId) public view returns (AutoPayMandate memory)
    {
        require(policies[policyId].holder != address(0), "Policy not found");
        return autoPayMandates[policyId];
    }

    function configureAutoPay(
        bytes32 policyId,
        bool enabled,
        uint256 maxAmountPaise,
        uint256 maxInstalmentNumber,
        uint256 minBalanceReservePaise
    ) external onlyHolder(policyId)
    {
        Policy storage policy = policies[policyId];
        require(policy.status == 0, "Policy is closed");
        require(maxInstalmentNumber <= policy.yearsCount, "Instalment cap exceeds term");
        if (enabled)
        {
            require(policy.instalmentsPaid < policy.yearsCount, "All premiums paid");
            require(maxAmountPaise >= policy.annualPremium, "Cap below annual premium");
            require(maxInstalmentNumber > policy.instalmentsPaid, "Cap below next instalment");
        }
        else
        {
            if (maxAmountPaise == 0)
            {
                maxAmountPaise = policy.annualPremium;
            }
            if (maxInstalmentNumber == 0)
            {
                maxInstalmentNumber = policy.yearsCount;
            }
        }
        autoPayMandates[policyId] = AutoPayMandate(
            enabled,
            maxAmountPaise,
            maxInstalmentNumber,
            minBalanceReservePaise,
            uint64(block.timestamp)
        );
        emit AutoPayConfigured(policyId, msg.sender, enabled, maxAmountPaise, maxInstalmentNumber, minBalanceReservePaise);
    }

    function executeAutoPayPremium(bytes32 policyId) external onlyHolder(policyId)
    {
        Policy storage policy = policies[policyId];
        AutoPayMandate storage mandate = autoPayMandates[policyId];
        require(mandate.enabled, "Auto-Pay is disabled");
        require(policy.status == 0, "Policy is closed");
        require(policy.instalmentsPaid < policy.yearsCount, "All premiums paid");
        require(policy.instalmentsPaid + 1 <= mandate.maxInstalmentNumber, "Auto-Pay instalment cap reached");
        require(policy.annualPremium <= mandate.maxAmountPaise, "Premium exceeds Auto-Pay cap");
        require(
            balances[msg.sender] >= policy.annualPremium + mandate.minBalanceReservePaise,
            "Auto-Pay would breach balance reserve"
        );
        balances[msg.sender] -= policy.annualPremium;
        policy.instalmentsPaid++;
        emit PremiumPaid(
            policyId,
            msg.sender,
            policy.instalmentsPaid,
            policy.annualPremium,
            policy.instalmentsPaid * policy.annualPremium
        );
        if (policy.instalmentsPaid == policy.yearsCount || policy.instalmentsPaid == mandate.maxInstalmentNumber)
        {
            mandate.enabled = false;
            mandate.updatedAt = uint64(block.timestamp);
        }
        emit AutoPayExecuted(policyId, policy.instalmentsPaid, policy.annualPremium, balances[msg.sender]);
    }

    function payPremium(bytes32 policyId, uint256 expectedInstalment, bytes32 operationId) external once(operationId)
    {
        Policy storage policy = policies[policyId];
        require(policy.holder == msg.sender, "Only policyholder");
        require(policy.status == 0, "Policy is closed");
        require(policy.instalmentsPaid < policy.yearsCount, "All premiums paid");
        require(expectedInstalment == policy.instalmentsPaid + 1, "Instalment changed");
        require(balances[msg.sender] >= policy.annualPremium, "Insufficient test balance");
        balances[msg.sender] -= policy.annualPremium;
        policy.instalmentsPaid++;
        emit PremiumPaid(
            policyId,
            msg.sender,
            policy.instalmentsPaid,
            policy.annualPremium,
            policy.instalmentsPaid * policy.annualPremium
        );
    }

    function cancellationQuote(bytes32 policyId) public view returns (uint256 paid, uint256 fee, uint256 refund)
    {
        Policy memory policy = getPolicy(policyId);
        require(policy.status == 0, "Policy is closed");
        require(block.timestamp < policy.issuedAt + policy.yearsCount * YEAR, "Matured; use settlement");
        paid = policy.instalmentsPaid * policy.annualPremium;
        fee = paid / 10;
        refund = paid - fee;
    }

    function cancel(
        bytes32 policyId,
        bytes32 documentHash,
        uint256 expectedPaid,
        uint256 expectedFee,
        bytes32 operationId
    ) external once(operationId)
    {
        Policy storage policy = policies[policyId];
        require(policy.holder == msg.sender, "Only policyholder");
        require(policy.termsHash == documentHash, "Terms acknowledgement mismatch");
        (uint256 paid, uint256 fee, uint256 refund) = cancellationQuote(policyId);
        require(paid == expectedPaid && fee == expectedFee, "Quote changed; review again");
        policy.status = 1;
        policy.fee = fee;
        policy.returnedAmount = refund;
        autoPayMandates[policyId].enabled = false;
        autoPayMandates[policyId].updatedAt = uint64(block.timestamp);
        balances[msg.sender] += refund;
        emit PolicyClosed(policyId, msg.sender, 1, fee, refund, 0);
    }

    function claim(bytes32 policyId, bytes32 operationId) external once(operationId)
    {
        Policy storage policy = policies[policyId];
        require(policy.holder == msg.sender, "Only policyholder");
        require(policy.status == 0, "Policy is closed");
        require(block.timestamp >= policy.issuedAt + policy.yearsCount * YEAR, "Not mature yet");
        require(policy.instalmentsPaid == policy.yearsCount, "Outstanding premiums");
        uint256 amount = policy.annualPremium * policy.yearsCount + policy.bonus;
        policy.status = 2;
        policy.returnedAmount = amount;
        autoPayMandates[policyId].enabled = false;
        autoPayMandates[policyId].updatedAt = uint64(block.timestamp);
        balances[msg.sender] += amount;
        emit PolicyClosed(policyId, msg.sender, 2, 0, amount, policy.bonus);
    }

    function activatePolicy(bytes32 policyId, address aiAgentAddress, bytes32 operationId) external once(operationId)
    {
        require(msg.sender == administrator, "Only administrator");
        require(policies[policyId].holder != address(0), "Policy not found");
        require(policies[policyId].status == 0, "Policy is closed");
        assignedAiAgent[policyId] = aiAgentAddress;
        humanAgentAccessRevoked[policyId] = true;
    }

    function redactExitedCustomerPlan(bytes32 policyId, bytes32 summaryHash, bytes32 operationId) external once(operationId)
    {
        require(msg.sender == administrator, "Only administrator");
        require(policies[policyId].holder != address(0), "Policy not found");
        planSummaryHash[policyId] = summaryHash;
    }

    function registerTieUpOrg(address org, bytes32 operationId) external once(operationId)
    {
        require(msg.sender == administrator, "Only administrator");
        require(org != address(0), "Invalid organization");
        tieUpOrgs[org] = true;
    }

    function mirrorEmployment(bytes32 sourceEvent, address agent, bool active) external onlyRelay once(sourceEvent)
    {
        employed[agent] = active;
        emit MirrorApplied(sourceEvent);
    }

    function mirrorAssignment(bytes32 sourceEvent, address customer, address agent) external onlyRelay once(sourceEvent)
    {
        servicingAgent[customer] = agent;
        emit MirrorApplied(sourceEvent);
    }
}
