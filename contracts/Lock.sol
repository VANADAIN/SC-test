// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

contract LockContract is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;


    /* EVENTS */

    event Deposit(address indexed user, uint256 depositIndex, uint256 amount, LockPeriod lockPeriod, uint256 lockEndTime);
    event Withdraw(address indexed user, uint256 depositIndex, uint256 amount);
    event RewardsClaimed(address indexed user, uint256 totalAmount);
    event RewardRateUpdated(uint256 newRate);



    /* CONSTANTS */

    // Constants for multipliers (basis points, 10000 = 1x)
    uint256 public constant BASIS_MULTIPLIER = 10000;         // 1x
    uint256 public constant WEEK_MULTIPLIER  = 15000;         // 1.5x
    uint256 public constant MONTH_MULTIPLIER = 20000;         // 2x
    uint256 public constant THREE_MONTHS_MULTIPLIER = 30000;  // 3x
    
    // Lock periods in seconds
    uint256 public constant WEEK_DURATION = 7 days;
    uint256 public constant MONTH_DURATION = 30 days;
    uint256 public constant THREE_MONTHS_DURATION = 90 days;

    // EIP 7201 storage pointer
    // keccak256(abi.encode(uint256(keccak256("lockcontract.main")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant LOCK_CONTRACT_STORAGE_LOCATION = 
        0x4db2f73db748bc086aa432fa2ce3cf7bd5386cdcc39a89a381fcfa578018c100;
    



    /* STORAGE */

    enum LockPeriod {
        NO_LOCK,     // 0 - No lock period
        WEEK,        // 1 - 1 week lock
        MONTH,       // 2 - 1 month lock
        THREE_MONTHS // 3 - 3 months lock
    }

    struct DepositInfo {
        uint256 amount;           // Amount of tokens in this deposit
        uint256 lockEndTime;      // When lock period ends for this deposit
        uint256 lastRewardTime;   // Last time rewards were calculated for this deposit
        uint256 pendingRewards;   // Accumulated pending rewards for this deposit
        bool active;              // Whether this deposit is active
        LockPeriod lockPeriod;    // Lock period type for this deposit
    }

    /// @custom:storage-location erc7201:lockcontract.main
    struct LockContractStorage {
        IERC20  stakingToken;
        IERC20  rewardToken;
        uint256 baseRewardRate;
        uint256 totalStaked;
        mapping(address => DepositInfo[]) userDeposits;
        mapping(address => uint256) userDepositCount;
    }





    /* FUNCTIONS */

    constructor(
        address _stakingToken,
        address _rewardToken
    ) Ownable(msg.sender) {
        LockContractStorage storage $ = _getLockContractStorage();
        $.stakingToken = IERC20(_stakingToken);
        $.rewardToken = IERC20(_rewardToken);
        $.baseRewardRate = 1e15; // 0.001 tokens per second per token staked
    }

    /**
     * @dev Get staking token address
     */
    function stakingToken() public view returns (IERC20) {
        LockContractStorage storage $ = _getLockContractStorage();
        return $.stakingToken;
    }

    /**
     * @dev Get reward token address
     */
    function rewardToken() public view returns (IERC20) {
        LockContractStorage storage $ = _getLockContractStorage();
        return $.rewardToken;
    }

    /**
     * @dev Get base reward rate
     */
    function baseRewardRate() public view returns (uint256) {
        LockContractStorage storage $ = _getLockContractStorage();
        return $.baseRewardRate;
    }

    /**
     * @dev Get total staked amount
     */
    function totalStaked() public view returns (uint256) {
        LockContractStorage storage $ = _getLockContractStorage();
        return $.totalStaked;
    }

    /**
     * @dev Get user deposit count
     */
    function getUserDepositCount(address user) public view returns (uint256) {
        LockContractStorage storage $ = _getLockContractStorage();
        return $.userDepositCount[user];
    }

    /**
     * @dev Get specific user deposit info
     */
    function getUserDeposit(address user, uint256 index) public view returns (DepositInfo memory) {
        LockContractStorage storage $ = _getLockContractStorage();
        require(index < $.userDepositCount[user], "Invalid deposit index");
        return $.userDeposits[user][index];
    }

    /**
     * @dev Deposit tokens with optional lock period
     * @param amount Amount of tokens to deposit
     * @param lockPeriod Lock period type (0=no lock, 1=week, 2=month, 3=3months)
     */
    function deposit(uint256 amount, LockPeriod lockPeriod) external nonReentrant returns (uint256 depositIndex) {
        require(amount > 0, "Amount must be greater than 0");
        require(uint8(lockPeriod) <= 3, "Invalid lock period");
        
        LockContractStorage storage $ = _getLockContractStorage();
        
        // Transfer tokens from user
        $.stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        
        // Set lock period and end time
        uint256 lockEndTime = 0;
        if (lockPeriod == LockPeriod.WEEK) {
            lockEndTime = block.timestamp + WEEK_DURATION;
        } else if (lockPeriod == LockPeriod.MONTH) {
            lockEndTime = block.timestamp + MONTH_DURATION;
        } else if (lockPeriod == LockPeriod.THREE_MONTHS) {
            lockEndTime = block.timestamp + THREE_MONTHS_DURATION;
        }
        
        // Create new deposit
        DepositInfo memory newDeposit = DepositInfo({
            amount: amount,
            lockEndTime: lockEndTime,
            lastRewardTime: block.timestamp,
            pendingRewards: 0,
            lockPeriod: lockPeriod,
            active: true
        });
        
        // Add to user deposits
        $.userDeposits[msg.sender].push(newDeposit);
        depositIndex = $.userDepositCount[msg.sender];
        $.userDepositCount[msg.sender]++;
        $.totalStaked += amount;
        
        emit Deposit(msg.sender, depositIndex, amount, lockPeriod, lockEndTime);
    }

    /**
     * @dev Withdraw tokens from specific deposit (only if not locked or lock period has ended)
     * @param depositIndex Index of the deposit to withdraw from
     * @param amount Amount of tokens to withdraw
     */
    function withdraw(uint256 depositIndex, uint256 amount) external nonReentrant {
        LockContractStorage storage $ = _getLockContractStorage();
        require(depositIndex < $.userDepositCount[msg.sender], "Invalid deposit index");
        
        DepositInfo storage depositInfo = $.userDeposits[msg.sender][depositIndex];
        require(depositInfo.active, "Deposit is not active");
        require(depositInfo.amount >= amount, "Insufficient balance in deposit");
        require(
            depositInfo.lockEndTime <= block.timestamp || depositInfo.lockEndTime == 0,
            "Tokens are still locked"
        );
        
        _updateDepositRewards(msg.sender, depositIndex);
        depositInfo.amount -= amount;
        $.totalStaked -= amount;
        
        if (depositInfo.amount == 0) {
            depositInfo.active = false;
        }
        
        $.stakingToken.safeTransfer(msg.sender, amount);
        
        emit Withdraw(msg.sender, depositIndex, amount);
    }

    /**
     * @dev Withdraw all available tokens from all unlocked deposits
     */
    function withdrawAll() external nonReentrant {
        LockContractStorage storage $ = _getLockContractStorage();
        uint256 totalWithdraw = 0;
        
        for (uint256 i = 0; i < $.userDepositCount[msg.sender]; i++) {
            DepositInfo storage depositInfo = $.userDeposits[msg.sender][i];
            
            if (depositInfo.active && 
                depositInfo.amount > 0 && 
                (depositInfo.lockEndTime <= block.timestamp || depositInfo.lockEndTime == 0)) {
                
                _updateDepositRewards(msg.sender, i);
                
                uint256 withdrawAmount = depositInfo.amount;
                depositInfo.amount = 0;
                depositInfo.active = false;
                
                totalWithdraw += withdrawAmount;
                $.totalStaked -= withdrawAmount;
                
                emit Withdraw(msg.sender, i, withdrawAmount);
            }
        }
        
        require(totalWithdraw > 0, "No tokens available for withdrawal");
        $.stakingToken.safeTransfer(msg.sender, totalWithdraw);
    }

    /**
     * @dev Claim accumulated rewards from all deposits
     */
    function claimRewards() external nonReentrant {
        LockContractStorage storage $ = _getLockContractStorage();
        uint256 totalRewards = 0;
        
        for (uint256 i = 0; i < $.userDepositCount[msg.sender]; i++) {
            DepositInfo storage depositInfo = $.userDeposits[msg.sender][i];
            
            if (depositInfo.active && depositInfo.amount > 0) {
                _updateDepositRewards(msg.sender, i);
                totalRewards += depositInfo.pendingRewards;
                depositInfo.pendingRewards = 0;
            }
        }
        
        require(totalRewards > 0, "No rewards to claim");
        $.rewardToken.safeTransfer(msg.sender, totalRewards);
        
        emit RewardsClaimed(msg.sender, totalRewards);
    }

    /**
     * @dev Get total pending rewards for a user across all deposits
     * @param userAddress Address of the user
     * @return Total pending rewards amount
     */
    function pendingRewards(address userAddress) external view returns (uint256) {
        LockContractStorage storage $ = _getLockContractStorage();
        uint256 totalPending = 0;
        
        for (uint256 i = 0; i < $.userDepositCount[userAddress]; i++) {
            DepositInfo memory depositInfo = $.userDeposits[userAddress][i];
            
            if (depositInfo.active && depositInfo.amount > 0) {
                totalPending += _calculateDepositRewards(depositInfo);
            }
        }
        
        return totalPending;
    }

    /**
     * @dev Get pending rewards for a specific deposit
     * @param userAddress Address of the user
     * @param depositIndex Index of the deposit
     * @return Pending rewards amount for the deposit
     */
    function pendingRewardsForDeposit(address userAddress, uint256 depositIndex) external view returns (uint256) {
        LockContractStorage storage $ = _getLockContractStorage();
        require(depositIndex < $.userDepositCount[userAddress], "Invalid deposit index");
        
        DepositInfo memory depositInfo = $.userDeposits[userAddress][depositIndex];
        
        if (!depositInfo.active || depositInfo.amount == 0) {
            return 0;
        }
        
        return _calculateDepositRewards(depositInfo);
    }

    /**
     * @dev Get user's total staked amount across all deposits
     * @param userAddress Address of the user
     * @return Total staked amount
     */
    function getUserTotalStaked(address userAddress) external view returns (uint256) {
        LockContractStorage storage $ = _getLockContractStorage();
        uint256 total = 0;
        
        for (uint256 i = 0; i < $.userDepositCount[userAddress]; i++) {
            DepositInfo memory depositInfo = $.userDeposits[userAddress][i];
            if (depositInfo.active) {
                total += depositInfo.amount;
            }
        }
        
        return total;
    }

    /**
     * @dev Get all user deposits info
     * @param userAddress Address of the user
     * @return Array of deposit info
     */
    function getUserDeposits(address userAddress) external view returns (DepositInfo[] memory) {
        LockContractStorage storage $ = _getLockContractStorage();
        uint256 count = $.userDepositCount[userAddress];
        DepositInfo[] memory deposits = new DepositInfo[](count);
        
        for (uint256 i = 0; i < count; i++) {
            deposits[i] = $.userDeposits[userAddress][i];
        }
        
        return deposits;
    }

    /**
     * @dev Internal function to update rewards for a specific deposit
     * @param userAddress Address of the user
     * @param depositIndex Index of the deposit
     */
    function _updateDepositRewards(address userAddress, uint256 depositIndex) internal {
        LockContractStorage storage $ = _getLockContractStorage();
        DepositInfo storage depositInfo = $.userDeposits[userAddress][depositIndex];
        
        if (!depositInfo.active || depositInfo.amount == 0) {
            return;
        }
        
        uint256 currentTime = block.timestamp;
        uint256 timeDiff = currentTime - depositInfo.lastRewardTime;
        
        if (timeDiff > 0) {
            uint256 lockEndTime = depositInfo.lockEndTime;
            uint256 lastRewardTime = depositInfo.lastRewardTime;
            uint256 rewards = 0;
            
            if (lockEndTime == 0 || lastRewardTime >= lockEndTime) {
                // No lock or already past lock period - use basis multiplier
                rewards = (depositInfo.amount * $.baseRewardRate * timeDiff * BASIS_MULTIPLIER) / (BASIS_MULTIPLIER * 1e18);
            } else if (currentTime <= lockEndTime) {
                // Still in lock period - use lock multiplier
                uint256 multiplier = _getLockMultiplier(depositInfo.lockPeriod);
                rewards = (depositInfo.amount * $.baseRewardRate * timeDiff * multiplier) / (BASIS_MULTIPLIER * 1e18);
            } else {
                // Partially in lock period, partially out
                uint256 lockedTime = lockEndTime - lastRewardTime;
                uint256 unlockedTime = currentTime - lockEndTime;
                
                // Rewards for locked period
                uint256 lockMultiplier = _getLockMultiplier(depositInfo.lockPeriod);
                uint256 lockedRewards = (depositInfo.amount * $.baseRewardRate * lockedTime * lockMultiplier) / (BASIS_MULTIPLIER * 1e18);
                
                // Rewards for unlocked period (basis multiplier)
                uint256 unlockedRewards = (depositInfo.amount * $.baseRewardRate * unlockedTime * BASIS_MULTIPLIER) / (BASIS_MULTIPLIER * 1e18);
                
                rewards = lockedRewards + unlockedRewards;
            }
            
            depositInfo.pendingRewards += rewards;
        }
        
        depositInfo.lastRewardTime = currentTime;
    }

    /**
     * @dev Calculate pending rewards for a deposit (view function)
     * @param depositInfo The deposit info
     * @return Pending rewards amount
     */
    function _calculateDepositRewards(DepositInfo memory depositInfo) internal view returns (uint256) {
        LockContractStorage storage $ = _getLockContractStorage();
        
        uint256 currentTime = block.timestamp;
        uint256 timeDiff = currentTime - depositInfo.lastRewardTime;
        uint256 newRewards = 0;
        
        if (timeDiff > 0 && depositInfo.amount > 0) {
            uint256 lockEndTime = depositInfo.lockEndTime;
            uint256 lastRewardTime = depositInfo.lastRewardTime;
            
            if (lockEndTime == 0 || lastRewardTime >= lockEndTime) {
                newRewards = (depositInfo.amount * $.baseRewardRate * timeDiff * BASIS_MULTIPLIER) / (BASIS_MULTIPLIER * 1e18);
            } else if (currentTime <= lockEndTime) {
                uint256 multiplier = _getLockMultiplier(depositInfo.lockPeriod);
                newRewards = (depositInfo.amount * $.baseRewardRate * timeDiff * multiplier) / (BASIS_MULTIPLIER * 1e18);
            } else {
                uint256 lockedTime = lockEndTime - lastRewardTime;
                uint256 unlockedTime = currentTime - lockEndTime;
                
                uint256 lockMultiplier = _getLockMultiplier(depositInfo.lockPeriod);
                uint256 lockedRewards = (depositInfo.amount * $.baseRewardRate * lockedTime * lockMultiplier) / (BASIS_MULTIPLIER * 1e18);
                uint256 unlockedRewards = (depositInfo.amount * $.baseRewardRate * unlockedTime * BASIS_MULTIPLIER) / (BASIS_MULTIPLIER * 1e18);
                newRewards = lockedRewards + unlockedRewards;
            }
        }
        
        return depositInfo.pendingRewards + newRewards;
    }

    /**
     * @dev Get multiplier for lock period
     * @param lockPeriod Lock period type
     * @return Multiplier in basis points
     */
    function _getLockMultiplier(LockPeriod lockPeriod) internal pure returns (uint256) {
        if (lockPeriod == LockPeriod.WEEK) {
            return WEEK_MULTIPLIER;
        } else if (lockPeriod == LockPeriod.MONTH) {
            return MONTH_MULTIPLIER;
        } else if (lockPeriod == LockPeriod.THREE_MONTHS) {
            return THREE_MONTHS_MULTIPLIER;
        }
        
        return BASIS_MULTIPLIER;
    }

    /**
     * @dev Owner function to update base reward rate
     * @param newRate New reward rate per second
     */
    function updateRewardRate(uint256 newRate) external onlyOwner {
        LockContractStorage storage $ = _getLockContractStorage();
        $.baseRewardRate = newRate;
        emit RewardRateUpdated(newRate);
    }


    /**
     * @dev Get storage location for verification
     */
    function _getLockContractStorage() private pure returns (LockContractStorage storage $) {
        assembly {
            $.slot := LOCK_CONTRACT_STORAGE_LOCATION
        }
    }
}