const { createHash } = require("node:crypto");
const { loadEnvConfig } = require("@next/env");

loadEnvConfig(process.cwd());

const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
const appUrl = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://strive-ai-starter.vercel.app").replace(/\/+$/, "");

if (!botToken) {
  console.error("TELEGRAM_BOT_TOKEN is missing from .env.local.");
  process.exit(1);
}

if (new URL(appUrl).protocol !== "https:") {
  console.error("NEXT_PUBLIC_APP_URL must use HTTPS.");
  process.exit(1);
}

const webhookUrl = `${appUrl}/api/telegram/webhook`;
const secretToken = createHash("sha256").update(botToken).digest("hex");

async function registerWebhook() {
  const response = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: secretToken,
      allowed_updates: ["message"]
    })
  });
  const result = await response.json();

  if (!response.ok || !result.ok) {
    throw new Error(`Telegram setWebhook failed with status ${result.error_code ?? response.status}.`);
  }

  console.log(`Telegram webhook registered at ${webhookUrl}`);
}

registerWebhook().catch((error) => {
  console.error(error instanceof Error ? error.message : "Telegram webhook registration failed.");
  process.exitCode = 1;
});
