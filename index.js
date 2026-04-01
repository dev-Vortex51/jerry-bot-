import "dotenv/config";
import { startTelegramBot } from "./telegram.js";
import { startDiscordBot } from "./discord.js";

console.log("🤖 Jerry Bot starting up...\n");
startTelegramBot();
startDiscordBot();
