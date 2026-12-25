import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createStarsOrder, getStarsPackage } from "../../../../../lib/server/stars";
import { verifyTelegramInitData } from "../../../../../lib/server/telegram-init-data";

export const runtime = "nodejs";

type TelegramApiResponse = {
  ok?: boolean;
  result?: unknown;
  error_code?: number;
};

export async function POST(request: Request) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const plan = getStarsPackage();
  if (!botToken || !plan) {
    return NextResponse.json({ error: "Оплата Stars ещё не настроена." }, { status: 503 });
  }

  const authorization = request.headers.get("authorization") ?? "";
  const initData = authorization.startsWith("tma ") ? authorization.slice(4) : "";
  const telegramUserId = verifyTelegramInitData(initData, botToken);
  if (!telegramUserId) {
    return NextResponse.json({ error: "Открой STRIVE AI через Telegram и попробуй снова." }, { status: 401 });
  }

  const orderId = randomUUID();
  const response = await fetch(`https://api.telegram.org/bot${botToken}/createInvoiceLink`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Ответы STRIVE AI",
      description: `Пакет из ${plan.credits} AI-ответов`,
      payload: orderId,
      provider_token: "",
      currency: "XTR",
      prices: [{ label: `${plan.credits} AI-ответов`, amount: plan.amount }]
    })
  });

  let result: TelegramApiResponse;
  try {
    result = await response.json() as TelegramApiResponse;
  } catch {
    console.error("Telegram createInvoiceLink returned invalid JSON.");
    return NextResponse.json({ error: "Не удалось создать счёт. Попробуй позже." }, { status: 502 });
  }
  if (!response.ok || !result.ok || typeof result.result !== "string" || !result.result.startsWith("https://")) {
    console.error("Telegram createInvoiceLink failed.", { status: result.error_code ?? response.status });
    return NextResponse.json({ error: "Не удалось создать счёт. Попробуй позже." }, { status: 502 });
  }

  try {
    await createStarsOrder({
      orderId,
      telegramUserId,
      amount: plan.amount,
      credits: plan.credits
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Unable to persist Stars invoice order: ${detail}`);
    return NextResponse.json({ error: "Не удалось сохранить счёт. Попробуй позже." }, { status: 503 });
  }

  return NextResponse.json({
    invoiceUrl: result.result,
    amount: plan.amount,
    credits: plan.credits
  }, {
    headers: { "Cache-Control": "no-store" }
  });
}
