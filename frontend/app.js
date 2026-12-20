import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.4/+esm";

const CHAIN_NAMES = {
  1: "Ethereum",
  137: "Polygon",
  8453: "Base",
  42161: "Arbitrum",
  80002: "Polygon Amoy",
  84532: "Base Sepolia",
  31337: "Hardhat Local",
};

const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
];

const STAKING_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function earned(address account) view returns (uint256)",
  "function rewardRate() view returns (uint256)",
  "function finishAt() view returns (uint256)",
  "function stake(uint256 amount)",
  "function withdraw(uint256 amount)",
  "function claimReward()",
  "function exit()",
];

const state = {
  demoMode: true,
  activeTab: "stake",
  connected: false,
  account: null,
  chainName: "Base Sepolia (Sim)",
  stakingAddress: "",
  stakingTokenAddress: "",
  rewardTokenAddress: "",
  stakingSymbol: "DSTK",
  rewardSymbol: "DRWD",
  stakingDecimals: 18,
  rewardDecimals: 18,
  // Live ethers objects
  provider: null,
  signer: null,
  stakingContract: null,
  stakingTokenContract: null,
  rewardTokenContract: null,
  // Demo simulation state
  demo: {
    walletBalance: 1000.0,
    allowance: 0.0,
    stakedBalance: 0.0,
    totalStaked: 12500.0,
    rewardRatePerSec: 10000 / (7 * 86400), // 10,000 DRWD / week
    accruedRewards: 0.0,
    lastTickMs: Date.now(),
  },
};

const el = (id) => document.getElementById(id);

const ui = {
  demoModeToggle: el("demoModeToggle"),
  modeLabel: el("modeLabel"),
  chainBadge: el("chainBadge"),
  connectBtn: el("connectBtn"),
  aprValue: el("aprValue"),
  poolRateMeta: el("poolRateMeta"),
  walletBalance: el("walletBalance"),
  stakingSymbolMeta: el("stakingSymbolMeta"),
  stakedBalance: el("stakedBalance"),
  totalStakedMeta: el("totalStakedMeta"),
  pendingRewards: el("pendingRewards"),
  rewardSymbolMeta: el("rewardSymbolMeta"),
  inputLabel: el("inputLabel"),
  tokenChip: el("tokenChip"),
  amountInput: el("amountInput"),
  maxBtn: el("maxBtn"),
  stakeActions: el("stakeActions"),
  withdrawActions: el("withdrawActions"),
  approveBtn: el("approveBtn"),
  stakeBtn: el("stakeBtn"),
  withdrawBtn: el("withdrawBtn"),
  claimBtn: el("claimBtn"),
  exitBtn: el("exitBtn"),
  stakingAddressInput: el("stakingAddressInput"),
  stakingTokenInput: el("stakingTokenInput"),
  rewardTokenInput: el("rewardTokenInput"),
  applyConfigBtn: el("applyConfigBtn"),
  configStatus: el("configStatus"),
  activityLog: el("activityLog"),
  clearLogBtn: el("clearLogBtn"),
  walletStatus: el("walletStatus"),
  toast: el("toast"),
};

let toastTimer = null;

function showToast(message, type = "info") {
  ui.toast.textContent = message;
  ui.toast.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast.classList.add("hidden");
  }, 3600);
}

function addLog(title, detail, level = "info") {
  const item = document.createElement("li");
  item.className = level;
  const now = new Date().toLocaleTimeString([], { hour12: false });
  item.innerHTML = `<strong>[${now}] ${title}</strong> — ${detail}`;
  ui.activityLog.prepend(item);
}

function shortAddr(addr) {
  return addr ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : "";
}

function formatNum(value, decimals = 2) {
  return Number(value).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function tickDemoRewards() {
  if (!state.demoMode) return;
  const now = Date.now();
  const dtSec = Math.max(0, (now - state.demo.lastTickMs) / 1000);
  state.demo.lastTickMs = now;

  if (state.demo.stakedBalance > 0 && state.demo.totalStaked > 0) {
    const share = state.demo.stakedBalance / state.demo.totalStaked;
    state.demo.accruedRewards += state.demo.rewardRatePerSec * share * dtSec;
  }
}

function renderDemoMetrics() {
  tickDemoRewards();
  const annualRewards = state.demo.rewardRatePerSec * 365 * 86400;
  const apr = state.demo.totalStaked > 0 ? (annualRewards / state.demo.totalStaked) * 100 : 0;

  ui.aprValue.textContent = `${formatNum(apr, 2)}%`;
  ui.poolRateMeta.textContent = `${state.demo.rewardRatePerSec.toFixed(5)} ${state.rewardSymbol} / sec`;
  ui.walletBalance.textContent = formatNum(state.connected ? state.demo.walletBalance : 0, 2);
  ui.stakedBalance.textContent = formatNum(state.demo.stakedBalance, 2);
  ui.totalStakedMeta.textContent = `TVL: ${formatNum(state.demo.totalStaked, 2)} ${state.stakingSymbol}`;
  ui.pendingRewards.textContent = state.demo.accruedRewards.toFixed(6);
  ui.stakingSymbolMeta.textContent = state.stakingSymbol;
  ui.rewardSymbolMeta.textContent = state.rewardSymbol;
  ui.tokenChip.textContent = state.stakingSymbol;
  ui.approveBtn.textContent = `1. Approve ${state.stakingSymbol}`;
  ui.chainBadge.textContent = state.chainName;
  ui.configStatus.textContent = "Simulated";
  ui.configStatus.classList.remove("live");
  ui.modeLabel.textContent = "Demo Mode";

  if (state.connected) {
    ui.connectBtn.textContent = shortAddr(state.account);
    ui.walletStatus.textContent = `Demo Wallet: ${shortAddr(state.account)}`;
  } else {
    ui.connectBtn.textContent = "Connect Wallet";
    ui.walletStatus.textContent = "Not connected (Demo Mode ready)";
  }
}

async function refreshLiveMetrics() {
  if (state.demoMode || !state.stakingContract || !state.account) return;
  try {
    const [walletBal, stakedBal, totalStaked, earned, rate] = await Promise.all([
      state.stakingTokenContract.balanceOf(state.account),
      state.stakingContract.balanceOf(state.account),
      state.stakingContract.totalSupply(),
      state.stakingContract.earned(state.account),
      state.stakingContract.rewardRate(),
    ]);

    const walletNum = Number(ethers.formatUnits(walletBal, state.stakingDecimals));
    const stakedNum = Number(ethers.formatUnits(stakedBal, state.stakingDecimals));
    const totalNum = Number(ethers.formatUnits(totalStaked, state.stakingDecimals));
    const earnedNum = Number(ethers.formatUnits(earned, state.rewardDecimals));
    const rateNum = Number(ethers.formatUnits(rate, state.rewardDecimals));
    const apr = totalNum > 0 ? ((rateNum * 365 * 86400) / totalNum) * 100 : 0;

    ui.aprValue.textContent = `${formatNum(apr, 2)}%`;
    ui.poolRateMeta.textContent = `${rateNum.toFixed(5)} ${state.rewardSymbol} / sec`;
    ui.walletBalance.textContent = formatNum(walletNum, 2);
    ui.stakedBalance.textContent = formatNum(stakedNum, 2);
    ui.totalStakedMeta.textContent = `TVL: ${formatNum(totalNum, 2)} ${state.stakingSymbol}`;
    ui.pendingRewards.textContent = earnedNum.toFixed(6);
    ui.stakingSymbolMeta.textContent = state.stakingSymbol;
    ui.rewardSymbolMeta.textContent = state.rewardSymbol;
    ui.tokenChip.textContent = state.stakingSymbol;
    ui.approveBtn.textContent = `1. Approve ${state.stakingSymbol}`;
  } catch (err) {
    addLog("Read Error", err.shortMessage || err.message, "err");
  }
}

function setMode(isDemo) {
  state.demoMode = isDemo;
  ui.demoModeToggle.checked = isDemo;
  state.connected = false;
  state.account = null;

  if (isDemo) {
    state.chainName = "Base Sepolia (Sim)";
    state.demo.lastTickMs = Date.now();
    renderDemoMetrics();
    addLog("Mode", "Switched to Interactive Demo Mode.");
  } else {
    ui.modeLabel.textContent = "Live Mode";
    ui.configStatus.textContent = state.stakingAddress ? "Configured" : "Needs Config";
    ui.configStatus.classList.toggle("live", Boolean(state.stakingAddress));
    ui.connectBtn.textContent = "Connect MetaMask";
    ui.walletStatus.textContent = "Click Connect MetaMask to transact on-chain";
    ui.chainBadge.textContent = window.ethereum ? "MetaMask Ready" : "No MetaMask";
    addLog("Mode", "Switched to Live MetaMask Mode.");
  }
}

async function handleConnect() {
  if (state.demoMode) {
    state.connected = true;
    state.account = "0xDeMo71C409fA2B1805d9E7a3C44c9B01aF332901";
    state.demo.lastTickMs = Date.now();
    renderDemoMetrics();
    showToast("Demo wallet connected with 1,000 DSTK", "success");
    addLog("Wallet Connected", `Simulated account ${shortAddr(state.account)}`, "ok");
    return;
  }

  if (!window.ethereum) {
    showToast("MetaMask not detected — keeping Demo Mode active.", "error");
    addLog("Wallet Error", "window.ethereum not found in browser.", "err");
    setMode(true);
    return;
  }

  try {
    state.provider = new ethers.BrowserProvider(window.ethereum);
    await state.provider.send("eth_requestAccounts", []);
    state.signer = await state.provider.getSigner();
    state.account = await state.signer.getAddress();
    const network = await state.provider.getNetwork();
    const cid = Number(network.chainId);
    state.chainName = CHAIN_NAMES[cid] || `Chain #${cid}`;
    state.connected = true;

    ui.connectBtn.textContent = shortAddr(state.account);
    ui.chainBadge.textContent = state.chainName;
    ui.walletStatus.textContent = `Connected: ${shortAddr(state.account)}`;

    addLog("MetaMask Connected", `${shortAddr(state.account)} on ${state.chainName}`, "ok");
    showToast(`Connected to ${state.chainName}`, "success");

    await bindLiveContracts();
    await refreshLiveMetrics();
  } catch (err) {
    showToast(err.shortMessage || err.message || "Connection rejected", "error");
    addLog("Connect Error", err.shortMessage || err.message, "err");
  }
}

async function bindLiveContracts() {
  if (!state.signer || !state.stakingAddress || !state.stakingTokenAddress || !state.rewardTokenAddress) {
    return;
  }
  if (
    !ethers.isAddress(state.stakingAddress) ||
    !ethers.isAddress(state.stakingTokenAddress) ||
    !ethers.isAddress(state.rewardTokenAddress)
  ) {
    showToast("Invalid contract address format", "error");
    return;
  }

  state.stakingContract = new ethers.Contract(state.stakingAddress, STAKING_ABI, state.signer);
  state.stakingTokenContract = new ethers.Contract(state.stakingTokenAddress, ERC20_ABI, state.signer);
  state.rewardTokenContract = new ethers.Contract(state.rewardTokenAddress, ERC20_ABI, state.signer);

  try {
    const [sSym, sDec, rSym, rDec] = await Promise.all([
      state.stakingTokenContract.symbol(),
      state.stakingTokenContract.decimals(),
      state.rewardTokenContract.symbol(),
      state.rewardTokenContract.decimals(),
    ]);
    state.stakingSymbol = sSym;
    state.stakingDecimals = Number(sDec);
    state.rewardSymbol = rSym;
    state.rewardDecimals = Number(rDec);
    ui.configStatus.textContent = "Live";
    ui.configStatus.classList.add("live");
    addLog("Contracts Bound", `${sSym} staking -> ${rSym} rewards`, "ok");
  } catch (err) {
    addLog("Contract Error", "Could not read token metadata on this network.", "err");
  }
}

function getParsedInputAmount() {
  const raw = ui.amountInput.value.trim();
  const num = Number(raw);
  if (!raw || Number.isNaN(num) || num <= 0) {
    showToast("Enter a valid positive amount", "error");
    return null;
  }
  return { raw, num };
}

async function ensureConnected() {
  if (!state.connected) {
    await handleConnect();
  }
  return state.connected;
}

async function handleApprove() {
  if (!(await ensureConnected())) return;
  const parsed = getParsedInputAmount();
  if (!parsed) return;

  if (state.demoMode) {
    state.demo.allowance = Math.max(state.demo.allowance, parsed.num);
    showToast(`Approved ${parsed.num} ${state.stakingSymbol} (simulated)`, "success");
    addLog("Approve", `Allowance set to ${parsed.num} ${state.stakingSymbol}`, "ok");
    return;
  }

  if (!state.stakingTokenContract) {
    showToast("Configure contract addresses first", "error");
    return;
  }

  try {
    const amt = ethers.parseUnits(parsed.raw, state.stakingDecimals);
    const tx = await state.stakingTokenContract.approve(state.stakingAddress, amt);
    addLog("Tx Sent", `Approve ${parsed.raw} ${state.stakingSymbol}: ${shortAddr(tx.hash)}`);
    await tx.wait();
    showToast("Token approval confirmed", "success");
    addLog("Confirmed", `Approved ${parsed.raw} ${state.stakingSymbol}`, "ok");
  } catch (err) {
    showToast(err.shortMessage || err.message, "error");
    addLog("Approve Failed", err.shortMessage || err.message, "err");
  }
}

async function handleStake() {
  if (!(await ensureConnected())) return;
  const parsed = getParsedInputAmount();
  if (!parsed) return;

  if (state.demoMode) {
    tickDemoRewards();
    if (parsed.num > state.demo.walletBalance) {
      showToast("Insufficient demo wallet balance", "error");
      return;
    }
    if (state.demo.allowance < parsed.num) {
      showToast(`Click "1. Approve ${state.stakingSymbol}" first`, "error");
      return;
    }
    state.demo.walletBalance -= parsed.num;
    state.demo.allowance -= parsed.num;
    state.demo.stakedBalance += parsed.num;
    state.demo.totalStaked += parsed.num;
    ui.amountInput.value = "";
    renderDemoMetrics();
    showToast(`Staked ${parsed.num} ${state.stakingSymbol}! Rewards ticking live.`, "success");
    addLog("Staked", `${parsed.num} ${state.stakingSymbol} deposited into vault`, "ok");
    return;
  }

  if (!state.stakingContract) {
    showToast("Configure contract addresses first", "error");
    return;
  }

  try {
    const amt = ethers.parseUnits(parsed.raw, state.stakingDecimals);
    const tx = await state.stakingContract.stake(amt);
    addLog("Tx Sent", `Stake ${parsed.raw} ${state.stakingSymbol}: ${shortAddr(tx.hash)}`);
    await tx.wait();
    ui.amountInput.value = "";
    await refreshLiveMetrics();
    showToast(`Staked ${parsed.raw} ${state.stakingSymbol}`, "success");
    addLog("Confirmed", `Staked ${parsed.raw} ${state.stakingSymbol}`, "ok");
  } catch (err) {
    showToast(err.shortMessage || err.message, "error");
    addLog("Stake Failed", err.shortMessage || err.message, "err");
  }
}

async function handleWithdraw() {
  if (!(await ensureConnected())) return;
  const parsed = getParsedInputAmount();
  if (!parsed) return;

  if (state.demoMode) {
    tickDemoRewards();
    if (parsed.num > state.demo.stakedBalance) {
      showToast("Amount exceeds staked balance", "error");
      return;
    }
    state.demo.stakedBalance -= parsed.num;
    state.demo.totalStaked -= parsed.num;
    state.demo.walletBalance += parsed.num;
    ui.amountInput.value = "";
    renderDemoMetrics();
    showToast(`Withdrew ${parsed.num} ${state.stakingSymbol}`, "success");
    addLog("Withdrawn", `${parsed.num} ${state.stakingSymbol} returned to wallet`, "ok");
    return;
  }

  if (!state.stakingContract) {
    showToast("Configure contract addresses first", "error");
    return;
  }

  try {
    const amt = ethers.parseUnits(parsed.raw, state.stakingDecimals);
    const tx = await state.stakingContract.withdraw(amt);
    addLog("Tx Sent", `Withdraw ${parsed.raw}: ${shortAddr(tx.hash)}`);
    await tx.wait();
    ui.amountInput.value = "";
    await refreshLiveMetrics();
    showToast(`Withdrew ${parsed.raw} ${state.stakingSymbol}`, "success");
    addLog("Confirmed", `Withdrew ${parsed.raw} ${state.stakingSymbol}`, "ok");
  } catch (err) {
    showToast(err.shortMessage || err.message, "error");
    addLog("Withdraw Failed", err.shortMessage || err.message, "err");
  }
}

async function handleClaim() {
  if (!(await ensureConnected())) return;

  if (state.demoMode) {
    tickDemoRewards();
    const reward = state.demo.accruedRewards;
    if (reward <= 0) {
      showToast("No rewards to claim yet", "error");
      return;
    }
    state.demo.accruedRewards = 0;
    renderDemoMetrics();
    showToast(`Claimed ${reward.toFixed(6)} ${state.rewardSymbol}`, "success");
    addLog("Reward Claimed", `${reward.toFixed(6)} ${state.rewardSymbol} sent to wallet`, "ok");
    return;
  }

  if (!state.stakingContract) {
    showToast("Configure contract addresses first", "error");
    return;
  }

  try {
    const tx = await state.stakingContract.claimReward();
    addLog("Tx Sent", `Claim rewards: ${shortAddr(tx.hash)}`);
    await tx.wait();
    await refreshLiveMetrics();
    showToast("Rewards claimed!", "success");
    addLog("Confirmed", `Claimed ${state.rewardSymbol} rewards`, "ok");
  } catch (err) {
    showToast(err.shortMessage || err.message, "error");
    addLog("Claim Failed", err.shortMessage || err.message, "err");
  }
}

async function handleExit() {
  if (!(await ensureConnected())) return;

  if (state.demoMode) {
    tickDemoRewards();
    const withdrawn = state.demo.stakedBalance;
    const reward = state.demo.accruedRewards;
    if (withdrawn <= 0 && reward <= 0) {
      showToast("Nothing to exit", "error");
      return;
    }
    state.demo.walletBalance += withdrawn;
    state.demo.totalStaked -= withdrawn;
    state.demo.stakedBalance = 0;
    state.demo.accruedRewards = 0;
    renderDemoMetrics();
    showToast(`Exited vault: ${withdrawn.toFixed(2)} ${state.stakingSymbol} + ${reward.toFixed(4)} ${state.rewardSymbol}`, "success");
    addLog("Exit", `Withdrew ${withdrawn.toFixed(2)} ${state.stakingSymbol}, claimed ${reward.toFixed(4)} ${state.rewardSymbol}`, "ok");
    return;
  }

  if (!state.stakingContract) {
    showToast("Configure contract addresses first", "error");
    return;
  }

  try {
    const tx = await state.stakingContract.exit();
    addLog("Tx Sent", `Exit vault: ${shortAddr(tx.hash)}`);
    await tx.wait();
    await refreshLiveMetrics();
    showToast("Exited vault and claimed all rewards", "success");
    addLog("Confirmed", "Full exit completed", "ok");
  } catch (err) {
    showToast(err.shortMessage || err.message, "error");
    addLog("Exit Failed", err.shortMessage || err.message, "err");
  }
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".tab").forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  ui.inputLabel.textContent = tab === "stake" ? "Amount to stake" : "Amount to withdraw";
  ui.stakeActions.classList.toggle("hidden", tab !== "stake");
  ui.withdrawActions.classList.toggle("hidden", tab !== "withdraw");
}

// Event bindings
ui.connectBtn.addEventListener("click", handleConnect);
ui.approveBtn.addEventListener("click", handleApprove);
ui.stakeBtn.addEventListener("click", handleStake);
ui.withdrawBtn.addEventListener("click", handleWithdraw);
ui.claimBtn.addEventListener("click", handleClaim);
ui.exitBtn.addEventListener("click", handleExit);
ui.clearLogBtn.addEventListener("click", () => {
  ui.activityLog.innerHTML = "";
});

ui.maxBtn.addEventListener("click", () => {
  if (state.demoMode) {
    if (!state.connected) {
      showToast("Connect wallet first", "error");
      return;
    }
    const maxVal = state.activeTab === "stake" ? state.demo.walletBalance : state.demo.stakedBalance;
    ui.amountInput.value = maxVal > 0 ? String(maxVal) : "0";
  } else {
    ui.amountInput.value =
      state.activeTab === "stake"
        ? ui.walletBalance.textContent.replace(/,/g, "")
        : ui.stakedBalance.textContent.replace(/,/g, "");
  }
});

ui.demoModeToggle.addEventListener("change", (e) => setMode(e.target.checked));

ui.applyConfigBtn.addEventListener("click", async () => {
  state.stakingAddress = ui.stakingAddressInput.value.trim();
  state.stakingTokenAddress = ui.stakingTokenInput.value.trim();
  state.rewardTokenAddress = ui.rewardTokenInput.value.trim();

  if (!state.stakingAddress || !state.stakingTokenAddress || !state.rewardTokenAddress) {
    showToast("Fill in all three contract addresses", "error");
    return;
  }

  addLog("Config Saved", `Staking contract ${shortAddr(state.stakingAddress)}`, "ok");
  showToast("Contract config saved — connect MetaMask in Live Mode.", "success");

  if (!state.demoMode && state.signer) {
    await bindLiveContracts();
    await refreshLiveMetrics();
  }
});

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// React to MetaMask account or network changes
if (window.ethereum) {
  window.ethereum.on("accountsChanged", () => {
    if (!state.demoMode) handleConnect();
  });
  window.ethereum.on("chainChanged", () => {
    if (!state.demoMode) window.location.reload();
  });
}

// Initial boot
addLog("Ready", "Interactive Demo Mode enabled. Connect wallet & stake to see live rewards.");
renderDemoMetrics();

setInterval(() => {
  if (state.demoMode) {
    renderDemoMetrics();
  } else if (state.connected && state.stakingContract) {
    refreshLiveMetrics();
  }
}, 1000);
