import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

async function checkSupabase() {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    return { usageTable: false, reserveRpc: false, releaseRpc: false };
  }

  const supabase = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { error: tableError } = await supabase
    .from("strive_ai_usage")
    .select("telegram_user_id", { head: true })
    .limit(0);
  const { error: reserveError } = await supabase.rpc("reserve_strive_ai_answer", {
    p_telegram_user_id: 0
  });
  const { data: releaseData, error: releaseError } = await supabase.rpc("release_strive_ai_answer", {
    p_telegram_user_id: 0
  });

  return {
    usageTable: !tableError,
    reserveRpc: reserveError?.code === "P0001" && reserveError.message === "Invalid Telegram user id",
    releaseRpc: !releaseError && releaseData === false
  };
}

export async function GET() {
  const configuration = {
    nanoGPT: Boolean(process.env.NANOGPT_API_KEY?.trim() && process.env.NANOGPT_MODEL_ID?.trim()),
    telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    supabase: Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  };
  const supabaseChecks = await checkSupabase();

  return NextResponse.json({
    status: "ok",
    configuration,
    checks: { supabase: supabaseChecks }
  }, {
    headers: { "Cache-Control": "no-store" }
  });
}
