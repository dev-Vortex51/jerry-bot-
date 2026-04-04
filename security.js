// ── Rate Limiting ──────────────────────────────────────────────────────────
const rateLimits = new Map(); // userId -> { count, resetAt }
const RATE_LIMIT = 10;        // max requests
const RATE_WINDOW = 60_000;   // per 60 seconds

export function isRateLimited(userId) {
  const now = Date.now();
  const entry = rateLimits.get(userId);

  if (!entry || now > entry.resetAt) {
    rateLimits.set(userId, { count: 1, resetAt: now + RATE_WINDOW });
    return false;
  }

  if (entry.count >= RATE_LIMIT) return true;

  entry.count++;
  return false;
}

// ── Admin Check ────────────────────────────────────────────────────────────
// Set ADMIN_IDS in .env as comma-separated list: "123456789,987654321"
export function isAdmin(userId) {
  const admins = (process.env.ADMIN_IDS || "").split(",").map((id) => id.trim());
  return admins.includes(String(userId));
}

// ── Wallet Address Validation ──────────────────────────────────────────────
export function isValidEVMAddress(address) {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

export function isSolanaAddress(address) {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
}

export function extractEVMAddress(text) {
  if (!text) return null;
  const match = text.match(/0x[a-fA-F0-9]{40}/);
  return match ? match[0] : null;
}

export function extractWalletForMintImport(text) {
  if (!text) return null;
  if (!/\b(my wallet|wallet|import wallet|use wallet)\b/i.test(text)) {
    return null;
  }
  return extractEVMAddress(text);
}

export function sanitizeInput(text) {
  // Remove any HTML/script injection attempts
  return text.replace(/<[^>]*>/g, "").trim().slice(0, 500);
}

// ── Blocked patterns (phishing/scam link detection) ───────────────────────
const SCAM_PATTERNS = [
  /free.*nft/i,
  /claim.*reward/i,
  /connect.*wallet.*verify/i,
  /metamask.*support/i,
];

export function looksLikeScam(text) {
  return SCAM_PATTERNS.some((pattern) => pattern.test(text));
}
