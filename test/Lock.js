const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("LockContract", function () {
    let lockContract;
    let stakingToken;
    let rewardToken;
    let owner;
    let user1;
    let user2;
    
    const ROUNDING_ERROR = 10;
    const INITIAL_TRANSFER = ethers.parseEther("10000");
    const SUPPLY = ethers.parseEther("1000000");
    const BASE_REWARD_RATE = ethers.parseEther("0.001"); // 0.001 tokens per second per token staked
    
    // Lock periods
    const NO_LOCK = 0;
    const WEEK = 1;
    const MONTH = 2;
    const THREE_MONTHS = 3;
    
    // Durations in seconds
    const WEEK_DURATION = 7 * 24 * 60 * 60;
    const MONTH_DURATION = 30 * 24 * 60 * 60;
    const THREE_MONTHS_DURATION = 90 * 24 * 60 * 60;
    
    // Multipliers (basis points)
    const BASIS_MULTIPLIER = 10000;
    const WEEK_MULTIPLIER = 15000;
    const MONTH_MULTIPLIER = 20000;
    const THREE_MONTHS_MULTIPLIER = 30000;

    beforeEach(async function () {
        [owner, user1, user2] = await ethers.getSigners();
        
        // Deploy mock tokens
        const MockRewardToken = await ethers.getContractFactory("MockRewardToken");
        stakingToken = await MockRewardToken.deploy("Staking Token", "STK", SUPPLY);
        rewardToken = await MockRewardToken.deploy("Reward Token", "RWD", SUPPLY);
        
        // Deploy lock contract
        const LockContract = await ethers.getContractFactory("LockContract");
        lockContract = await LockContract.deploy(stakingToken.target, rewardToken.target);
        
        // Transfer tokens to users
        await stakingToken.transfer(user1.address, INITIAL_TRANSFER);
        await stakingToken.transfer(user2.address, INITIAL_TRANSFER);
        
        // Transfer reward tokens to contract for distribution
        await rewardToken.transfer(lockContract.target, SUPPLY);
        
        // Approve contract to spend user tokens
        await stakingToken.connect(user1).approve(lockContract.target, INITIAL_TRANSFER);
        await stakingToken.connect(user2).approve(lockContract.target, INITIAL_TRANSFER);
    });

    describe("Basic Functionality", function () {
        it("Should deploy with correct parameters", async function () {
            expect(await lockContract.stakingToken()).to.equal(stakingToken.target);
            expect(await lockContract.rewardToken()).to.equal(rewardToken.target);
            expect(await lockContract.baseRewardRate()).to.equal(BASE_REWARD_RATE);
            expect(await lockContract.totalStaked()).to.equal(0);
        });

        it("Should allow deposits without lock", async function () {
            const amount = ethers.parseEther("100");
            
            await expect(lockContract.connect(user1).deposit(amount, NO_LOCK))
                .to.emit(lockContract, "Deposit")
                .withArgs(user1.address, 0, amount, NO_LOCK, 0);
            
            expect(await lockContract.totalStaked()).to.equal(amount);
            expect(await lockContract.getUserDepositCount(user1.address)).to.equal(1);
            
            const deposit = await lockContract.getUserDeposit(user1.address, 0);
            expect(deposit.amount).to.equal(amount);
            expect(deposit.lockPeriod).to.equal(NO_LOCK);
            expect(deposit.lockEndTime).to.equal(0);
            expect(deposit.active).to.be.true;
        });

        it("Should allow deposits with different lock periods", async function () {
            const amount = ethers.parseEther("100");
            const currentTime = await time.latest();
            
            // Week lock
            await lockContract.connect(user1).deposit(amount, WEEK);
            let deposit = await lockContract.getUserDeposit(user1.address, 0);
            expect(deposit.lockPeriod).to.equal(WEEK);
            expect(deposit.lockEndTime).to.be.approximately(currentTime + WEEK_DURATION, ROUNDING_ERROR);
            
            // Month lock
            await lockContract.connect(user1).deposit(amount, MONTH);
            deposit = await lockContract.getUserDeposit(user1.address, 1);
            expect(deposit.lockPeriod).to.equal(MONTH);
            expect(deposit.lockEndTime).to.be.approximately(currentTime + MONTH_DURATION, ROUNDING_ERROR);
            
            // Three months lock
            await lockContract.connect(user1).deposit(amount, THREE_MONTHS);
            deposit = await lockContract.getUserDeposit(user1.address, 2);
            expect(deposit.lockPeriod).to.equal(THREE_MONTHS);
            expect(deposit.lockEndTime).to.be.approximately(currentTime + THREE_MONTHS_DURATION, ROUNDING_ERROR);
        });
    });

    describe("Multiple Deposits with Different Lock Periods", function () {
        it("Should handle multiple deposits with different multipliers correctly", async function () {
            const amount1 = ethers.parseEther("100"); // 3 months lock
            const amount2 = ethers.parseEther("50");  // 1 week lock
            
            // First deposit: 3 months
            await lockContract.connect(user1).deposit(amount1, THREE_MONTHS);
            
            // Wait 1 month
            await time.increase(MONTH_DURATION);
            
            // Second deposit: 1 week (while first is still locked)
            await lockContract.connect(user1).deposit(amount2, WEEK);
            
            // Check that deposits are separate
            expect(await lockContract.getUserDepositCount(user1.address)).to.equal(2);
            
            const deposit1 = await lockContract.getUserDeposit(user1.address, 0);
            const deposit2 = await lockContract.getUserDeposit(user1.address, 1);
            
            expect(deposit1.amount).to.equal(amount1);
            expect(deposit1.lockPeriod).to.equal(THREE_MONTHS);
            
            expect(deposit2.amount).to.equal(amount2);
            expect(deposit2.lockPeriod).to.equal(WEEK);
            
            // Total staked should be sum of both
            expect(await lockContract.totalStaked()).to.equal(amount1 + amount2);
        });

        it("Should calculate rewards separately for each deposit", async function () {
            const amount1 = ethers.parseEther("100");
            const amount2 = ethers.parseEther("50");
            
            // First deposit: 3 months lock (3x multiplier)
            await lockContract.connect(user1).deposit(amount1, THREE_MONTHS);
            
            // Wait some time
            const timeElapsed = 1000; // seconds
            await time.increase(timeElapsed - 1); // hardhat shifts it by 1 second
            
            // Second deposit: 1 week lock (1.5x multiplier)
            await lockContract.connect(user1).deposit(amount2, WEEK);
            
            // Calculate expected rewards for first deposit
            const expectedRewards1 = (amount1 * BASE_REWARD_RATE * BigInt(timeElapsed) * BigInt(THREE_MONTHS_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            
            // Check rewards for first deposit only
            const actualRewards1 = await lockContract.pendingRewardsForDeposit(user1.address, 0);
            
            // Should be approximately equal (within small margin for block time differences)
            expect(actualRewards1).to.be.approximately(expectedRewards1, ethers.parseEther("0.1"));
        });
    });

    describe("Reward Calculation During and After Lock Period", function () {
        it("Should use correct multiplier during lock period", async function () {
            const amount = ethers.parseEther("100");
            const timeElapsed = 1000;
            
            // Test each lock period
            const testCases = [
                { lockPeriod: WEEK, multiplier: WEEK_MULTIPLIER },
                { lockPeriod: MONTH, multiplier: MONTH_MULTIPLIER },
                { lockPeriod: THREE_MONTHS, multiplier: THREE_MONTHS_MULTIPLIER }
            ];
            
            for (let i = 0; i < testCases.length; i++) {
                const testCase = testCases[i];
                
                await lockContract.connect(user1).deposit(amount, testCase.lockPeriod);
                await time.increase(timeElapsed);
                
                const expectedRewards = (amount * BASE_REWARD_RATE * BigInt(timeElapsed) * BigInt(testCase.multiplier)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
                const actualRewards = await lockContract.pendingRewardsForDeposit(user1.address, i);
                
                expect(actualRewards).to.be.approximately(expectedRewards, ethers.parseEther("0.1"));
            }
        });

        it("Should switch to basis multiplier after lock period ends", async function () {
            const amount = ethers.parseEther("100");
            
            // Deposit with 1 week lock
            await lockContract.connect(user1).deposit(amount, WEEK);
            
            // Wait for lock period to end + additional time
            await time.increase(WEEK_DURATION + 1000 - 1);
            
            // Calculate expected rewards
            // Week with multiplier + 1000 seconds with basis multiplier
            const lockedRewards = (amount * BASE_REWARD_RATE * BigInt(WEEK_DURATION) * BigInt(WEEK_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            const unlockedRewards = (amount * BASE_REWARD_RATE * BigInt(1000) * BigInt(BASIS_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            const expectedTotal = lockedRewards + unlockedRewards;
            
            const actualRewards = await lockContract.pendingRewardsForDeposit(user1.address, 0);
            
            expect(actualRewards).to.be.approximately(expectedTotal, ethers.parseEther("0.1"));
        });

        it("Should handle partial lock periods correctly", async function () {
            const amount = ethers.parseEther("100");
            
            // Deposit with 1 week lock
            await lockContract.connect(user1).deposit(amount, WEEK);
            
            // Wait for half the lock period
            await time.increase(WEEK_DURATION / 2 - 1);
            
            // Claim rewards to set checkpoint
            await lockContract.connect(user1).claimRewards();
            
            // Wait for remaining lock period + extra time
            await time.increase(WEEK_DURATION / 2 + 2000 - 1);
            
            // Should have rewards from remaining lock time + unlocked time
            const remainingLockRewards = (amount * BASE_REWARD_RATE * BigInt(WEEK_DURATION / 2) * BigInt(WEEK_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            const unlockedRewards = (amount * BASE_REWARD_RATE * BigInt(2000) * BigInt(BASIS_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            const expectedRewards = remainingLockRewards + unlockedRewards;
            
            const actualRewards = await lockContract.pendingRewardsForDeposit(user1.address, 0);
            
            expect(actualRewards).to.be.approximately(expectedRewards, ethers.parseEther("0.1"));
        });
    });

    describe("Withdrawal Functionality", function () {
        it("Should prevent withdrawal during lock period", async function () {
            const amount = ethers.parseEther("100");
            
            await lockContract.connect(user1).deposit(amount, WEEK);
            
            // Try to withdraw immediately - should fail
            await expect(lockContract.connect(user1).withdraw(0, amount))
                .to.be.revertedWith("Tokens are still locked");
        });

        it("Should allow withdrawal after lock period ends", async function () {
            const amount = ethers.parseEther("100");
            
            await lockContract.connect(user1).deposit(amount, WEEK);
            
            // Wait for lock period to end
            await time.increase(WEEK_DURATION + 1);
            
            // Should be able to withdraw
            await expect(lockContract.connect(user1).withdraw(0, amount))
                .to.emit(lockContract, "Withdraw")
                .withArgs(user1.address, 0, amount);
            
            // Check balances
            expect(await lockContract.totalStaked()).to.equal(0);
            const deposit = await lockContract.getUserDeposit(user1.address, 0);
            expect(deposit.active).to.be.false;
        });

        it("Should allow partial withdrawal after lock ends", async function () {
            const totalAmount = ethers.parseEther("100");
            const withdrawAmount = ethers.parseEther("30");
            const remainingAmount = totalAmount - withdrawAmount;
            
            await lockContract.connect(user1).deposit(totalAmount, WEEK);
            await time.increase(WEEK_DURATION + 1);
            
            await lockContract.connect(user1).withdraw(0, withdrawAmount);
            
            const deposit = await lockContract.getUserDeposit(user1.address, 0);
            expect(deposit.amount).to.equal(remainingAmount);
            expect(deposit.active).to.be.true;
            expect(await lockContract.totalStaked()).to.equal(remainingAmount);
        });

        it("Should handle withdrawAll correctly", async function () {
            const amount1 = ethers.parseEther("100");
            const amount2 = ethers.parseEther("50");
            const amount3 = ethers.parseEther("75");
            
            // Multiple deposits with different lock periods
            await lockContract.connect(user1).deposit(amount1, WEEK);
            await lockContract.connect(user1).deposit(amount2, NO_LOCK); // No lock
            await lockContract.connect(user1).deposit(amount3, MONTH);
            
            // Wait for week lock to expire (month still locked)
            await time.increase(WEEK_DURATION + 1);
            
            // withdrawAll should only withdraw unlocked deposits
            await lockContract.connect(user1).withdrawAll();
            
            // Should have withdrawn amount1 + amount2, amount3 still locked
            expect(await lockContract.totalStaked()).to.equal(amount3);
            
            // Check deposit states
            let deposit1 = await lockContract.getUserDeposit(user1.address, 0);
            let deposit2 = await lockContract.getUserDeposit(user1.address, 1);
            let deposit3 = await lockContract.getUserDeposit(user1.address, 2);
            
            expect(deposit1.active).to.be.false;
            expect(deposit2.active).to.be.false;
            expect(deposit3.active).to.be.true;
        });
    });

    describe("Reward Claiming", function () {
        it("Should accumulate and claim rewards correctly", async function () {
            const amount = ethers.parseEther("100");
            const timeElapsed = 1000;
            
            await lockContract.connect(user1).deposit(amount, WEEK);
            await time.increase(timeElapsed - 1);
            
            const expectedRewards = (amount * BASE_REWARD_RATE * BigInt(timeElapsed) * BigInt(WEEK_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            
            const initialBalance = await rewardToken.balanceOf(user1.address);
            
            await expect(lockContract.connect(user1).claimRewards())
                .to.emit(lockContract, "RewardsClaimed");
            
            const finalBalance = await rewardToken.balanceOf(user1.address);
            const actualRewards = finalBalance - initialBalance;
            
            expect(actualRewards).to.be.approximately(expectedRewards, ethers.parseEther("0.1"));
            
            // Pending rewards should be reset
            expect(await lockContract.pendingRewards(user1.address)).to.equal(0);
        });

        it("Should claim rewards from multiple deposits", async function () {
            const amount1 = ethers.parseEther("100");
            const amount2 = ethers.parseEther("50");
            const timeElapsed = 1000;
            
            await lockContract.connect(user1).deposit(amount1, THREE_MONTHS);
            await lockContract.connect(user1).deposit(amount2, WEEK);
            await time.increase(timeElapsed - 2); // 2 seconds shift for 2 deposits
            
            const expectedRewards1 = (amount1 * BASE_REWARD_RATE * BigInt(timeElapsed) * BigInt(THREE_MONTHS_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            const expectedRewards2 = (amount2 * BASE_REWARD_RATE * BigInt(timeElapsed) * BigInt(WEEK_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            const expectedTotal = expectedRewards1 + expectedRewards2;
            
            const initialBalance = await rewardToken.balanceOf(user1.address);
            await lockContract.connect(user1).claimRewards();
            const finalBalance = await rewardToken.balanceOf(user1.address);
            const actualRewards = finalBalance - initialBalance;
            
            expect(actualRewards).to.be.approximately(expectedTotal, ethers.parseEther("0.1"));
        });
    });

    describe("Edge Cases and Error Conditions", function () {
        it("Should reject zero amount deposits", async function () {
            await expect(lockContract.connect(user1).deposit(0, NO_LOCK))
                .to.be.revertedWith("Amount must be greater than 0");
        });

        it("Should handle invalid deposit indices", async function () {
            await expect(lockContract.getUserDeposit(user1.address, 0))
                .to.be.revertedWith("Invalid deposit index");
            
            await expect(lockContract.connect(user1).withdraw(0, ethers.parseEther("100")))
                .to.be.revertedWith("Invalid deposit index");
        });

        it("Should prevent withdrawal of more than deposited", async function () {
            const amount = ethers.parseEther("100");
            const excessAmount = ethers.parseEther("150");
            
            await lockContract.connect(user1).deposit(amount, NO_LOCK);
            
            await expect(lockContract.connect(user1).withdraw(0, excessAmount))
                .to.be.revertedWith("Insufficient balance in deposit");
        });

        it("Should handle inactive deposits", async function () {
            const amount = ethers.parseEther("100");
            
            await lockContract.connect(user1).deposit(amount, NO_LOCK);
            await lockContract.connect(user1).withdraw(0, amount); // Makes deposit inactive
            
            // Try to withdraw from inactive deposit
            await expect(lockContract.connect(user1).withdraw(0, ethers.parseEther("1")))
                .to.be.revertedWith("Deposit is not active");
        });
    });

    describe("Complex Scenarios", function () {
        it("Should handle the original example scenario correctly", async function () {
            // Original scenario: 100 tokens for 3 months, then after 1 month, 50 tokens for 1 week
            const amount1 = ethers.parseEther("100");
            const amount2 = ethers.parseEther("50");
            
            // Deposit 100 tokens for 3 months
            await lockContract.connect(user1).deposit(amount1, THREE_MONTHS);
            
            // Wait 1 month
            await time.increase(MONTH_DURATION);
            
            // Deposit 50 tokens for 1 week
            await lockContract.connect(user1).deposit(amount2, WEEK);
            
            // Wait 1 week (so second deposit unlocks, first still locked)
            await time.increase(WEEK_DURATION);
            
            // At this point:
            // - First deposit: locked for 1 month + unlocked for 1 week (still has ~2 months lock left)
            // - Second deposit: locked for 1 week + unlocked for 0 time
            
            const rewards1 = await lockContract.pendingRewardsForDeposit(user1.address, 0);
            const rewards2 = await lockContract.pendingRewardsForDeposit(user1.address, 1);
            
            // First deposit should have more rewards due to higher multiplier and longer time
            expect(rewards1).to.be.greaterThan(rewards2);
            
            // Should be able to withdraw second deposit but not first
            await lockContract.connect(user1).withdraw(1, amount2);
            
            await expect(lockContract.connect(user1).withdraw(0, amount1))
                .to.be.revertedWith("Tokens are still locked");
        });

        it("Should handle multiple users independently", async function () {
            const amount = ethers.parseEther("100");
            
            // Both users deposit same amount with different lock periods
            await lockContract.connect(user1).deposit(amount, WEEK);
            await lockContract.connect(user2).deposit(amount, MONTH);
            
            await time.increase(WEEK_DURATION + 1);
            
            // User1 should be able to withdraw, user2 should not
            await lockContract.connect(user1).withdraw(0, amount);
            
            await expect(lockContract.connect(user2).withdraw(0, amount))
                .to.be.revertedWith("Tokens are still locked");
            
            expect(await lockContract.totalStaked()).to.equal(amount); // Only user2's deposit remains
        });

        it("Should handle rewards accurately over time with mixed periods", async function () {
            const amount = ethers.parseEther("100");
            
            // Deposit with 1 week lock
            await lockContract.connect(user1).deposit(amount, WEEK);
            
            // Wait 3 days (still locked)
            await time.increase(3 * 24 * 60 * 60);
            let rewards = await lockContract.pendingRewardsForDeposit(user1.address, 0);
            
            // Should use week multiplier
            let expected = (amount * BASE_REWARD_RATE * BigInt(3 * 24 * 60 * 60) * BigInt(WEEK_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            expect(rewards).to.be.approximately(expected, ethers.parseEther("0.01"));
            
            // Wait 5 more days (total 8 days, so 1 day past lock)
            await time.increase(5 * 24 * 60 * 60);
            rewards = await lockContract.pendingRewardsForDeposit(user1.address, 0);
            
            // Should have 7 days with multiplier + 1 day with basis multiplier
            const lockedRewards = (amount * BASE_REWARD_RATE * BigInt(WEEK_DURATION) * BigInt(WEEK_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            const unlockedRewards = (amount * BASE_REWARD_RATE * BigInt(24 * 60 * 60) * BigInt(BASIS_MULTIPLIER)) / (BigInt(BASIS_MULTIPLIER) * ethers.parseEther("1"));
            expected = lockedRewards + unlockedRewards;
            
            expect(rewards).to.be.approximately(expected, ethers.parseEther("0.01"));
        });
    });

    describe("Owner Functions", function () {
        it("Should allow owner to update reward rate", async function () {
            const newRate = ethers.parseEther("0.002");
            
            await expect(lockContract.updateRewardRate(newRate))
                .to.emit(lockContract, "RewardRateUpdated")
                .withArgs(newRate);
            
            expect(await lockContract.baseRewardRate()).to.equal(newRate);
        });

        it("Should prevent non-owner from updating reward rate", async function () {
            const newRate = ethers.parseEther("0.002");
            
            await expect(lockContract.connect(user1).updateRewardRate(newRate))
                .to.be.revertedWithCustomError(lockContract, "OwnableUnauthorizedAccount");
        });
    });
});