// ── Multi-chain Transaction Tracker ───────────────────────────────────────
// Supports: Ethereum, BSC, Polygon, Base, Arbitrum

const CHAINS = {
  eth: {
    name: "Ethereum",
    api: "https://api.etherscan.io/api",
    key: () => process.env.ETHERSCAN_API_KEY,
    explorer: "https://etherscan.io/tx/",
  },
  bsc: {
    name: "BNB Chain",
    api: "https://api.bscscan.com/api",
    key: () => process.env.BSCSCAN_API_KEY,
    explorer: "https://bscscan.com/tx/",
  },
  polygon: {
    name: "Polygon",
    api: "https://api.polygonscan.com/api",
    key: () => process.env.POLYGONSCAN_API_KEY,
    explorer: "https://polygonscan.com/tx/",
  },
  base: {
    name: "Base",
    api: "https://api.basescan.org/api",
    key: () => process.env.BASESCAN_API_KEY,
    explorer: "https://basescan.org/tx/",
  },
  arbitrum: {
    name: "Arbitrum",
    api: "https://api.arbiscan.io/api",
    key: () => process.env.ARBISCAN_API_KEY,
    explorer: "https://arbiscan.io/tx/",
  },
};

// Active wallet trackers: walletAddress -> { chains[], lastTxHash, callback }
const activeTrackers = new Map();
const POLL_INTERVAL = 30_000; // check every 30 seconds
let pollingTimer = null;

/**
 * Fetch latest transactions for a wallet on a given chain
 */
async function fetchLatestTx(address, chain) {
  const config = CHAINS[chain];
  if (!config) return null;

  const apiKey = config.key() || "YourApiKeyToken";

  const url = new URL(config.api);
  url.searchParams.set("module", "account");
  url.searchParams.set("action", "txlist");
  url.searchParams.set("address", address);
  url.searchParams.set("startblock", "0");
  url.searchParams.set("endblock", "99999999");
  url.searchParams.set("page", "1");
  url.searchParams.set("offset", "5"); // last 5 txns
  url.searchParams.set("sort", "desc");
  url.searchParams.set("apikey", apiKey);

  try {
    const res = await fetch(url.toString());
    const data = await res.json();
    if (data.status === "1" && data.result.length > 0) {
      return data.result[0]; // most recent tx
    }
  } catch (err) {
    console.error(`Tracker fetch error [${chain}]:`, err.message);
  }
  return null;
}

/**
 * Format a transaction into a readable message
 */
export function formatTx(tx, chain) {
  const config = CHAINS[chain];
  const value = (parseFloat(tx.value) / 1e18).toFixed(5);
  const symbol = chain === "bsc" ? "BNB" : chain === "polygon" ? "MATIC" : "ETH";
  const status = tx.isError === "0" ? "✅ Success" : "❌ Failed";
  const date = new Date(parseInt(tx.timeStamp) * 1000).toUTCString();

  return (
    `🔔 *New ${config.name} Transaction*\n\n` +
    `${status}\n` +
    `💸 Value: ${value} ${symbol}\n` +
    `📤 From: \`${tx.from.slice(0, 8)}...${tx.from.slice(-6)}\`\n` +
    `📥 To: \`${tx.to.slice(0, 8)}...${tx.to.slice(-6)}\`\n` +
    `⛽ Gas Used: ${parseInt(tx.gasUsed).toLocaleString()}\n` +
    `🕐 Time: ${date}\n` +
    `🔗 [View Tx](${config.explorer}${tx.hash})`
  );
}

/**
 * Start tracking a wallet
 */
export function trackWallet(address, chains = ["eth"], onNewTx) {
  activeTrackers.set(address.toLowerCase(), {
    chains,
    lastTxHashes: {},
    onNewTx,
  });

  if (!pollingTimer) {
    pollingTimer = setInterval(pollAllTrackers, POLL_INTERVAL);
    console.log("🔍 Wallet polling started");
  }

  return true;
}

/**
 * Stop tracking a wallet
 */
export function untrackWallet(address) {
  activeTrackers.delete(address.toLowerCase());
  if (activeTrackers.size === 0 && pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
    console.log("🔍 Wallet polling stopped (no active trackers)");
  }
}

/**
 * Get all currently tracked wallets
 */
export function getTrackedWallets() {
  return [...activeTrackers.keys()];
}

/**
 * Poll all tracked wallets for new transactions
 */
async function pollAllTrackers() {
  for (const [address, tracker] of activeTrackers.entries()) {
    for (const chain of tracker.chains) {
      const tx = await fetchLatestTx(address, chain);
      if (!tx) continue;

      const prevHash = tracker.lastTxHashes[chain];
      if (prevHash === undefined) {
        // First poll — just record the hash, don't alert
        tracker.lastTxHashes[chain] = tx.hash;
        continue;
      }

      if (tx.hash !== prevHash) {
        tracker.lastTxHashes[chain] = tx.hash;
        tracker.onNewTx(formatTx(tx, chain), address, chain);
      }
    }
  }
}

/**
 * One-time fetch of recent transactions (no tracking)
 */
export async function getRecentTxns(address, chain = "eth") {
  const config = CHAINS[chain];
  if (!config) return null;

  const apiKey = config.key() || "YourApiKeyToken";
  const url = new URL(config.api);
  url.searchParams.set("module", "account");
  url.searchParams.set("action", "txlist");
  url.searchParams.set("address", address);
  url.searchParams.set("startblock", "0");
  url.searchParams.set("endblock", "99999999");
  url.searchParams.set("page", "1");
  url.searchParams.set("offset", "5");
  url.searchParams.set("sort", "desc");
  url.searchParams.set("apikey", apiKey);

  try {
    const res = await fetch(url.toString());
    const data = await res.json();
    if (data.status === "1") return data.result;
    return [];
  } catch (err) {
    console.error("getRecentTxns error:", err.message);
    return null;
  }
}

export const SUPPORTED_CHAINS = Object.keys(CHAINS);
export { CHAINS };
