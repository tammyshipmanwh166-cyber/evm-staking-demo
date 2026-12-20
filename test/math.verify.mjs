/**
 * Zero-dependency verification script mirroring the exact Solidity 1e18 fixed-point
 * math of `contracts/TokenStaking.sol` using native BigInt arithmetic.
 *
 * Run with: node test/math.verify.mjs
 */
import assert from "node:assert/strict";

const PRECISION = 10n ** 18n;
const ONE_DAY = 86_400n;
const ONE_WEEK = 7n * ONE_DAY;
const tokens = (n) => BigInt(n) * PRECISION;

class StakingMathModel {
  constructor() {
    this.timestamp = 0n;
    this.duration = 0n;
    this.finishAt = 0n;
    this.updatedAt = 0n;
    this.rewardRate = 0n;
    this.rewardPerTokenStored = 0n;
    this.totalSupply = 0n;
    this.balanceOf = new Map();
    this.userRewardPerTokenPaid = new Map();
    this.rewards = new Map();
  }

  _bal(addr) {
    return this.balanceOf.get(addr) ?? 0n;
  }

  _paid(addr) {
    return this.userRewardPerTokenPaid.get(addr) ?? 0n;
  }

  _rew(addr) {
    return this.rewards.get(addr) ?? 0n;
  }

  lastTimeRewardApplicable() {
    return this.timestamp < this.finishAt ? this.timestamp : this.finishAt;
  }

  rewardPerToken() {
    if (this.totalSupply === 0n) {
      return this.rewardPerTokenStored;
    }
    return (
      this.rewardPerTokenStored +
      (this.rewardRate * (this.lastTimeRewardApplicable() - this.updatedAt) * PRECISION) /
        this.totalSupply
    );
  }

  earned(account) {
    return (
      (this._bal(account) * (this.rewardPerToken() - this._paid(account))) / PRECISION +
      this._rew(account)
    );
  }

  _updateReward(account) {
    this.rewardPerTokenStored = this.rewardPerToken();
    this.updatedAt = this.lastTimeRewardApplicable();
    if (account !== null) {
      this.rewards.set(account, this.earned(account));
      this.userRewardPerTokenPaid.set(account, this.rewardPerTokenStored);
    }
  }

  advanceTime(seconds) {
    assert(seconds >= 0n, "cannot move backwards");
    this.timestamp += seconds;
  }

  setRewardsDuration(duration) {
    assert(this.timestamp > this.finishAt || this.finishAt === 0n, "period active");
    assert(duration > 0n, "zero duration");
    this.duration = duration;
  }

  notifyRewardAmount(amount) {
    this._updateReward(null);
    assert(this.duration > 0n && amount > 0n, "invalid args");
    if (this.timestamp >= this.finishAt) {
      this.rewardRate = amount / this.duration;
    } else {
      const remaining = (this.finishAt - this.timestamp) * this.rewardRate;
      this.rewardRate = (amount + remaining) / this.duration;
    }
    assert(this.rewardRate > 0n, "zero rewardRate");
    this.finishAt = this.timestamp + this.duration;
    this.updatedAt = this.timestamp;
  }

  stake(account, amount) {
    this._updateReward(account);
    assert(amount > 0n, "zero amount");
    this.balanceOf.set(account, this._bal(account) + amount);
    this.totalSupply += amount;
  }

  withdraw(account, amount) {
    this._updateReward(account);
    assert(amount > 0n, "zero amount");
    const bal = this._bal(account);
    assert(bal >= amount, "insufficient stake");
    this.balanceOf.set(account, bal - amount);
    this.totalSupply -= amount;
  }

  claimReward(account) {
    this._updateReward(account);
    const reward = this._rew(account);
    this.rewards.set(account, 0n);
    return reward;
  }

  exit(account) {
    const bal = this._bal(account);
    if (bal > 0n) {
      this.withdraw(account, bal);
    }
    return this.claimReward(account);
  }
}

function assertClose(actual, expected, tolerance, label) {
  const diff = actual >= expected ? actual - expected : expected - actual;
  assert(
    diff <= tolerance,
    `${label}: expected ${expected.toString()} ± ${tolerance.toString()}, got ${actual.toString()} (diff ${diff.toString()})`
  );
}

let passed = 0;
function runTest(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

// 1. Zero totalSupply guard
runTest("zero totalSupply returns stored rewardPerToken without division by zero", () => {
  const s = new StakingMathModel();
  s.timestamp = 1_000n;
  s.setRewardsDuration(ONE_WEEK);
  s.notifyRewardAmount(tokens(7000));
  s.advanceTime(ONE_DAY);
  assert.equal(s.totalSupply, 0n);
  assert.equal(s.rewardPerToken(), 0n);
  assert.equal(s.earned("alice"), 0n);
});

// 2. Single staker full period
runTest("single staker earns ~full reward pool over the configured duration", () => {
  const s = new StakingMathModel();
  s.timestamp = 1_000n;
  s.setRewardsDuration(ONE_WEEK);
  s.notifyRewardAmount(tokens(7000));

  s.stake("alice", tokens(500));
  s.advanceTime(ONE_WEEK);

  const earned = s.earned("alice");
  const maxPool = s.rewardRate * ONE_WEEK;
  assertClose(earned, maxPool, tokens(1) / 1000n, "single staker full week");

  // Extra time past finishAt does not inflate rewards
  s.advanceTime(ONE_DAY * 30n);
  assert.equal(s.earned("alice"), earned);
});

// 3. Two stakers staggered entry pro-rata split
runTest("two stakers with staggered entry receive exact pro-rata shares", () => {
  const s = new StakingMathModel();
  s.timestamp = 1_000n;
  s.setRewardsDuration(ONE_WEEK);
  // Exact divisible rewardRate: 1 token/sec over 1000 seconds = 1000 tokens
  s.duration = 1_000n;
  s.notifyRewardAmount(tokens(1000));

  // Alice alone for 500s => 500 tokens
  s.stake("alice", tokens(100));
  s.advanceTime(500n);

  // Bob joins with 100 tokens for remaining 500s => 250 each
  s.stake("bob", tokens(100));
  s.advanceTime(500n);

  assert.equal(s.earned("alice"), tokens(750));
  assert.equal(s.earned("bob"), tokens(250));
});

// 4. Mid-period withdrawal
runTest("mid-period withdrawal adjusts future reward share immediately", () => {
  const s = new StakingMathModel();
  s.timestamp = 1_000n;
  s.setRewardsDuration(1_000n);
  s.notifyRewardAmount(tokens(1000)); // 1 token/sec

  s.stake("alice", tokens(300));
  s.stake("bob", tokens(100));
  // First 400s: Alice 75% (300), Bob 25% (100)
  s.advanceTime(400n);

  // Alice withdraws 200 => now 100 vs 100 (50/50)
  s.withdraw("alice", tokens(200));
  s.advanceTime(600n);

  // Next 600s: Alice 50% (300), Bob 50% (300)
  assert.equal(s.earned("alice"), tokens(600));
  assert.equal(s.earned("bob"), tokens(400));
});

// 5. exit() zeroes stake and rewards
runTest("exit() withdraws full balance, pays rewards, and zeroes earned()", () => {
  const s = new StakingMathModel();
  s.timestamp = 1_000n;
  s.setRewardsDuration(1_000n);
  s.notifyRewardAmount(tokens(1000));

  s.stake("alice", tokens(250));
  s.advanceTime(250n);

  const paid = s.exit("alice");
  assert.equal(paid, tokens(250));
  assert.equal(s._bal("alice"), 0n);
  assert.equal(s.totalSupply, 0n);
  assert.equal(s.earned("alice"), 0n);

  // Advancing further does not accrue phantom rewards
  s.advanceTime(500n);
  assert.equal(s.earned("alice"), 0n);
});

console.log(`\nAll ${passed} staking math verification checks passed.`);
