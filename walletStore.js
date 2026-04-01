import fs from "fs";
import path from "path";

const STORE_FILE = "./data/wallets.json";

// Ensure data directory exists
if (!fs.existsSync("./data")) {
  fs.mkdirSync("./data", { recursive: true });
}

function loadStore() {
  try {
    if (fs.existsSync(STORE_FILE)) {
      return JSON.parse(fs.readFileSync(STORE_FILE, "utf-8"));
    }
  } catch {
    console.error("Failed to load wallet store");
  }
  return {};
}

function saveStore(store) {
  fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2));
}

/**
 * Save a wallet address for a user
 * @param {string} userId
 * @param {string} username
 * @param {string} address
 * @param {string} platform - "telegram" | "discord"
 */
export function collectWallet(userId, username, address, platform) {
  const store = loadStore();
  store[userId] = {
    userId,
    username,
    address,
    platform,
    collectedAt: new Date().toISOString(),
  };
  saveStore(store);
}

export function getWallet(userId) {
  const store = loadStore();
  return store[userId] || null;
}

export function getAllWallets() {
  return Object.values(loadStore());
}

export function deleteWallet(userId) {
  const store = loadStore();
  delete store[userId];
  saveStore(store);
}

/** Export all wallets as CSV text */
export function exportCSV() {
  const wallets = getAllWallets();
  if (wallets.length === 0) return null;

  const header = "userId,username,address,platform,collectedAt";
  const rows = wallets.map(
    (w) => `${w.userId},${w.username},${w.address},${w.platform},${w.collectedAt}`
  );
  return [header, ...rows].join("\n");
}
