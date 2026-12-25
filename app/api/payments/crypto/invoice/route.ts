import { NextResponse } from "next/server";
import { PACKAGES, createCryptoOrder } from "../../../../../lib/server/crypto";
import { verifyTelegramInitData } from "../../../../../lib/server/telegram-init-data";

export async function POST(request: Request) {
  const { packageId } = await request.json();
  const pkg = PACKAGES.find(p => p.id === packageId);
  if (!pkg) return NextResponse.json({ error: "Invalid package" }, { status: 400 });

  const authorization = request.headers.get("authorization") ?? "";
  const telegramUserId = verifyTelegramInitData(authorization.replace("tma ", ""), process.env.TELEGRAM_BOT_TOKEN!);
  if (!telegramUserId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const response = await fetch("https://pay.crypt.bot/api/createInvoice", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Crypto-Pay-API-Token": process.env.CRYPTO_PAY_TOKEN!
    },
    body: JSON.stringify({
      asset: "USDT",
      amount: String(pkg.amount),
      payload: JSON.stringify({ telegramUserId, credits: pkg.credits })
    })
  });
  const data = await response.json();
  if (!data.ok) return NextResponse.json({ error: "Failed to create invoice" }, { status: 502 });

  await createCryptoOrder({
    orderId: data.result.invoice_id,
    telegramUserId,
    credits: pkg.credits,
    amount: pkg.amount
  });

  return NextResponse.json({ invoiceUrl: data.result.pay_url });
}
