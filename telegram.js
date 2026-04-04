import TelegramBot from "node-telegram-bot-api";
import { askClaude, clearHistory } from "./claude.js";
import { collectWallet, getWallet, getAllWallets, exportCSV } from "./walletStore.js";
import { trackWallet, untrackWallet, getTrackedWallets, getRecentTxns, formatTx, SUPPORTED_CHAINS } from "./tracker.js";
import { detectMintLink, formatMintAlert } from "./mintDetector.js";
import {
  isRateLimited,
  isAdmin,
  isValidEVMAddress,
  sanitizeInput,
  looksLikeScam,
  extractEVMAddress,
  extractWalletForMintImport,
} from "./security.js";

// Track which users have used /stop
const stoppedUsers = new Set();
// Map: userId -> chatId (for tracker callbacks)
const userChatMap = new Map();

export function startTelegramBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.warn("⚠️  TELEGRAM_BOT_TOKEN not set — Telegram bot disabled.");
    return;
  }

  const bot = new TelegramBot(token, { polling: true });
  console.log("✅ Telegram bot (Jerry) is live");

  // ── /start ─────────────────────────────────────────────────────────────
  bot.onText(/\/start/, async (msg) => {
    const userId = String(msg.from.id);
    stoppedUsers.delete(userId);
    userChatMap.set(userId, msg.chat.id);

    await bot.sendMessage(
      msg.chat.id,
      `👋 Hey! I'm *Jerry* — your Web3 assistant for the TMM community.\n\n` +
      `Here's what I can do:\n` +
      `💼 /collect — Submit your wallet address\n` +
      `🧁 /mint — Analyze public mint links\n` +
      `🔍 /track — Track wallet transactions\n` +
      `📋 /wallets — View collected wallets (admin)\n` +
      `⏹ /stop — Pause my responses\n` +
      `🆘 /help — Full command list\n\n` +
      `Drop a mint link anytime and I'll analyze it automatically. 🧁`,
      { parse_mode: "Markdown" }
    );
  });

  // ── /stop ──────────────────────────────────────────────────────────────
  bot.onText(/\/stop/, (msg) => {
    const userId = String(msg.from.id);
    stoppedUsers.add(userId);
    bot.sendMessage(msg.chat.id, "⏹ Jerry paused. Send /start to wake me up again.");
  });

  // ── /help ──────────────────────────────────────────────────────────────
  bot.onText(/\/help/, (msg) => {
    bot.sendMessage(
      msg.chat.id,
      `*Jerry — Command List* 🤖\n\n` +
      `*/start* — Start / resume Jerry\n` +
      `*/stop* — Pause Jerry\n` +
      `*/collect [address]* — Submit your wallet\n` +
      `  Example: \`/collect 0xYourWalletHere\`\n\n` +
      `*/mint [url] [wallet]* — Analyze mint link\n` +
      `  Example: \`/mint https://mint.fun/drop wallet 0xABC...\`\n\n` +
      `*/track [address] [chain]* — Track a wallet\n` +
      `  Example: \`/track 0xABC... eth\`\n` +
      `  Chains: eth, bsc, polygon, base, arbitrum\n\n` +
      `*/untrack [address]* — Stop tracking a wallet\n` +
      `*/txns [address] [chain]* — View recent transactions\n` +
      `*/mywallet* — See your submitted wallet\n` +
      `*/clear* — Reset conversation\n\n` +
      `*Admin only:*\n` +
      `*/wallets* — List all collected wallets\n` +
      `*/export* — Export wallets as CSV\n\n` +
      `🧁 Drop any mint link and Jerry auto-detects it!`,
      { parse_mode: "Markdown" }
    );
  });

  // ── /collect [address] ────────────────────────────────────────────────
  bot.onText(/\/collect(.*)/, async (msg, match) => {
    const userId = String(msg.from.id);
    const username = msg.from.username || msg.from.first_name || userId;
    const address = match[1].trim();

    if (!address) {
      return bot.sendMessage(
        msg.chat.id,
        `📝 Send your wallet address like this:\n\`/collect 0xYourWalletAddressHere\``,
        { parse_mode: "Markdown" }
      );
    }

    if (!isValidEVMAddress(address)) {
      return bot.sendMessage(
        msg.chat.id,
        `❌ That doesn't look like a valid EVM wallet address.\nMake sure it starts with \`0x\` and is 42 characters long.`,
        { parse_mode: "Markdown" }
      );
    }

    collectWallet(userId, username, address, "telegram");

    await bot.sendMessage(
      msg.chat.id,
      `✅ Wallet collected!\n\n` +
      `👤 User: @${username}\n` +
      `💼 Address: \`${address}\`\n\n` +
      `Your address has been saved. You can update it anytime by running /collect again.`,
      { parse_mode: "Markdown" }
    );
  });

  // ── /mywallet ─────────────────────────────────────────────────────────
  bot.onText(/\/mywallet/, (msg) => {
    const userId = String(msg.from.id);
    const entry = getWallet(userId);

    if (!entry) {
      return bot.sendMessage(
        msg.chat.id,
        `You haven't submitted a wallet yet.\nUse: \`/collect 0xYourAddress\``,
        { parse_mode: "Markdown" }
      );
    }

    bot.sendMessage(
      msg.chat.id,
      `*Your Wallet on File*\n\n💼 \`${entry.address}\`\n📅 Submitted: ${new Date(entry.collectedAt).toDateString()}`,
      { parse_mode: "Markdown" }
    );
  });

  // ── /mint [url] [wallet] ───────────────────────────────────────────────
  bot.onText(/\/mint(.*)/, async (msg, match) => {
    const userId = String(msg.from.id);
    const username = msg.from.username || msg.from.first_name || userId;
    const input = (match?.[1] || "").trim();

    if (!input) {
      return bot.sendMessage(
        msg.chat.id,
        `Usage:\n\`/mint https://mint.fun/drop\`\n\`/mint https://mint.fun/drop wallet 0xYourWallet\``,
        { parse_mode: "Markdown" }
      );
    }

    const sanitized = sanitizeInput(input);
    const mintLinks = detectMintLink(sanitized);

    if (!mintLinks) {
      return bot.sendMessage(
        msg.chat.id,
        `❌ I couldn't find a mint URL in that message.\nSend a direct mint link and I will analyze it.`,
        { parse_mode: "Markdown" }
      );
    }

    const walletAddress = extractEVMAddress(sanitized);
    let reply = formatMintAlert(mintLinks);

    if (walletAddress) {
      collectWallet(userId, username, walletAddress, "telegram");
      reply += `\n\n✅ *Wallet imported from mint message:*\n\`${walletAddress}\``;
    } else {
      const existing = getWallet(userId);
      if (existing) {
        reply += `\n\n💼 *Wallet on file:*\n\`${existing.address}\``;
      }
    }

    return bot.sendMessage(msg.chat.id, reply, {
      parse_mode: "Markdown",
      disable_web_page_preview: true,
    });
  });

  // ── /track [address] [chain] ──────────────────────────────────────────
  bot.onText(/\/track(.*)/, async (msg, match) => {
    const userId = String(msg.from.id);
    const chatId = msg.chat.id;
    const parts = match[1].trim().split(/\s+/);
    const address = parts[0];
    const chain = (parts[1] || "eth").toLowerCase();

    if (!address || !isValidEVMAddress(address)) {
      return bot.sendMessage(
        chatId,
        `❌ Usage: \`/track 0xAddress chain\`\nChains: ${SUPPORTED_CHAINS.join(", ")}\nExample: \`/track 0xABC... eth\``,
        { parse_mode: "Markdown" }
      );
    }

    if (!SUPPORTED_CHAINS.includes(chain)) {
      return bot.sendMessage(
        chatId,
        `❌ Unknown chain. Supported: ${SUPPORTED_CHAINS.join(", ")}`,
        { parse_mode: "Markdown" }
      );
    }

    userChatMap.set(userId, chatId);

    trackWallet(address, [chain], (txMsg) => {
      bot.sendMessage(chatId, txMsg, {
        parse_mode: "Markdown",
        disable_web_page_preview: true,
      });
    });

    await bot.sendMessage(
      chatId,
      `🔍 *Tracking started!*\n\n` +
      `💼 Address: \`${address}\`\n` +
      `🔗 Chain: *${chain.toUpperCase()}*\n\n` +
      `I'll alert you here when a new transaction is detected (checks every 30s).\nUse \`/untrack ${address}\` to stop.`,
      { parse_mode: "Markdown" }
    );
  });

  // ── /untrack [address] ────────────────────────────────────────────────
  bot.onText(/\/untrack(.*)/, (msg, match) => {
    const address = match[1].trim();
    if (!address) {
      return bot.sendMessage(msg.chat.id, `Usage: \`/untrack 0xAddress\``, { parse_mode: "Markdown" });
    }
    untrackWallet(address);
    bot.sendMessage(msg.chat.id, `✅ Stopped tracking \`${address}\``, { parse_mode: "Markdown" });
  });

  // ── /txns [address] [chain] ───────────────────────────────────────────
  bot.onText(/\/txns(.*)/, async (msg, match) => {
    const parts = match[1].trim().split(/\s+/);
    const address = parts[0];
    const chain = (parts[1] || "eth").toLowerCase();

    if (!address || !isValidEVMAddress(address)) {
      return bot.sendMessage(msg.chat.id, `Usage: \`/txns 0xAddress [chain]\``, { parse_mode: "Markdown" });
    }

    await bot.sendChatAction(msg.chat.id, "typing");
    const txns = await getRecentTxns(address, chain);

    if (!txns || txns.length === 0) {
      return bot.sendMessage(msg.chat.id, `No recent transactions found for that address on ${chain.toUpperCase()}.`);
    }

    const messages = txns.slice(0, 3).map((tx) => formatTx(tx, chain));
    for (const m of messages) {
      await bot.sendMessage(msg.chat.id, m, { parse_mode: "Markdown", disable_web_page_preview: true });
    }
  });

  // ── /wallets (admin only) ─────────────────────────────────────────────
  bot.onText(/\/wallets/, (msg) => {
    const userId = String(msg.from.id);
    if (!isAdmin(userId)) {
      return bot.sendMessage(msg.chat.id, "🔒 Admin only.");
    }
    const all = getAllWallets();
    if (all.length === 0) return bot.sendMessage(msg.chat.id, "No wallets collected yet.");

    const lines = all.map((w) => `@${w.username}: \`${w.address}\``).join("\n");
    bot.sendMessage(msg.chat.id, `*Collected Wallets (${all.length})*\n\n${lines}`, { parse_mode: "Markdown" });
  });

  // ── /export (admin only) ──────────────────────────────────────────────
  bot.onText(/\/export/, async (msg) => {
    const userId = String(msg.from.id);
    if (!isAdmin(userId)) return bot.sendMessage(msg.chat.id, "🔒 Admin only.");

    const csv = exportCSV();
    if (!csv) return bot.sendMessage(msg.chat.id, "No wallets to export.");

    await bot.sendDocument(msg.chat.id, Buffer.from(csv), {}, {
      filename: `jerry-wallets-${Date.now()}.csv`,
      contentType: "text/csv",
    });
  });

  // ── /clear ────────────────────────────────────────────────────────────
  bot.onText(/\/clear/, (msg) => {
    clearHistory(String(msg.from.id));
    bot.sendMessage(msg.chat.id, "🧹 Conversation cleared.");
  });

  // ── All regular messages ──────────────────────────────────────────────
  bot.on("message", async (msg) => {
    if (!msg.text || msg.text.startsWith("/")) return;

    const userId = String(msg.from.id);
    const username = msg.from.username || msg.from.first_name || userId;
    const chatId = msg.chat.id;

    // Stopped check
    if (stoppedUsers.has(userId)) return;

    // Rate limit check
    if (isRateLimited(userId)) {
      return bot.sendMessage(chatId, "⏳ Slow down — too many messages. Try again in a minute.");
    }

    const text = sanitizeInput(msg.text);

    // Scam detection
    if (looksLikeScam(text)) {
      return bot.sendMessage(
        chatId,
        `🚨 *Scam Alert!*\n\nThis message contains patterns commonly used in phishing/scam attempts.\n\n` +
        `⚠️ Never connect your wallet to unknown sites or click unsolicited links.`,
        { parse_mode: "Markdown" }
      );
    }

    // Auto mint detection
    const mintLinks = detectMintLink(text);
    if (mintLinks) {
      let reply = formatMintAlert(mintLinks);
      const importAddress = extractWalletForMintImport(text);
      if (importAddress) {
        collectWallet(userId, username, importAddress, "telegram");
        reply += `\n\n✅ *Wallet imported from mint message:*\n\`${importAddress}\``;
      }

      return bot.sendMessage(chatId, reply, {
        parse_mode: "Markdown",
        disable_web_page_preview: true,
      });
    }

    // AI chat
    await bot.sendChatAction(chatId, "typing");
    const reply = await askClaude(userId, text);
    await bot.sendMessage(chatId, reply, { parse_mode: "Markdown" });
  });

  bot.on("polling_error", (err) => console.error("Telegram error:", err.message));
  return bot;
}
