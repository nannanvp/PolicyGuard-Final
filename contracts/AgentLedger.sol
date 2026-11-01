pragma solidity ^0.8.24;

contract AgentLedger
{
    enum AgentKind
    {
        HUMAN_ONBOARDING,
        AI_AGENT
    }

    enum ManagerResignationStage
    {
        NONE,
        INTENT_DECLARED,
        QUEUE_CLEARED,
        COOLING_OFF_LOCKED,
        CUSTODY_HANDOVER_SIGNED,
        NON_COMPETE_ATTESTED,
        FINALIZED_REVOKED
    }

    struct Agent
    {
        uint256 id;
        uint8 status;
        uint256 changedAt;
    }

    struct PolicySummary
    {
        address holder;
        address onboardingAgent;
        uint8 plan;
        uint256 annualPremium;
        uint256 yearsCount;
        uint256 bonus;
        uint256 issuedAt;
        uint256 paid;
        uint8 status;
        uint256 fee;
        uint256 returnedAmount;
    }

    struct ManagerRecord
    {
        uint256 managerId;
        bool active;
        ManagerResignationStage resignationStage;
        uint256 noticeLockUntil;
        address successorManagerId;
        bytes32 attestationHash;
    }

    address public immutable administrator;
    address public immutable relay;

    mapping(address => Agent) public agents;
    address[] private agentList;
    address[] private customerList;
    mapping(address => bool) private knownCustomer;
    mapping(address => address) public assignments;
    mapping(address => uint256) public customerCounts;
    mapping(bytes32 => PolicySummary) public policies;
    mapping(bytes32 => bool) public applied;
    mapping(address => ManagerRecord) public managers;

    event OperationApplied(bytes32 indexed operationId);
    event EmploymentChanged(address indexed agent, uint8 status, uint256 changedAt);
    event AssignmentChanged(address indexed customer, address indexed previousAgent, address indexed currentAgent);
    event PolicyMirrored(bytes32 indexed policyId, bytes32 indexed sourceEvent);
    event ManagerResignationAdvanced(address indexed manager, uint8 newStage);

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

    function decideAgent(address agent, uint256 agentId, bool approved, bytes32 operationId) external once(operationId)
    {
        require(msg.sender == administrator, "Only administrator");
        require(agent != address(0) && agentId > 0, "Invalid agent");
        require(agents[agent].status == 0, "Application already decided");
        agents[agent] = Agent(agentId, approved ? 1 : 3, block.timestamp);
        if (approved)
        {
            agentList.push(agent);
        }
        emit EmploymentChanged(agent, approved ? 1 : 3, block.timestamp);
        if (approved)
        {
            for (uint256 i = 0; i < customerList.length; i++)
            {
                if (assignments[customerList[i]] == address(0))
                {
                    assign(customerList[i], selectAgent());
                }
            }
        }
    }

    function selectAgent() public view returns (address best)
    {
        for (uint256 i = 0; i < agentList.length; i++)
        {
            address candidate = agentList[i];
            if (agents[candidate].status != 1)
            {
                continue;
            }
            if (best == address(0) || customerCounts[candidate] < customerCounts[best] ||
                (customerCounts[candidate] == customerCounts[best] && agents[candidate].id < agents[best].id))
            {
                best = candidate;
            }
        }
    }

    function suggestAgent(address customer) external view returns (address)
    {
        address current = assignments[customer];
        return agents[current].status == 1 ? current : selectAgent();
    }

    function assign(address customer, address agent) private
    {
        address previous = assignments[customer];
        if (previous == agent)
        {
            return;
        }
        if (previous != address(0))
        {
            customerCounts[previous]--;
        }
        if (agent != address(0))
        {
            customerCounts[agent]++;
        }
        assignments[customer] = agent;
        emit AssignmentChanged(customer, previous, agent);
    }

    function resign(bytes32 operationId) external once(operationId)
    {
        require(agents[msg.sender].status == 1, "Not an employed agent");
        agents[msg.sender].status = 2;
        agents[msg.sender].changedAt = block.timestamp;
        emit EmploymentChanged(msg.sender, 2, block.timestamp);
        for (uint256 i = 0; i < customerList.length; i++)
        {
            if (assignments[customerList[i]] == msg.sender)
            {
                assign(customerList[i], selectAgent());
            }
        }
    }

    function mirrorPurchase(
        bytes32 sourceEvent,
        bytes32 policyId,
        address holder,
        address onboardingAgent,
        uint8 plan,
        uint256 premium,
        uint256 yearsCount,
        uint256 bonus,
        uint256 issuedAt
    ) external onlyRelay once(sourceEvent)
    {
        require(policies[policyId].holder == address(0), "Policy already mirrored");
        policies[policyId] = PolicySummary(holder, onboardingAgent, plan, premium, yearsCount, bonus, issuedAt, 0, 0, 0, 0);
        if (!knownCustomer[holder])
        {
            knownCustomer[holder] = true;
            customerList.push(holder);
        }
        if (agents[assignments[holder]].status != 1)
        {
            assign(holder, selectAgent());
        }
        emit PolicyMirrored(policyId, sourceEvent);
    }

    function mirrorPayment(bytes32 sourceEvent, bytes32 policyId, uint256 totalPaid) external onlyRelay once(sourceEvent)
    {
        require(policies[policyId].holder != address(0), "Policy not mirrored yet");
        require(policies[policyId].status == 0 && totalPaid > policies[policyId].paid, "Invalid payment order");
        policies[policyId].paid = totalPaid;
        emit PolicyMirrored(policyId, sourceEvent);
    }

    function mirrorClose(bytes32 sourceEvent, bytes32 policyId, uint8 status, uint256 fee, uint256 returnedAmount) external onlyRelay once(sourceEvent)
    {
        require(policies[policyId].holder != address(0) && policies[policyId].status == 0, "Policy unavailable");
        require(status == 1 || status == 2, "Invalid closure");
        policies[policyId].status = status;
        policies[policyId].fee = fee;
        policies[policyId].returnedAmount = returnedAmount;
        emit PolicyMirrored(policyId, sourceEvent);
    }

    function registerManager(address manager, uint256 managerId, bytes32 operationId) external once(operationId)
    {
        require(msg.sender == administrator, "Only administrator");
        require(manager != address(0) && managerId > 0, "Invalid manager");
        require(managers[manager].managerId == 0, "Manager already registered");
        managers[manager] = ManagerRecord({
            managerId: managerId,
            active: true,
            resignationStage: ManagerResignationStage.NONE,
            noticeLockUntil: 0,
            successorManagerId: address(0),
            attestationHash: bytes32(0)
        });
    }

    function advanceManagerResignation(
        address manager,
        uint8 targetStage,
        address successor,
        bytes32 attestation,
        bytes32 operationId
    ) external once(operationId)
    {
        ManagerRecord storage record = managers[manager];
        require(targetStage <= uint8(ManagerResignationStage.FINALIZED_REVOKED), "Invalid target stage");
        require(uint8(record.resignationStage) + 1 == targetStage, "Invalid stage transition");
        if (targetStage < uint8(ManagerResignationStage.FINALIZED_REVOKED))
        {
            require(record.active, "Manager not active");
        }
        if (targetStage == uint8(ManagerResignationStage.COOLING_OFF_LOCKED))
        {
            record.noticeLockUntil = block.timestamp + 90 days;
        }
        else if (targetStage == uint8(ManagerResignationStage.CUSTODY_HANDOVER_SIGNED))
        {
            require(successor != address(0), "Invalid successor");
            record.successorManagerId = successor;
        }
        else if (targetStage == uint8(ManagerResignationStage.NON_COMPETE_ATTESTED))
        {
            require(attestation != bytes32(0), "Invalid attestation");
            record.attestationHash = attestation;
        }
        else if (targetStage == uint8(ManagerResignationStage.FINALIZED_REVOKED))
        {
            record.active = false;
        }
        record.resignationStage = ManagerResignationStage(targetStage);
        emit ManagerResignationAdvanced(manager, targetStage);
    }
}
