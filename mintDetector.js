// ── Mint Link Detector ─────────────────────────────────────────────────────

const MINT_PATTERNS = [
  // Known launchpad domains
  /manifold\.xyz/i,
  /zora\.co\/collect/i,
  /foundation\.app/i,
  /opensea\.io\/assets\/create/i,
  /magiceden\.io\/launchpad/i,
  /nfts\.coinbase\.com/i,
  /highlight\.xyz/i,
  /mint\.fun/i,
  /superrare\.com\/market/i,
  /artblocks\.io/i,
  /sound\.xyz/i,
  // Generic mint URL patterns
  /\/mint\b/i,
  /[?&]action=mint/i,
  /\/nft\/mint/i,
  /minting.*live/i,
];

const PUBLIC_MINT_PATTERNS = [
  /\bpublic mint\b/i,
  /\bmint\s+is\s+live\b/i,
  /\blive mint\b/i,
  /\bopen mint\b/i,
  /\bopen edition\b/i,
];

const ALLOWLIST_PATTERNS = [
  /\ballowlist\b/i,
  /\bwhitelist\b/i,
  /\bpresale\b/i,
  /\bwl\s*mint\b/i,
  /\bprivate mint\b/i,
];

const KNOWN_PLATFORMS = {
  "manifold.xyz": { name: "Manifold", gas: "moderate" },
  "zora.co": { name: "Zora", gas: "low (L2)" },
  "highlight.xyz": { name: "Highlight", gas: "low (L2)" },
  "mint.fun": { name: "Mint.fun", gas: "varies" },
  "magiceden.io": { name: "Magic Eden", gas: "low (multi-chain)" },
  "foundation.app": { name: "Foundation", gas: "moderate" },
  "artblocks.io": { name: "Art Blocks", gas: "high (ETH)" },
  "sound.xyz": { name: "Sound.xyz", gas: "moderate" },
};

/**
 * Check if a message contains a mint link
 */
export function detectMintLink(text) {
  const urlMatches = text.match(/https?:\/\/[^\s]+/gi) || [];
  const mintLinks = [];
  const stage = detectMintStage(text);

  for (const url of urlMatches) {
    const isMint = MINT_PATTERNS.some((pattern) => pattern.test(url));
    if (isMint) {
      const platform = getPlatformInfo(url);
      mintLinks.push({ url, platform, stage });
    }
  }

  return mintLinks.length > 0 ? mintLinks : null;
}

function detectMintStage(text) {
  if (PUBLIC_MINT_PATTERNS.some((pattern) => pattern.test(text))) {
    return "public";
  }
  if (ALLOWLIST_PATTERNS.some((pattern) => pattern.test(text))) {
    return "allowlist";
  }
  return "unspecified";
}

function formatMintStage(stage) {
  if (stage === "public") return "Public";
  if (stage === "allowlist") return "Allowlist / Presale";
  return "Not specified";
}

function getPlatformInfo(url) {
  try {
    const host = new URL(url).hostname.replace("www.", "");
    return KNOWN_PLATFORMS[host] || { name: host, gas: "unknown" };
  } catch {
    return { name: "Unknown Platform", gas: "unknown" };
  }
}

/**
 * Format mint alert message
 */
export function formatMintAlert(mintLinks) {
  if (mintLinks.length === 1) {
    const { url, platform, stage } = mintLinks[0];
    return (
      `🧁 *Mint Link Detected!*\n\n` +
      `📍 Platform: *${platform.name}*\n` +
      `🎟 Mint Type: ${formatMintStage(stage)}\n` +
      `⛽ Gas: ${platform.gas}\n` +
      `🔗 [Open Mint Page](${url})\n\n` +
      `⚠️ *Safety check before minting:*\n` +
      `• Verify the contract address\n` +
      `• Check collection on OpenSea/Blur first\n` +
      `• Never approve unlimited spending\n` +
      `• Confirm you're on the official site`
    );
  }

  const lines = mintLinks.map(
    ({ url, platform, stage }, i) =>
      `${i + 1}. *${platform.name}* — [Link](${url}) | ${formatMintStage(stage)} | Gas: ${platform.gas}`
  );

  return (
    `🧁 *${mintLinks.length} Mint Links Detected!*\n\n${lines.join("\n")}\n\n` +
    `⚠️ Always verify contracts before minting.`
  );
}
