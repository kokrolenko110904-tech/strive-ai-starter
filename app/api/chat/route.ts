import OpenAI from "openai";
import { NextResponse } from "next/server";
import { commitAnswer, getUsage, releaseAnswer, reserveAnswer } from "../../../lib/server/usage";
import { verifyTelegramInitData } from "../../../lib/server/telegram-init-data";

export const runtime = "nodejs";

type AuthenticatedIdentity =
  | { localDevelopment: true; userId: null }
  | { localDevelopment: false; userId: string };

function isLocalDevelopmentRequest(request: Request) {
  if (process.env.NODE_ENV === "production") return false;
  const hostname = new URL(request.url).hostname.toLowerCase();
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function authenticateRequest(request: Request): AuthenticatedIdentity | { error: string; status: number } {
  if (isLocalDevelopmentRequest(request)) return { localDevelopment: true, userId: null };

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) {
    return { error: "Telegram-аутентификация не настроена на сервере.", status: 503 };
  }

  const authorization = request.headers.get("authorization") ?? "";
  const initData = authorization.startsWith("tma ") ? authorization.slice(4) : "";
  const userId = verifyTelegramInitData(initData, botToken);
  return userId
    ? { localDevelopment: false, userId }
    : { error: "Открой STRIVE AI через Telegram и попробуй снова.", status: 401 };
}

function usagePayload(used: number, windowStartedAt: number | null, paidCredits: number) {
  return { used, windowStartedAt, paidCredits };
}

async function readJsonBody(request: Request): Promise<
  | { ok: true; value: unknown }
  | { ok: false; status: number; error: string }
> {
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400, error: "Некорректный формат запроса." };

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > 64 * 1024) {
      await reader.cancel();
      return { ok: false, status: 413, error: "Запрос слишком большой." };
    }
    chunks.push(value);
  }

  const bodyBytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bodyBytes)) };
  } catch {
    return { ok: false, status: 400, error: "Некорректный формат запроса." };
  }
}

async function getIdentity(request: Request): Promise<AuthenticatedIdentity | { response: NextResponse }> {
  const identity = authenticateRequest(request);
  if ("error" in identity) {
    return { response: NextResponse.json({ error: identity.error }, { status: identity.status }) };
  }
  return identity;
}

export async function GET(request: Request) {
  const identity = await getIdentity(request);
  if ("response" in identity) return identity.response;
  if (identity.localDevelopment) return NextResponse.json({ enforced: false });

  try {
    const usage = await getUsage(identity.userId);
    return NextResponse.json({ enforced: true, usage });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`Unable to load Telegram user quota: ${detail}`);
    return NextResponse.json({ error: "Не удалось проверить лимит. Попробуй позже." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const identity = await getIdentity(request);
  if ("response" in identity) return identity.response;

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 64 * 1024) {
    return NextResponse.json({ error: "Запрос слишком большой." }, { status: 413 });
  }
  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) {
    return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status });
  }
  const body = parsedBody.value;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Некорректный формат запроса." }, { status: 400 });
  }

  const messages = (body as { messages?: unknown }).messages;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 8) {
    return NextResponse.json({ error: "В запросе должно быть от 1 до 8 сообщений." }, { status: 400 });
  }

  const safeMessages: Array<{ role: "user" | "assistant"; content: string }> = [];
  let totalLength = 0;
  for (const message of messages) {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return NextResponse.json({ error: "Некорректное сообщение." }, { status: 400 });
    }
    const item = message as { role?: unknown; content?: unknown };
    if ((item.role !== "user" && item.role !== "assistant") || typeof item.content !== "string") {
      return NextResponse.json({ error: "Некорректное сообщение." }, { status: 400 });
    }
    const content = item.content.trim();
    if (!content || (item.role === "user" && content.length > 6000)) {
      return NextResponse.json({ error: "Сообщение должно содержать от 1 до 6000 символов." }, { status: 400 });
    }
    totalLength += content.length;
    if (totalLength > 24000) {
      return NextResponse.json({ error: "История запроса слишком большая." }, { status: 413 });
    }
    safeMessages.push({ role: item.role, content });
  }

  if (safeMessages[safeMessages.length - 1].role !== "user") {
    return NextResponse.json({ error: "Последнее сообщение должно быть от пользователя." }, { status: 400 });
  }

  const apiKey = process.env.NANOGPT_API_KEY?.trim();
  const model = process.env.NANOGPT_MODEL_ID?.trim();
  if (!apiKey || !model) {
    return NextResponse.json({ error: "Настройки NanoGPT отсутствуют на сервере." }, { status: 503 });
  }

  let reservation: {
    used: number;
    windowStartedAt: number | null;
    paidCredits: number;
    reservationId: string;
  } | null = null;
  if (!identity.localDevelopment) {
    try {
      const result = await reserveAnswer(identity.userId);
      if (!result.allowed) {
        return NextResponse.json({
          error: "Бесплатный лимит исчерпан. Он обновится через 21 день.",
          usage: usagePayload(result.used, result.windowStartedAt, result.paidCredits)
        }, { status: 429 });
      }
      if (!result.reservationId) throw new Error("Supabase reserve RPC returned no reservation id.");
      reservation = {
        used: result.used,
        windowStartedAt: result.windowStartedAt,
        paidCredits: result.paidCredits,
        reservationId: result.reservationId
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`Unable to reserve Telegram user quota; request denied: ${detail}`);
      return NextResponse.json({ error: "Лимит пока не настроен. Попробуй позже." }, { status: 503 });
    }
  }

  try {
    const client = new OpenAI({
      apiKey,
      baseURL: process.env.NANOGPT_BASE_URL?.trim() || "https://api.nano-gpt.com/api/v1",
      maxRetries: 0,
      timeout: 60_000
    });
    const systemMessage = {
      role: "system" as const,
      content: "Ты — STRIVE AI, русскоязычный универсальный AI-помощник. Отвечай естественно, по существу и полезно. Не используй шаблонные отказы для обычных запросов. Если не хватает данных — кратко уточни. Сохраняй контекст диалога и объясняй сложное просто."
    };
    const completion = await client.chat.completions.create({
      model,
      messages: [systemMessage, ...safeMessages],
      max_tokens: 2000
    });
    const reply = completion.choices[0]?.message?.content;
    if (typeof reply !== "string") throw new Error("Empty model response.");

    if (reservation) {
      try {
        await commitAnswer(reservation.reservationId);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        console.error(`Failed to finalize answer reservation: ${detail}`);
      }
    }

    return NextResponse.json({
      reply,
      ...(reservation
        ? { usage: usagePayload(reservation.used, reservation.windowStartedAt, reservation.paidCredits) }
        : {})
    });
  } catch (error) {
    if (reservation && !identity.localDevelopment) {
      try {
        await releaseAnswer(reservation.reservationId);
      } catch (releaseError) {
        const detail = releaseError instanceof Error ? releaseError.message : String(releaseError);
        console.error(`Failed to release quota after a provider failure; the reservation remains charged: ${detail}`);
      }
    }

    const rawStatus = typeof error === "object" && error !== null && "status" in error
      ? Number(error.status)
      : Number.NaN;
    const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599
      ? rawStatus
      : 502;
    console.error("NanoGPT request failed", { status: String(status) });
    const errorMessage = status === 401 || status === 403
      ? "NanoGPT не принял API-ключ. Проверь настройки доступа."
      : status === 404
        ? "NanoGPT не нашёл модель. Проверь NANOGPT_MODEL_ID."
        : status === 429
          ? "Достигнут лимит запросов или баланса NanoGPT."
          : status === 503
            ? "NanoGPT временно недоступен. Попробуй позже."
            : "Не удалось связаться с NanoGPT. Попробуй позже.";
    return NextResponse.json({ error: errorMessage }, { status });
  }
}
