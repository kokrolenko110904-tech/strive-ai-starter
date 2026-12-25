import { NextResponse } from "next/server";
import { completeCryptoOrder } from "../../../../../lib/server/crypto";

export async function POST(request: Request) {
  const update = await request.json();
  if (update.update_type !== "invoice_paid") return NextResponse.json({ ok: true });

  const invoice = update.payload;
  const order = await completeCryptoOrder(invoice.invoice_id);
  
  if (order) {
    console.log(`Payment confirmed for user ${order.telegramUserId}: +${order.credits} credits`);
  }

  return NextResponse.json({ ok: true });
}
