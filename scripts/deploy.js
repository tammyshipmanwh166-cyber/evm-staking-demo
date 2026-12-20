const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log(`Deploying contracts with account: ${deployer.address}`);
  console.log(`Network: ${hre.network.name}`);

  const initialSupply = hre.ethers.parseUnits("1000000", 18);
  const rewardDuration = BigInt(process.env.REWARD_DURATION_SECONDS || 7 * 24 * 60 * 60); // 7 days
  const initialRewardAmount = hre.ethers.parseUnits(
    process.env.INITIAL_REWARD_AMOUNT || "10000",
    18
  );

  // Deploy separate staking & reward ERC-20 tokens for clean accounting
  const MockERC20 = await hre.ethers.getContractFactory("MockERC20");

  const stakingToken = await MockERC20.deploy("Demo Staking Token", "DSTK", initialSupply);
  await stakingToken.waitForDeployment();
  const stakingTokenAddress = await stakingToken.getAddress();
  console.log(`StakingToken (DSTK) deployed to: ${stakingTokenAddress}`);

  const rewardToken = await MockERC20.deploy("Demo Reward Token", "DRWD", initialSupply);
  await rewardToken.waitForDeployment();
  const rewardTokenAddress = await rewardToken.getAddress();
  console.log(`RewardToken (DRWD) deployed to:  ${rewardTokenAddress}`);

  // Deploy TokenStaking contract
  const TokenStaking = await hre.ethers.getContractFactory("TokenStaking");
  const staking = await TokenStaking.deploy(stakingTokenAddress, rewardTokenAddress);
  await staking.waitForDeployment();
  const stakingAddress = await staking.getAddress();
  console.log(`TokenStaking deployed to:        ${stakingAddress}`);

  // Configure reward period & fund initial rewards
  const setDurationTx = await staking.setRewardsDuration(rewardDuration);
  await setDurationTx.wait();
  console.log(`Rewards duration set to:         ${rewardDuration.toString()} seconds`);

  const fundTx = await rewardToken.transfer(stakingAddress, initialRewardAmount);
  await fundTx.wait();

  const notifyTx = await staking.notifyRewardAmount(initialRewardAmount);
  await notifyTx.wait();
  console.log(`Funded initial rewards:          ${hre.ethers.formatUnits(initialRewardAmount, 18)} DRWD`);

  console.log("\n--- Frontend Config ---");
  console.log(
    JSON.stringify(
      {
        network: hre.network.name,
        chainId: hre.network.config.chainId,
        stakingContract: stakingAddress,
        stakingToken: stakingTokenAddress,
        rewardToken: rewardTokenAddress,
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
