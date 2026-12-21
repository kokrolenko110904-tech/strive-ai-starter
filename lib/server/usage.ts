import { createClient } from "@supabase/supabase-js";

export const FREE_MESSAGE_LIMIT = 15;
export const FREE_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

export type Usage = {
  used: number;
  windowStartedAt: number | null;
};

export type Reservation = Usage & {
  allowed: boolean;
};

function formatSupabaseError(operation: string, error: { code?: string; message: string }) {
  const code = error.code ? ` (${error.code})` : "";
  return `Supabase ${operation} failed${code}: ${error.message}`;
}

function createAdminClient() {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error("Supabase server credentials are not configured.");
  }

  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function parseUsageRow(value: unknown): Usage {
  if (!value || typeof value !== "object") throw new Error("Invalid usage record.");
  const row = value as Record<string, unknown>;
  const used = row.used;
  const startedAt = row.window_started_at;

  if (!Number.isInteger(used) || (used as number) < 0 || (used as number) > FREE_MESSAGE_LIMIT) {
    throw new Error("Invalid usage count.");
  }
  if (startedAt === null) return { used: 0, windowStartedAt: null };
  if (typeof startedAt !== "string") throw new Error("Invalid usage window.");

  const windowStartedAt = Date.parse(startedAt);
  if (!Number.isFinite(windowStartedAt)) throw new Error("Invalid usage window.");
  if (Date.now() - windowStartedAt >= FREE_WINDOW_MS) return { used: 0, windowStartedAt: null };

  return { used: used as number, windowStartedAt };
}

export async function getUsage(telegramUserId: string): Promise<Usage> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("strive_ai_usage")
    .select("used, window_started_at")
    .eq("telegram_user_id", telegramUserId)
    .maybeSingle();

  if (error) throw new Error(formatSupabaseError("usage lookup", error));
  return data ? parseUsageRow(data) : { used: 0, windowStartedAt: null };
}

export async function reserveAnswer(telegramUserId: string): Promise<Reservation> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("reserve_strive_ai_answer", {
    p_telegram_user_id: telegramUserId
  });

  if (error) throw new Error(formatSupabaseError("reserve RPC", error));
  if (!Array.isArray(data) || data.length !== 1) throw new Error("Supabase reserve RPC returned an unexpected result.");

  const row = data[0] as Record<string, unknown>;
  const allowed = row.allowed;
  if (typeof allowed !== "boolean") throw new Error("Invalid reservation result.");

  const usage = parseUsageRow({
    used: row.used,
    window_started_at: row.window_started_at
  });
  return { ...usage, allowed };
}

export async function releaseAnswer(telegramUserId: string): Promise<void> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("release_strive_ai_answer", {
    p_telegram_user_id: telegramUserId
  });
  if (error) throw new Error(formatSupabaseError("release RPC", error));
  if (data !== true) throw new Error("Supabase release RPC returned an unexpected result.");
}
