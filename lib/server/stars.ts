import { createAdminClient } from "./usage";

export type StarsPackage = {
  amount: number;
  credits: number;
  supportContact: string;
};

function parsePositiveInteger(value: string | undefined, max: number): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= max ? parsed : null;
}

export function getStarsPackage(): StarsPackage | null {
  const amount = parsePositiveInteger(process.env.STRIVE_STARS_AMOUNT?.trim(), 2_000_000_000);
  const credits = parsePositiveInteger(process.env.STRIVE_STARS_CREDITS?.trim(), 100_000);
  const supportContact = process.env.TELEGRAM_PAYMENT_SUPPORT?.trim();
  if (!amount || !credits || !supportContact || supportContact.length > 120) return null;
  return { amount, credits, supportContact };
}

export async function createStarsOrder(order: {
  orderId: string;
  telegramUserId: string;
  amount: number;
  credits: number;
}) {
  const supabase = createAdminClient();
  const { error } = await supabase.from("strive_ai_stars_orders").insert({
    order_id: order.orderId,
    telegram_user_id: order.telegramUserId,
    credits: order.credits,
    currency: "XTR",
    total_amount: order.amount,
    status: "pending"
  });
  if (error) {
    throw new Error(`Supabase Stars order insert failed (${error.code ?? "unknown"}): ${error.message}`);
  }
}

export async function authorizeStarsCheckout(order: {
  orderId: string;
  telegramUserId: number;
  currency: string;
  totalAmount: number;
  queryId: string;
}): Promise<boolean> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("authorize_strive_ai_stars_checkout", {
    p_order_id: order.orderId,
    p_telegram_user_id: order.telegramUserId,
    p_currency: order.currency,
    p_total_amount: order.totalAmount,
    p_pre_checkout_query_id: order.queryId
  });
  if (error) {
    throw new Error(`Supabase Stars pre-checkout failed (${error.code ?? "unknown"}): ${error.message}`);
  }
  if (typeof data !== "boolean") throw new Error("Supabase Stars pre-checkout returned an unexpected result.");
  return data;
}

export async function completeStarsOrder(payment: {
  orderId: string;
  telegramUserId: number;
  currency: string;
  totalAmount: number;
  chargeId: string;
}): Promise<boolean> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("complete_strive_ai_stars_order", {
    p_order_id: payment.orderId,
    p_telegram_user_id: payment.telegramUserId,
    p_currency: payment.currency,
    p_total_amount: payment.totalAmount,
    p_telegram_payment_charge_id: payment.chargeId
  });
  if (error) {
    throw new Error(`Supabase Stars fulfillment failed (${error.code ?? "unknown"}): ${error.message}`);
  }
  if (typeof data !== "boolean") throw new Error("Supabase Stars fulfillment returned an unexpected result.");
  return data;
}
