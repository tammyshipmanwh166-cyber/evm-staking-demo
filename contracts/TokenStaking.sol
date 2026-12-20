// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function totalSupply() external view returns (uint256);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/**
 * @title TokenStaking
 * @notice O(1) time-based ERC-20 token staking contract modeled after the battle-tested
 *         Synthetix StakingRewards pattern. Supports configurable reward durations,
 *         pro-rata reward streaming, safe ERC-20 transfers, custom errors, and reentrancy protection.
 * @dev Zero external imports so it compiles cleanly anywhere (Hardhat, Foundry, Remix).
 */
contract TokenStaking {
    /* -------------------------------------------------------------------------- */
    /*                                 Constants                                  */
    /* -------------------------------------------------------------------------- */

    uint256 private constant PRECISION = 1e18;

    /* -------------------------------------------------------------------------- */
    /*                                Immutables                                  */
    /* -------------------------------------------------------------------------- */

    IERC20 public immutable stakingToken;
    IERC20 public immutable rewardToken;

    /* -------------------------------------------------------------------------- */
    /*                                   State                                    */
    /* -------------------------------------------------------------------------- */

    address public owner;

    /// @notice Length of a single rewards distribution period in seconds.
    uint256 public duration;

    /// @notice Timestamp when the current rewards period ends.
    uint256 public finishAt;

    /// @notice Last timestamp when `rewardPerTokenStored` was updated.
    uint256 public updatedAt;

    /// @notice Tokens distributed per second across all stakers.
    uint256 public rewardRate;

    /// @notice Accumulated reward per staked token, scaled by 1e18.
    uint256 public rewardPerTokenStored;

    /// @notice Snapshot of `rewardPerTokenStored` last recorded for each user.
    mapping(address => uint256) public userRewardPerTokenPaid;

    /// @notice Unclaimed rewards accrued and locked for each user.
    mapping(address => uint256) public rewards;

    /// @notice Total amount of `stakingToken` currently staked.
    uint256 public totalSupply;

    /// @notice Amount of `stakingToken` staked by each user.
    mapping(address => uint256) public balanceOf;

    /// @notice Reentrancy lock (1 = unlocked, 2 = locked).
    uint256 private _locked = 1;

    /* -------------------------------------------------------------------------- */
    /*                                   Events                                   */
    /* -------------------------------------------------------------------------- */

    event Staked(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event RewardPaid(address indexed user, uint256 reward);
    event RewardAdded(uint256 reward, uint256 rewardRate, uint256 finishAt);
    event RewardsDurationUpdated(uint256 newDuration);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    /* -------------------------------------------------------------------------- */
    /*                                   Errors                                   */
    /* -------------------------------------------------------------------------- */

    error NotOwner();
    error ZeroAddress();
    error ZeroAmount();
    error ZeroDuration();
    error InsufficientStake();
    error RewardPeriodActive();
    error ZeroRewardRate();
    error InsufficientRewardBalance();
    error TransferFailed();
    error ReentrancyGuardReentrantCall();

    /* -------------------------------------------------------------------------- */
    /*                                 Modifiers                                  */
    /* -------------------------------------------------------------------------- */

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_locked == 2) revert ReentrancyGuardReentrantCall();
        _locked = 2;
        _;
        _locked = 1;
    }

    modifier updateReward(address account) {
        rewardPerTokenStored = rewardPerToken();
        updatedAt = lastTimeRewardApplicable();
        if (account != address(0)) {
            rewards[account] = earned(account);
            userRewardPerTokenPaid[account] = rewardPerTokenStored;
        }
        _;
    }

    /* -------------------------------------------------------------------------- */
    /*                                Constructor                                 */
    /* -------------------------------------------------------------------------- */

    /**
     * @param _stakingToken ERC-20 token users deposit to stake.
     * @param _rewardToken  ERC-20 token distributed as staking rewards.
     */
    constructor(address _stakingToken, address _rewardToken) {
        if (_stakingToken == address(0) || _rewardToken == address(0)) revert ZeroAddress();
        owner = msg.sender;
        stakingToken = IERC20(_stakingToken);
        rewardToken = IERC20(_rewardToken);
        emit OwnershipTransferred(address(0), msg.sender);
    }

    /* -------------------------------------------------------------------------- */
    /*                               View Functions                               */
    /* -------------------------------------------------------------------------- */

    /**
     * @notice Returns the smaller of current block timestamp and period end timestamp.
     */
    function lastTimeRewardApplicable() public view returns (uint256) {
        return block.timestamp < finishAt ? block.timestamp : finishAt;
    }

    /**
     * @notice Returns the cumulative rewards accrued per single staked token (scaled by 1e18).
     */
    function rewardPerToken() public view returns (uint256) {
        if (totalSupply == 0) {
            return rewardPerTokenStored;
        }
        return
            rewardPerTokenStored +
            (rewardRate * (lastTimeRewardApplicable() - updatedAt) * PRECISION) /
            totalSupply;
    }

    /**
     * @notice Returns total pending claimable rewards for `account`.
     */
    function earned(address account) public view returns (uint256) {
        return
            ((balanceOf[account] * (rewardPerToken() - userRewardPerTokenPaid[account])) /
                PRECISION) + rewards[account];
    }

    /**
     * @notice Returns the total reward tokens distributed across the full configured duration.
     */
    function getRewardForDuration() external view returns (uint256) {
        return rewardRate * duration;
    }

    /* -------------------------------------------------------------------------- */
    /*                               User Actions                                 */
    /* -------------------------------------------------------------------------- */

    /**
     * @notice Stakes `amount` of `stakingToken`. Caller must approve this contract first.
     * @param amount Amount of tokens to stake (must be > 0).
     */
    function stake(uint256 amount) external nonReentrant updateReward(msg.sender) {
        if (amount == 0) revert ZeroAmount();

        balanceOf[msg.sender] += amount;
        totalSupply += amount;

        _safeTransferFrom(stakingToken, msg.sender, address(this), amount);
        emit Staked(msg.sender, amount);
    }

    /**
     * @notice Withdraws `amount` of previously staked `stakingToken`.
     * @param amount Amount of tokens to withdraw (must be > 0 and <= user's stake).
     */
    function withdraw(uint256 amount) public nonReentrant updateReward(msg.sender) {
        if (amount == 0) revert ZeroAmount();
        uint256 staked = balanceOf[msg.sender];
        if (staked < amount) revert InsufficientStake();

        unchecked {
            balanceOf[msg.sender] = staked - amount;
            totalSupply -= amount;
        }

        _safeTransfer(stakingToken, msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /**
     * @notice Claims all accrued `rewardToken` rewards for the caller.
     */
    function claimReward() public nonReentrant updateReward(msg.sender) {
        uint256 reward = rewards[msg.sender];
        if (reward > 0) {
            rewards[msg.sender] = 0;
            _safeTransfer(rewardToken, msg.sender, reward);
            emit RewardPaid(msg.sender, reward);
        }
    }

    /**
     * @notice Withdraws the caller's entire staked balance and claims all pending rewards.
     */
    function exit() external {
        uint256 staked = balanceOf[msg.sender];
        if (staked > 0) {
            withdraw(staked);
        }
        claimReward();
    }

    /* -------------------------------------------------------------------------- */
    /*                               Owner Actions                                */
    /* -------------------------------------------------------------------------- */

    /**
     * @notice Updates the rewards distribution duration. Only callable after the current period ends.
     * @param _duration Duration in seconds (must be > 0).
     */
    function setRewardsDuration(uint256 _duration) external onlyOwner {
        if (block.timestamp <= finishAt) revert RewardPeriodActive();
        if (_duration == 0) revert ZeroDuration();
        duration = _duration;
        emit RewardsDurationUpdated(_duration);
    }

    /**
     * @notice Funds a new rewards period or tops up an active one.
     * @dev Owner must have transferred at least `_amount` of `rewardToken` to this contract beforehand
     *      (when stakingToken == rewardToken, staked principal is excluded from available reward funds).
     * @param _amount Reward token amount to distribute over `duration`.
     */
    function notifyRewardAmount(uint256 _amount) external onlyOwner updateReward(address(0)) {
        if (duration == 0) revert ZeroDuration();
        if (_amount == 0) revert ZeroAmount();

        if (block.timestamp >= finishAt) {
            rewardRate = _amount / duration;
        } else {
            uint256 remainingRewards = (finishAt - block.timestamp) * rewardRate;
            rewardRate = (_amount + remainingRewards) / duration;
        }

        if (rewardRate == 0) revert ZeroRewardRate();

        uint256 availableBalance = rewardToken.balanceOf(address(this));
        if (address(rewardToken) == address(stakingToken)) {
            availableBalance -= totalSupply;
        }
        if (rewardRate * duration > availableBalance) revert InsufficientRewardBalance();

        finishAt = block.timestamp + duration;
        updatedAt = block.timestamp;

        emit RewardAdded(_amount, rewardRate, finishAt);
    }

    /**
     * @notice Transfers contract ownership to `newOwner`.
     */
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        address prev = owner;
        owner = newOwner;
        emit OwnershipTransferred(prev, newOwner);
    }

    /* -------------------------------------------------------------------------- */
    /*                            Safe ERC-20 Helpers                             */
    /* -------------------------------------------------------------------------- */

    function _safeTransfer(IERC20 token, address to, uint256 value) private {
        (bool success, bytes memory data) = address(token).call(
            abi.encodeWithSelector(token.transfer.selector, to, value)
        );
        if (!success || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TransferFailed();
        }
    }

    function _safeTransferFrom(
        IERC20 token,
        address from,
        address to,
        uint256 value
    ) private {
        (bool success, bytes memory data) = address(token).call(
            abi.encodeWithSelector(token.transferFrom.selector, from, to, value)
        );
        if (!success || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TransferFailed();
        }
    }
}
