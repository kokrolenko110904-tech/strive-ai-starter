import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  const configuration = {
    nanoGPT: Boolean(process.env.NANOGPT_API_KEY?.trim() && process.env.NANOGPT_MODEL_ID?.trim()),
    telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    supabase: Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  };

  return NextResponse.json({
    status: "ok",
    configuration
  }, {
    headers: { "Cache-Control": "no-store" }
  });
}
