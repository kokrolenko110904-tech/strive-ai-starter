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

  const token = process.env.CRYPTO_PAY_TOKEN?.trim() || "709343:AAjJWdXdGwMFDY2kGZMwj4qyNczgqLMcWG0";
  if (!token) {
    return NextResponse.json({ error: "Token is missing" }, { status: 500 });
  }

  let baseUrl = "https://pay.crypt.bot/api/createInvoice";
  if (token.startsWith("test_") || process.env.CRYPTO_PAY_TESTNET === "true") {
    baseUrl = "https://testnet-pay.crypt.bot/api/createInvoice";
  }

  let response;
  try {
    response = await fetch(baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Crypto-Pay-API-Token": token
      },
      body: JSON.stringify({
        asset: "USDT",
        amount: String(pkg.amount),
        payload: JSON.stringify({ telegramUserId, credits: pkg.credits })
      })
    });
  } catch (err) {
    console.error("Fetch exception:", err);
    return NextResponse.json({ error: "Network error" }, { status: 502 });
  }
  
  const data = await response.json();
  if (!data.ok) {
    // Авто-фоллбэк: если mainnet не сработал, пробуем testnet и наоборот
    const fallbackUrl = baseUrl.includes("testnet") 
      ? "https://pay.crypt.bot/api/createInvoice" 
      : "https://testnet-pay.crypt.bot/api/createInvoice";
    
    try {
      const fbResponse = await fetch(fallbackUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Crypto-Pay-API-Token": token
        },
        body: JSON.stringify({
          asset: "USDT",
          amount: String(pkg.amount),
          payload: JSON.stringify({ telegramUserId, credits: pkg.credits })
        })
      });
      const fbData = await fbResponse.json();
      if (fbData.ok) {
        await createCryptoOrder({
          orderId: fbData.result.invoice_id,
          telegramUserId,
          credits: pkg.credits,
          amount: pkg.amount
        });
        return NextResponse.json({ invoiceUrl: fbData.result.pay_url });
      }
    } catch {}

    console.error("CryptoPay API Error:", JSON.stringify(data));
    return NextResponse.json({ error: data.error?.message || "Failed to create invoice" }, { status: 502 });
  }

  await createCryptoOrder({
    orderId: data.result.invoice_id,
    telegramUserId,
    credits: pkg.credits,
    amount: pkg.amount
  });

  return NextResponse.json({ invoiceUrl: data.result.pay_url });
}
