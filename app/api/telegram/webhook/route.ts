import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { FREE_MESSAGE_LIMIT, FREE_WINDOW_MS, getUsage } from "../../../../lib/server/usage";

export const runtime = "nodejs";

type TelegramMessage = {
  chatId: number;
  chatType: string;
  userId: number;
  firstName?: string;
  text: string;
};

type TelegramReplyMarkup = {
  keyboard: Array<Array<{ text: string }>>;
  resize_keyboard: true;
  is_persistent: true;
};

type TelegramInlineKeyboardMarkup = {
  inline_keyboard: Array<Array<{ text: string; url: string }>>;
};

function getMessage(update: unknown): TelegramMessage | null {
  if (!update || typeof update !== "object" || Array.isArray(update)) return null;
  const message = (update as Record<string, unknown>).message;
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;

  const fields = message as Record<string, unknown>;
  const chat = fields.chat;
  const from = fields.from;
  if (!chat || typeof chat !== "object" || Array.isArray(chat)) return null;
  if (!from || typeof from !== "object" || Array.isArray(from)) return null;

  const chatFields = chat as Record<string, unknown>;
  const userFields = from as Record<string, unknown>;
  if (!Number.isSafeInteger(chatFields.id) || !Number.isSafeInteger(userFields.id)) return null;
  if (typeof chatFields.type !== "string") return null;

  return {
    chatId: chatFields.id as number,
    chatType: chatFields.type,
    userId: userFields.id as number,
    firstName: typeof userFields.first_name === "string" ? userFields.first_name : undefined,
    text: typeof fields.text === "string" ? fields.text.trim() : ""
  };
}

function hasValidWebhookSecret(request: Request, botToken: string) {
  const provided = request.headers.get("x-telegram-bot-api-secret-token");
  const expected = createHash("sha256").update(botToken).digest("hex");
  if (!provided || provided.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

function getProfileKeyboard(): TelegramReplyMarkup {
  return {
    keyboard: [[{ text: "Мой профиль" }]],
    resize_keyboard: true,
    is_persistent: true
  };
}

function getLaunchKeyboard(): TelegramInlineKeyboardMarkup {
  const configuredUsername = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  const botUsername = configuredUsername && /^[A-Za-z0-9_]{5,32}$/.test(configuredUsername)
    ? configuredUsername
    : "STRIVES_bot";

  return {
    inline_keyboard: [[{
      text: "Открыть STRIVE AI",
      url: `https://t.me/${botUsername}?startapp`
    }]]
  };
}

async function sendTelegramMessage(
  botToken: string,
  chatId: number,
  text: string,
  replyMarkup: TelegramReplyMarkup | TelegramInlineKeyboardMarkup = getProfileKeyboard()
) {
  const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      reply_markup: replyMarkup
    })
  });
  const result = await response.json() as { ok?: boolean; error_code?: number };
  if (!response.ok || !result.ok) {
    throw new Error(`Telegram sendMessage failed with status ${result.error_code ?? response.status}.`);
  }
}

function formatProfile(used: number, windowStartedAt: number | null) {
  const remaining = Math.max(0, FREE_MESSAGE_LIMIT - used);
  const resetDays = windowStartedAt === null
    ? null
    : Math.max(0, Math.ceil((windowStartedAt + FREE_WINDOW_MS - Date.now()) / (24 * 60 * 60 * 1000)));

  return [
    "Мой профиль STRIVE AI",
    "План: Бесплатный",
    `Ответы за 21 день: ${used} / ${FREE_MESSAGE_LIMIT}`,
    `Осталось ответов: ${remaining}`,
    `Обновление лимита: ${resetDays === null ? "после первого ответа" : `через ${resetDays} дн.`}`,
    "История чатов хранится на этом устройстве."
  ].join("\n");
}

export async function POST(request: Request) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    console.error("Telegram webhook is missing TELEGRAM_BOT_TOKEN.");
    return NextResponse.json({ error: "Webhook is not configured." }, { status: 503 });
  }
  if (!hasValidWebhookSecret(request, botToken)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 64 * 1024) {
    return new NextResponse("Payload too large", { status: 413 });
  }

  let update: unknown;
  try {
    update = await request.json();
  } catch {
    return new NextResponse("Invalid JSON", { status: 400 });
  }

  const message = getMessage(update);
  if (!message || message.chatType !== "private" || message.userId <= 0 || !message.text) {
    return NextResponse.json({ ok: true });
  }

  try {
    if (/^\/start(?:@\w+)?(?:\s|$)/i.test(message.text)) {
      const name = message.firstName?.replace(/[\r\n]/g, " ").trim().slice(0, 64);
      const greeting = name
        ? `Привет, ${name}! Ты вошёл в STRIVE AI через Telegram. Нажми кнопку ниже, чтобы начать чат.`
        : "Привет! Ты вошёл в STRIVE AI через Telegram. Нажми кнопку ниже, чтобы начать чат.";
      await sendTelegramMessage(botToken, message.chatId, greeting, getLaunchKeyboard());
      await sendTelegramMessage(botToken, message.chatId, "Кнопка «Мой профиль» доступна внизу.");
      return NextResponse.json({ ok: true });
    }

    if (message.text.toLocaleLowerCase("ru-RU") === "мой профиль" || /^\/profile(?:@\w+)?$/i.test(message.text)) {
      try {
        const usage = await getUsage(String(message.userId));
        await sendTelegramMessage(botToken, message.chatId, formatProfile(usage.used, usage.windowStartedAt));
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        console.error(`Telegram profile quota lookup failed: ${detail}`);
        await sendTelegramMessage(botToken, message.chatId, "Не удалось загрузить лимит. Попробуй открыть профиль ещё раз позже.");
      }
      return NextResponse.json({ ok: true });
    }

    await sendTelegramMessage(
      botToken,
      message.chatId,
      "Я отвечаю в Mini App. Открой STRIVE AI кнопкой ниже, а здесь можно проверить лимит через «Мой профиль»."
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Telegram webhook failed: ${detail}`);
    return NextResponse.json({ error: "Telegram webhook failed." }, { status: 502 });
  }
}
