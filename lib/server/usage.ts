import { createClient } from "@supabase/supabase-js";

export const FREE_MESSAGE_LIMIT = 15;
export const FREE_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

export type Usage = {
  used: number;
  windowStartedAt: number | null;
  paidCredits: number;
};

export type Reservation = Usage & {
  allowed: boolean;
  reservationId: string | null;
  source: "free" | "paid" | "none";
};

function formatSupabaseError(operation: string, error: { code?: string; message: string }) {
  const code = error.code ? ` (${error.code})` : "";
  return `Supabase ${operation} failed${code}: ${error.message}`;
}

export function createAdminClient() {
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
  if (startedAt === null) return { used: 0, windowStartedAt: null, paidCredits: 0 };
  if (typeof startedAt !== "string") throw new Error("Invalid usage window.");

  const windowStartedAt = Date.parse(startedAt);
  if (!Number.isFinite(windowStartedAt)) throw new Error("Invalid usage window.");
  if (Date.now() - windowStartedAt >= FREE_WINDOW_MS) return { used: 0, windowStartedAt: null, paidCredits: 0 };

  return { used: used as number, windowStartedAt, paidCredits: 0 };
}

export async function getUsage(telegramUserId: string): Promise<Usage> {
  const supabase = createAdminClient();
  const [{ data, error }, { data: creditData, error: creditError }] = await Promise.all([
    supabase
      .from("strive_ai_usage")
      .select("used, window_started_at")
      .eq("telegram_user_id", telegramUserId)
      .maybeSingle(),
    supabase
      .from("strive_ai_paid_credits")
      .select("balance")
      .eq("telegram_user_id", telegramUserId)
      .maybeSingle()
  ]);

  if (error) throw new Error(formatSupabaseError("usage lookup", error));
  if (creditError) throw new Error(formatSupabaseError("paid credit lookup", creditError));
  const paidCredits = creditData?.balance ?? 0;
  if (!Number.isInteger(paidCredits) || paidCredits < 0) throw new Error("Invalid paid credit balance.");
  const usage = data ? parseUsageRow(data) : { used: 0, windowStartedAt: null };
  return { ...usage, paidCredits };
}

export async function reserveAnswer(telegramUserId: string): Promise<Reservation> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("reserve_strive_ai_answer_with_credits", {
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
  const paidCredits = row.paid_credits;
  const reservationId = row.reservation_id;
  const source = row.reservation_source;
  if (!Number.isInteger(paidCredits) || (paidCredits as number) < 0) {
    throw new Error("Invalid paid credit balance from reserve RPC.");
  }
  if (allowed && (typeof reservationId !== "string" || (source !== "free" && source !== "paid"))) {
    throw new Error("Invalid answer reservation from reserve RPC.");
  }
  if (!allowed && (reservationId !== null || source !== "none")) {
    throw new Error("Invalid denied reservation from reserve RPC.");
  }
  return {
    ...usage,
    paidCredits: paidCredits as number,
    allowed,
    reservationId: typeof reservationId === "string" ? reservationId : null,
    source: source as Reservation["source"]
  };
}

export async function releaseAnswer(reservationId: string): Promise<void> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("release_strive_ai_answer_reservation", {
    p_reservation_id: reservationId
  });
  if (error) throw new Error(formatSupabaseError("release RPC", error));
  if (data !== true) throw new Error("Supabase release RPC did not find the reservation.");
}

export async function commitAnswer(reservationId: string): Promise<void> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("commit_strive_ai_answer_reservation", {
    p_reservation_id: reservationId
  });
  if (error) throw new Error(formatSupabaseError("commit reservation RPC", error));
  if (data !== true) throw new Error("Supabase commit RPC did not find the reservation.");
}
