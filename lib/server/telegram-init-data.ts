import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_INIT_DATA_LENGTH = 8192;
const MAX_AUTH_AGE_SECONDS = 24 * 60 * 60;

export function verifyTelegramInitData(initData: string, botToken: string, now = Date.now()): string | null {
  if (!initData || initData.length > MAX_INIT_DATA_LENGTH) return null;

  const params = new URLSearchParams(initData);
  const entries = Array.from(params.entries());
  if (entries.length > 32 || new Set(entries.map(([key]) => key)).size !== entries.length) return null;

  const receivedHash = params.get("hash");
  if (!receivedHash || !/^[a-f\d]{64}$/i.test(receivedHash)) return null;

  const authDate = Number(params.get("auth_date"));
  const ageSeconds = Math.floor(now / 1000) - authDate;
  if (!Number.isSafeInteger(authDate) || ageSeconds < -60 || ageSeconds > MAX_AUTH_AGE_SECONDS) return null;

  const dataCheckString = entries
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest();
  const actualHash = Buffer.from(receivedHash, "hex");
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) return null;

  let user: unknown;
  try {
    user = JSON.parse(params.get("user") ?? "");
  } catch {
    return null;
  }
  if (!user || typeof user !== "object" || !("id" in user)) return null;

  const id = (user as { id?: unknown }).id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}
