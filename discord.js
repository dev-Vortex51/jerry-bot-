import { Client, GatewayIntentBits, Events, Partials } from "discord.js";
import { askClaude, clearHistory } from "./claude.js";
import { collectWallet, getWallet, getAllWallets, exportCSV } from "./walletStore.js";
import { trackWallet, untrackWallet, getRecentTxns, formatTx, SUPPORTED_CHAINS } from "./tracker.js";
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

const stoppedUsers = new Set();

function envFlag(name, defaultValue = false) {
  const raw = (process.env[name] || "").trim().toLowerCase();
  if (!raw) return defaultValue;
  return ["1", "true", "yes", "on"].includes(raw);
}

// Convert Markdown bold (**text**) to Discord bold (**text**) — same syntax, fine
// Convert backtick code — same in Discord too ✓

export function startDiscordBot() {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) {
    console.warn("⚠️  DISCORD_BOT_TOKEN not set — Discord bot disabled.");
    return;
  }

  const enableMessageContent = envFlag("DISCORD_ENABLE_MESSAGE_CONTENT_INTENT", false);
  const intents = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
  ];
  if (enableMessageContent) {
    intents.push(GatewayIntentBits.MessageContent);
  }

  const client = new Client({
    intents,
    partials: [Partials.Channel],
  });

  if (!enableMessageContent) {
    console.warn(
      "⚠️  Discord Message Content intent is OFF. In servers, use @mention to talk to Jerry. " +
      "Set DISCORD_ENABLE_MESSAGE_CONTENT_INTENT=true and enable it in Discord Developer Portal for !jerry prefix commands."
    );
  }

  client.on(Events.Error, (error) => {
    console.error("Discord client error:", error?.message || error);
  });

  client.on(Events.ShardError, (error, shardId) => {
    console.error(`Discord shard ${shardId} error:`, error?.message || error);
  });

  client.once(Events.ClientReady, (c) => {
    console.log(`✅ Discord bot live: ${c.user.tag}`);
  });

  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;

    const content = (message.content || "").trim();
    const userId = message.author.id;
    const username = message.author.username;
    const isMentioned = message.mentions.has(client.user);
    const isDM = !message.guild;
    const isCmd = content.startsWith("!jerry");

    if (!isMentioned && !isDM && !isCmd) {
      const sanitizedGeneral = sanitizeInput(content);

      if (looksLikeScam(sanitizedGeneral)) {
        return message.reply(
          `🚨 **Scam Alert!**\nThis message matches known phishing patterns.\n\n⚠️ Never connect your wallet to unknown sites.`
        );
      }

      const mintLinks = detectMintLink(sanitizedGeneral);
      if (mintLinks) {
        let reply = formatMintAlert(mintLinks);
        const importAddress = extractWalletForMintImport(sanitizedGeneral);
        if (importAddress) {
          collectWallet(userId, username, importAddress, "discord");
          reply += `\n\n✅ **Wallet imported from mint message:**\n\`${importAddress}\``;
        }
        return message.reply(reply);
      }

      return;
    }

    // Strip prefix/mention
    let text = content
      .replace(`<@${client.user.id}>`, "")
      .replace(`<@!${client.user.id}>`, "")
      .replace(/^!jerry\s*/i, "")
      .trim();

    // ── /start equivalent ──────────────────────────────────────────────
    if (text === "start" || text === "hello" || text === "") {
      stoppedUsers.delete(userId);
      return message.reply(
        `👋 Hey! I'm **Jerry** — your Web3 assistant for the TMM community.\n\n` +
        `**Commands:**\n` +
        `\`!jerry collect 0xAddress\` — Submit wallet\n` +
        `\`!jerry mint <url> [wallet]\` — Analyze mint link\n` +
        `\`!jerry track 0xAddress eth\` — Track transactions\n` +
        `\`!jerry txns 0xAddress eth\` — Recent transactions\n` +
        `\`!jerry untrack 0xAddress\` — Stop tracking\n` +
        `\`!jerry mywallet\` — Your wallet on file\n` +
        `\`!jerry stop\` — Pause Jerry\n` +
        `\`!jerry help\` — Full list\n\n` +
        `Drop a mint link anytime and I'll auto-detect it 🧁`
      );
    }

    // ── stop ──────────────────────────────────────────────────────────
    if (text === "stop") {
      stoppedUsers.add(userId);
      return message.reply("⏹ Jerry paused. Say `!jerry start` to wake me up.");
    }

    // Stopped check
    if (stoppedUsers.has(userId)) return;

    // Rate limit
    if (isRateLimited(userId)) {
      return message.reply("⏳ Too many messages — try again in a minute.");
    }

    // ── help ──────────────────────────────────────────────────────────
    if (text === "help") {
      return message.reply(
        `**Jerry — Command List** 🤖\n\n` +
        `\`!jerry start\` — Start Jerry\n` +
        `\`!jerry stop\` — Pause Jerry\n` +
        `\`!jerry collect 0xAddress\` — Submit your wallet\n` +
        `\`!jerry mint <url> [wallet]\` — Analyze mint link\n` +
        `\`!jerry mywallet\` — View your wallet\n` +
        `\`!jerry track 0xAddr chain\` — Track wallet\n` +
        `\`!jerry untrack 0xAddr\` — Stop tracking\n` +
        `\`!jerry txns 0xAddr chain\` — Recent txns\n` +
        `  Chains: ${SUPPORTED_CHAINS.join(", ")}\n` +
        `\`!jerry clear\` — Reset conversation\n\n` +
        `**Admin only:**\n` +
        `\`!jerry wallets\` — List all collected wallets\n` +
        `\`!jerry export\` — Export CSV\n\n` +
        `Or just mention me / DM me to chat. 🔥`
      );
    }

    // ── collect ───────────────────────────────────────────────────────
    if (text.startsWith("collect")) {
      const address = text.replace("collect", "").trim();
      if (!address) {
        return message.reply("Usage: `!jerry collect 0xYourWalletAddress`");
      }
      if (!isValidEVMAddress(address)) {
        return message.reply("❌ Invalid EVM address. Must start with `0x` and be 42 characters.");
      }
      collectWallet(userId, username, address, "discord");
      return message.reply(
        `✅ Wallet collected!\n**User:** ${username}\n**Address:** \`${address}\``
      );
    }

    // ── mint ──────────────────────────────────────────────────────────
    if (text.startsWith("mint")) {
      const input = text.replace(/^mint\b/i, "").trim();
      if (!input) {
        return message.reply(
          "Usage: `!jerry mint https://mint.fun/drop` or `!jerry mint https://mint.fun/drop wallet 0xYourWallet`"
        );
      }

      const sanitizedMint = sanitizeInput(input);
      const mintLinks = detectMintLink(sanitizedMint);
      if (!mintLinks) {
        return message.reply("❌ I couldn't find a mint URL in that message.");
      }

      let reply = formatMintAlert(mintLinks);
      const walletAddress = extractEVMAddress(sanitizedMint);
      if (walletAddress) {
        collectWallet(userId, username, walletAddress, "discord");
        reply += `\n\n✅ **Wallet imported from mint message:**\n\`${walletAddress}\``;
      } else {
        const existing = getWallet(userId);
        if (existing) {
          reply += `\n\n💼 **Wallet on file:**\n\`${existing.address}\``;
        }
      }

      return message.reply(reply);
    }

    // ── mywallet ──────────────────────────────────────────────────────
    if (text === "mywallet") {
      const entry = getWallet(userId);
      if (!entry) return message.reply("No wallet on file. Use: `!jerry collect 0xAddress`");
      return message.reply(
        `**Your Wallet:**\n\`${entry.address}\`\nSubmitted: ${new Date(entry.collectedAt).toDateString()}`
      );
    }

    // ── track ─────────────────────────────────────────────────────────
    if (text.startsWith("track ")) {
      const parts = text.replace("track ", "").trim().split(/\s+/);
      const address = parts[0];
      const chain = (parts[1] || "eth").toLowerCase();

      if (!isValidEVMAddress(address)) {
        return message.reply(`❌ Invalid address.\nUsage: \`!jerry track 0xAddr chain\`\nChains: ${SUPPORTED_CHAINS.join(", ")}`);
      }
      if (!SUPPORTED_CHAINS.includes(chain)) {
        return message.reply(`❌ Unknown chain. Options: ${SUPPORTED_CHAINS.join(", ")}`);
      }

      trackWallet(address, [chain], (txMsg) => {
        message.channel.send(txMsg);
      });

      return message.reply(
        `🔍 **Tracking started!**\n**Address:** \`${address}\`\n**Chain:** ${chain.toUpperCase()}\n\nI'll post here on new transactions. Use \`!jerry untrack ${address}\` to stop.`
      );
    }

    // ── untrack ───────────────────────────────────────────────────────
    if (text.startsWith("untrack ")) {
      const address = text.replace("untrack ", "").trim();
      untrackWallet(address);
      return message.reply(`✅ Stopped tracking \`${address}\``);
    }

    // ── txns ──────────────────────────────────────────────────────────
    if (text.startsWith("txns ")) {
      const parts = text.replace("txns ", "").trim().split(/\s+/);
      const address = parts[0];
      const chain = (parts[1] || "eth").toLowerCase();

      if (!isValidEVMAddress(address)) {
        return message.reply("Usage: `!jerry txns 0xAddress [chain]`");
      }

      await message.channel.sendTyping();
      const txns = await getRecentTxns(address, chain);

      if (!txns || txns.length === 0) {
        return message.reply(`No recent transactions on ${chain.toUpperCase()} for that address.`);
      }

      for (const tx of txns.slice(0, 3)) {
        await message.channel.send(formatTx(tx, chain));
      }
      return;
    }

    // ── wallets (admin) ───────────────────────────────────────────────
    if (text === "wallets") {
      if (!isAdmin(userId)) return message.reply("🔒 Admin only.");
      const all = getAllWallets();
      if (all.length === 0) return message.reply("No wallets yet.");
      const lines = all.map((w) => `${w.username}: \`${w.address}\``).join("\n");
      return message.reply(`**Collected Wallets (${all.length}):**\n${lines}`);
    }

    // ── export (admin) ────────────────────────────────────────────────
    if (text === "export") {
      if (!isAdmin(userId)) return message.reply("🔒 Admin only.");
      const csv = exportCSV();
      if (!csv) return message.reply("No wallets to export.");
      const { AttachmentBuilder } = await import("discord.js");
      const attachment = new AttachmentBuilder(Buffer.from(csv), { name: `jerry-wallets-${Date.now()}.csv` });
      return message.reply({ content: "📎 Here's your wallet export:", files: [attachment] });
    }

    // ── clear ─────────────────────────────────────────────────────────
    if (text === "clear") {
      clearHistory(userId);
      return message.reply("🧹 Conversation cleared.");
    }

    // ── Scam / Mint detection on general messages ─────────────────────
    const sanitized = sanitizeInput(text);

    if (looksLikeScam(sanitized)) {
      return message.reply(
        `🚨 **Scam Alert!**\nThis message matches known phishing patterns.\n\n⚠️ Never connect your wallet to unknown sites.`
      );
    }

    const mintLinks = detectMintLink(sanitized);
    if (mintLinks) {
      let reply = formatMintAlert(mintLinks);
      const importAddress = extractWalletForMintImport(sanitized);
      if (importAddress) {
        collectWallet(userId, username, importAddress, "discord");
        reply += `\n\n✅ **Wallet imported from mint message:**\n\`${importAddress}\``;
      }

      return message.reply(reply);
    }

    // ── AI Chat fallback ──────────────────────────────────────────────
    await message.channel.sendTyping();
    const reply = await askClaude(userId, sanitized);

    // Discord 2000 char limit
    if (reply.length <= 2000) {
      await message.reply(reply);
    } else {
      const chunks = reply.match(/.{1,1900}/gs) || [reply];
      for (const chunk of chunks) await message.channel.send(chunk);
    }
  });

  client.login(token).catch((err) => {
    const msg = err?.message || String(err);
    if (/disallowed intents/i.test(msg)) {
      console.error(
        "❌ Discord login failed: disallowed intents. " +
        "Either set DISCORD_ENABLE_MESSAGE_CONTENT_INTENT=false or enable Message Content Intent in Discord Developer Portal > Bot > Privileged Gateway Intents."
      );
      return;
    }
    console.error("❌ Discord login failed:", msg);
  });
  return client;
}
