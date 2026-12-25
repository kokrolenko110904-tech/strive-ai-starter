import { NextResponse } from "next/server";
import { getStarsPackage } from "../../../../../lib/server/stars";

export const runtime = "nodejs";

export async function GET() {
  const plan = getStarsPackage();
  return NextResponse.json({
    enabled: Boolean(plan && process.env.TELEGRAM_BOT_TOKEN?.trim()),
    ...(plan ? { amount: plan.amount, credits: plan.credits } : {})
  }, {
    headers: { "Cache-Control": "no-store" }
  });
}
