# EVM Token Staking Platform (Demo)

A clean, production-style ERC-20 token staking dApp built with **Solidity `^0.8.24`**, **Hardhat**, and a zero-build **MetaMask + ethers.js v6** frontend. Designed for low-cost EVM-compatible networks (**Base**, **Polygon**, **Arbitrum**, **Base Sepolia**, **Polygon Amoy**).

## Key Features

- **Gas-efficient O(1) Reward Distribution** (`contracts/TokenStaking.sol`) modeled after the Synthetix `StakingRewards` algorithm (`1e18` fixed-point scaling).
- **Zero External Contract Imports** — compiles cleanly in Hardhat, Foundry, and Remix without dependency drift.
- **Security Best Practices:** custom errors, `nonReentrant` lock, safe low-level ERC-20 transfer wrappers, checks-effects-interactions order, owner-gated duration/funding controls, and `totalSupply == 0` protection.
- **Same-Token Accounting Guard:** when `stakingToken == rewardToken`, `notifyRewardAmount` excludes staked principal so owner reward top-ups cannot over-allocate user deposits.
- **Complete Test Coverage:** Hardhat/Chai unit tests (`test/TokenStaking.test.js`) plus a zero-dependency Node.js math verifier (`test/math.verify.mjs`).
- **Ready-to-Use Web3 UI (`frontend/`):** dark-mode responsive interface supporting live MetaMask transactions via `ethers.js v6` **and** an instant Interactive Demo Mode (ticks rewards live per second with no wallet required).

## Project Structure

```text
evm-staking-demo/
├── contracts/
│   ├── MockERC20.sol         # Minimal ERC-20 token with owner minting
│   └── TokenStaking.sol      # Core Synthetix-style staking contract
├── scripts/
│   └── deploy.js             # Hardhat deploy & initial reward funding script
├── test/
│   ├── TokenStaking.test.js  # Hardhat/Chai integration tests
│   └── math.verify.mjs       # Zero-dependency BigInt math verification
├── frontend/
│   ├── index.html            # Zero-build static UI (works on GitHub Pages)
│   ├── styles.css            # Responsive dark Web3 styling
│   └── app.js                # MetaMask/ethers.js v6 + Interactive Demo Mode
├── hardhat.config.js         # Networks: hardhat, baseSepolia, polygonAmoy, base, polygon
├── .env.example
└── package.json
```

## Quick Start

### 1. Run Zero-Dependency Math Verification
```bash
node test/math.verify.mjs
```

### 2. Install Dependencies, Compile & Run Hardhat Tests
```bash
npm install
npm run compile
npm test
```

### 3. Deploy to a Low-Cost EVM Network
```bash
cp .env.example .env
# Edit .env with your RPC URL and deployer PRIVATE_KEY (use a fresh testnet wallet)

# Testnet (Base Sepolia or Polygon Amoy)
npm run deploy:base-sepolia
# or
npm run deploy:polygon-amoy

# Mainnet (Base or Polygon)
npm run deploy:base
# or
npm run deploy:polygon
```

The deploy script outputs a JSON config block containing `stakingContract`, `stakingToken`, and `rewardToken`. Paste those addresses into the **Contract Configuration** panel inside the frontend UI and switch to **Live MetaMask Mode**.

### 4. Open the Frontend
Open `frontend/index.html` via any local static server (or deploy `frontend/` to GitHub Pages):
```bash
npx serve frontend
```

Without a deployed contract or MetaMask installed, the UI automatically runs in **Interactive Demo Mode**, allowing reviewers to connect a simulated wallet, stake tokens, watch rewards accrue live every second, claim rewards, withdraw, or exit.

## Security Notes

- Always run a full test suite and professional review before locking significant mainnet TVL.
- Never commit `.env` or real private keys to Git.
- Verify deployed contracts on Basescan / Polygonscan after mainnet launch.

## License

MIT
