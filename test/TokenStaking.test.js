const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

describe("TokenStaking", function () {
  const ONE_DAY = 24 * 60 * 60;
  const ONE_WEEK = 7 * ONE_DAY;
  const INITIAL_SUPPLY = ethers.parseUnits("1000000", 18);
  const REWARD_POOL = ethers.parseUnits("7000", 18); // 1000 DRWD / day

  async function deployFixture() {
    const [owner, alice, bob] = await ethers.getSigners();
    const MockERC20 = await ethers.getContractFactory("MockERC20");

    const stakingToken = await MockERC20.deploy("Demo Staking Token", "DSTK", INITIAL_SUPPLY);
    const rewardToken = await MockERC20.deploy("Demo Reward Token", "DRWD", INITIAL_SUPPLY);

    const TokenStaking = await ethers.getContractFactory("TokenStaking");
    const staking = await TokenStaking.deploy(
      await stakingToken.getAddress(),
      await rewardToken.getAddress()
    );

    // Distribute staking tokens to test users
    await stakingToken.transfer(alice.address, ethers.parseUnits("1000", 18));
    await stakingToken.transfer(bob.address, ethers.parseUnits("1000", 18));

    // Configure rewards duration and fund pool
    await staking.setRewardsDuration(ONE_WEEK);
    await rewardToken.transfer(await staking.getAddress(), REWARD_POOL);
    await staking.notifyRewardAmount(REWARD_POOL);

    return { owner, alice, bob, stakingToken, rewardToken, staking };
  }

  it("accrues rewards for a single staker over time", async function () {
    const { alice, stakingToken, rewardToken, staking } = await deployFixture();
    const stakeAmount = ethers.parseUnits("100", 18);

    await stakingToken.connect(alice).approve(await staking.getAddress(), stakeAmount);
    await staking.connect(alice).stake(stakeAmount);

    await time.increase(ONE_DAY);

    const earned = await staking.earned(alice.address);
    const expected = ethers.parseUnits("1000", 18);
    expect(earned).to.be.closeTo(expected, ethers.parseUnits("2", 18));

    const balBefore = await rewardToken.balanceOf(alice.address);
    await staking.connect(alice).claimReward();
    const balAfter = await rewardToken.balanceOf(alice.address);
    expect(balAfter - balBefore).to.be.closeTo(expected, ethers.parseUnits("2", 18));
  });

  it("splits rewards proportionally between two stakers", async function () {
    const { alice, bob, stakingToken, staking } = await deployFixture();
    const aliceStake = ethers.parseUnits("300", 18);
    const bobStake = ethers.parseUnits("100", 18);

    await stakingToken.connect(alice).approve(await staking.getAddress(), aliceStake);
    await stakingToken.connect(bob).approve(await staking.getAddress(), bobStake);

    await staking.connect(alice).stake(aliceStake);
    await staking.connect(bob).stake(bobStake);

    await time.increase(ONE_DAY);

    const aliceEarned = await staking.earned(alice.address);
    const bobEarned = await staking.earned(bob.address);

    // 3:1 stake ratio => ~750 vs ~250 over 1 day
    expect(aliceEarned).to.be.closeTo(ethers.parseUnits("750", 18), ethers.parseUnits("5", 18));
    expect(bobEarned).to.be.closeTo(ethers.parseUnits("250", 18), ethers.parseUnits("5", 18));
  });

  it("supports partial withdrawal and full exit", async function () {
    const { alice, stakingToken, rewardToken, staking } = await deployFixture();
    const stakeAmount = ethers.parseUnits("200", 18);
    const partialWithdraw = ethers.parseUnits("50", 18);

    await stakingToken.connect(alice).approve(await staking.getAddress(), stakeAmount);
    await staking.connect(alice).stake(stakeAmount);

    await time.increase(ONE_DAY);
    await staking.connect(alice).withdraw(partialWithdraw);
    expect(await staking.balanceOf(alice.address)).to.equal(stakeAmount - partialWithdraw);

    await staking.connect(alice).exit();
    expect(await staking.balanceOf(alice.address)).to.equal(0);
    expect(await staking.earned(alice.address)).to.equal(0);
    expect(await rewardToken.balanceOf(alice.address)).to.be.gt(0);
  });

  it("reverts on zero amount and insufficient stake", async function () {
    const { alice, staking } = await deployFixture();

    await expect(staking.connect(alice).stake(0)).to.be.revertedWithCustomError(
      staking,
      "ZeroAmount"
    );
    await expect(staking.connect(alice).withdraw(0)).to.be.revertedWithCustomError(
      staking,
      "ZeroAmount"
    );
    await expect(staking.connect(alice).withdraw(1)).to.be.revertedWithCustomError(
      staking,
      "InsufficientStake"
    );
  });

  it("restricts owner functions to the owner", async function () {
    const { alice, staking } = await deployFixture();

    await expect(
      staking.connect(alice).setRewardsDuration(ONE_DAY)
    ).to.be.revertedWithCustomError(staking, "NotOwner");

    await expect(
      staking.connect(alice).notifyRewardAmount(REWARD_POOL)
    ).to.be.revertedWithCustomError(staking, "NotOwner");
  });
});
