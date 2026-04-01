import { GoogleGenerativeAI } from "@google/generative-ai";
import { SYSTEM_PROMPT } from "./systemPrompt.js";

const conversations = new Map();
const MAX_HISTORY = 10;

function getGeminiModel() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const genAI = new GoogleGenerativeAI(apiKey);
  return genAI.getGenerativeModel({
    model: process.env.GEMINI_MODEL || "gemini-1.5-flash",
    systemInstruction: SYSTEM_PROMPT,
  });
}

function toGeminiHistory(history) {
  return history.map((entry) => ({
    role: entry.role === "assistant" ? "model" : "user",
    parts: [{ text: entry.content }],
  }));
}

export function getHistory(userId) {
  if (!conversations.has(userId)) conversations.set(userId, []);
  return conversations.get(userId);
}

export function clearHistory(userId) {
  conversations.set(userId, []);
}

export async function askClaude(userId, userMessage) {
  const model = getGeminiModel();
  if (!model) {
    return "⚠️ GEMINI_API_KEY missing. Add it in .env to enable AI chat.";
  }

  const history = getHistory(userId);
  history.push({ role: "user", content: userMessage });
  if (history.length > MAX_HISTORY * 2) {
    history.splice(0, history.length - MAX_HISTORY * 2);
  }

  try {
    const previousTurns = history.slice(0, -1);
    const chat = model.startChat({
      history: toGeminiHistory(previousTurns),
      generationConfig: {
        maxOutputTokens: 1024,
      },
    });

    const result = await chat.sendMessage(userMessage);
    const response = await result.response;
    const reply = response.text();

    history.push({ role: "assistant", content: reply });
    return reply;
  } catch (err) {
    console.error("Gemini API error:", err);
    return "⚠️ Jerry hit a glitch. Try again in a sec.";
  }
}
