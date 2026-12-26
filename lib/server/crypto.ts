import { createAdminClient } from "./usage";

export type CryptoPackage = {
  id: string;
  name: string;
  credits: number;
  amount: number;
};

export const PACKAGES: CryptoPackage[] = [
  { id: "p30", name: "⚡ 30 запросов (Старт)", credits: 30, amount: 3 },
  { id: "p100", name: "🚀 100 запросов (Пакет PRO)", credits: 100, amount: 7 },
  { id: "premium_month", name: "👑 Премиум (300 запр. + 5 чатов) на 30 дней", credits: 300, amount: 12 },
  { id: "unlimited_month", name: "💎 Безлимит PRO (∞ запр. + ∞ чатов) на 30 дней", credits: 9999, amount: 22 }
];

export async function createCryptoOrder(order: {
  orderId: number;
  telegramUserId: string;
  credits: number;
  amount: number;
}) {
  const supabase = createAdminClient();
  const { error } = await supabase.from("strive_ai_crypto_orders").insert({
    order_id: order.orderId,
    telegram_user_id: order.telegramUserId,
    credits: order.credits,
    amount: order.amount,
    status: "active"
  });
  if (error) throw new Error(`Supabase order insert failed: ${error.message}`);
}

export async function completeCryptoOrder(orderId: number): Promise<{ telegramUserId: string, credits: number } | null> {
  const supabase = createAdminClient();
  
  // Use a transaction or RPC to update balance and order status atomically
  const { data, error } = await supabase.rpc("complete_strive_ai_crypto_order", {
    p_order_id: orderId
  });
  
  if (error) throw new Error(`Supabase order fulfillment failed: ${error.message}`);
  return data as { telegramUserId: string, credits: number } | null;
}
