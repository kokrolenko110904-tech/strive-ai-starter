"use client";

import { Children, isValidElement, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { BlurFade } from "../components/magicui/blur-fade";
import { ShimmerButton } from "../components/magicui/shimmer-button";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  error?: boolean;
  retryContent?: string;
  welcome?: boolean;
};

type Chat = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
};

type StoredState = {
  chats: Chat[];
  activeChatId: string;
  usageWindowStartedAt: number | null;
  windowUsage: number;
};

type LegacyStoredState = {
  chats: Chat[];
  activeChatId: string;
  usageMonth: string;
  monthlyUsage: number;
};

type UsagePayload = {
  used: number;
  windowStartedAt: number | null;
};

type ModalKind = "profile" | "upgrade" | "chat-limit" | "free-limit" | "delete-chat" | null;

const STORAGE_KEY = "strive-ai-workspace-v1";
const MAX_CHATS = 2;
const MAX_MESSAGES_PER_CHAT = 30;
const MAX_FREE_MESSAGES_PER_WINDOW = 15;
const FREE_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;
const DEFAULT_TITLE = "Новый чат";

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createWelcomeChat(): Chat {
  const now = new Date().toISOString();
  return {
    id: "initial-chat",
    title: DEFAULT_TITLE,
    createdAt: now,
    updatedAt: now,
    messages: [{
      id: "welcome-message",
      role: "assistant",
      content: "Привет! Я STRIVE AI. Чем могу помочь?",
      welcome: true
    }]
  };
}

function createChat(): Chat {
  const now = new Date().toISOString();
  return {
    id: createId(),
    title: DEFAULT_TITLE,
    createdAt: now,
    updatedAt: now,
    messages: [{
      id: createId(),
      role: "assistant",
      content: "Новый чат готов. О чём поговорим?",
      welcome: true
    }]
  };
}

function completedMessages(chat: Chat) {
  return chat.messages.filter((message) =>
    message.role === "assistant" && !message.error && !message.welcome
  ).length;
}

function isChatList(value: unknown): value is Chat[] {
  return Array.isArray(value)
    && value.length >= 1
    && value.length <= MAX_CHATS
    && value.every((chat) => {
      if (!chat || typeof chat !== "object") return false;
      const item = chat as Chat;
      return typeof item.id === "string"
        && typeof item.title === "string"
        && typeof item.createdAt === "string"
        && typeof item.updatedAt === "string"
        && Array.isArray(item.messages)
        && item.messages.every((message) =>
          message
          && typeof message.id === "string"
          && (message.role === "user" || message.role === "assistant")
          && typeof message.content === "string"
        );
    });
}

function isStoredState(value: unknown): value is StoredState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<StoredState>;
  return isChatList(state.chats)
    && typeof state.activeChatId === "string"
    && (state.usageWindowStartedAt === null
      || (typeof state.usageWindowStartedAt === "number" && Number.isFinite(state.usageWindowStartedAt)))
    && Number.isInteger(state.windowUsage)
    && (state.windowUsage ?? -1) >= 0;
}

function isLegacyStoredState(value: unknown): value is LegacyStoredState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<LegacyStoredState>;
  return isChatList(state.chats)
    && typeof state.activeChatId === "string"
    && typeof state.usageMonth === "string"
    && Number.isInteger(state.monthlyUsage)
    && (state.monthlyUsage ?? -1) >= 0;
}

function getTelegramInitData() {
  return (window as typeof window & {
    Telegram?: { WebApp?: { initData?: string } };
  }).Telegram?.WebApp?.initData ?? "";
}

function getCodeText(node: ReactNode): string {
  return Children.toArray(node).map((child) => {
    if (typeof child === "string" || typeof child === "number") return String(child);
    if (isValidElement<{ children?: ReactNode }>(child)) return getCodeText(child.props.children);
    return "";
  }).join("");
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(getCodeText(children));
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  const label = copyStatus === "copied"
    ? "Скопировано"
    : copyStatus === "failed"
      ? "Не удалось скопировать"
      : "Копировать";

  return <pre className="code-block">
    {children}
    <button className="copy-code" type="button" onClick={() => void copyCode()} aria-live="polite">
      {label}
    </button>
  </pre>;
}

const STARTER_PROMPTS = [
  {
    icon: "learn",
    title: "Разобраться",
    description: "Объяснить сложную тему простыми словами",
    prompt: "Объясни простыми словами, как работает Wi-Fi."
  },
  {
    icon: "plan",
    title: "Спланировать",
    description: "Разложить задачу на понятные шаги",
    prompt: "Составь реалистичный план на неделю: учёба, дела и отдых."
  },
  {
    icon: "write",
    title: "Написать",
    description: "Собрать письмо или привести текст в порядок",
    prompt: "Помоги написать вежливое письмо с просьбой перенести встречу."
  },
  {
    icon: "code",
    title: "Разобрать код",
    description: "Найти причину ошибки и объяснить решение",
    prompt: "Помоги найти ошибку в коде и объясни решение: вставь код сюда."
  }
];

function PromptIcon({ name }: { name: string }) {
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeWidth: 1.6
  };

  if (name === "learn") return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}>
    <path d="M9 18h6M10 21h4M8.2 14.8a6 6 0 1 1 7.6 0c-.9.7-1.3 1.4-1.5 2.2h-4.6c-.2-.8-.6-1.5-1.5-2.2Z" />
  </svg>;
  if (name === "plan") return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}>
    <rect x="4" y="5" width="16" height="15" rx="2.5" />
    <path d="M8 3.5v3M16 3.5v3M4 9.5h16M8 13h3M8 16h6" />
  </svg>;
  if (name === "write") return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}>
    <path d="M5 19h4l10.5-10.5a2.1 2.1 0 0 0-4-1.5L5 17.5V19ZM13.8 7.7l3 3" />
  </svg>;
  return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}>
    <path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5M13.5 5l-3 14" />
  </svg>;
}

function WelcomePanel({ onSelect }: { onSelect: (prompt: string) => void }) {
  return <div className="welcome-screen">
    <BlurFade className="welcome-copy" delay={0.06}>
      <h1>Спроси что угодно —<br /><em>отвечу сразу.</em></h1>
      <p>Объясню сложное, помогу с планом, текстом или кодом.</p>
    </BlurFade>
    <div className="suggestion-grid">
      {STARTER_PROMPTS.map((prompt, index) => <BlurFade
        className="suggestion-animated"
        delay={0.1 + index * 0.045}
        key={prompt.icon}
      >
        <button className="suggestion-card" type="button" onClick={() => onSelect(prompt.prompt)}>
          <span className="suggestion-icon"><PromptIcon name={prompt.icon} /></span>
          <span className="suggestion-copy">
            <strong>{prompt.title}</strong>
            <small>{prompt.description}</small>
          </span>
          <span className="suggestion-arrow" aria-hidden="true">↗</span>
        </button>
      </BlurFade>)}
    </div>
    <div className="welcome-hint">Нажми на карточку, чтобы подставить запрос в поле ввода.</div>
  </div>;
}

export default function Home() {
  const [chats, setChats] = useState<Chat[]>([createWelcomeChat()]);
  const [activeChatId, setActiveChatId] = useState("initial-chat");
  const [usageWindowStartedAt, setUsageWindowStartedAt] = useState<number | null>(null);
  const [windowUsage, setWindowUsage] = useState(0);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [modal, setModal] = useState<ModalKind>(null);
  const [deleteChatId, setDeleteChatId] = useState<string | null>(null);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const chatRef = useRef<HTMLElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);

  const activeChat = chats.find((chat) => chat.id === activeChatId) ?? chats[0];
  const now = Date.now();
  const windowIsActive = usageWindowStartedAt !== null
    && now >= usageWindowStartedAt
    && now - usageWindowStartedAt < FREE_WINDOW_MS;
  const usedInWindow = windowIsActive ? windowUsage : 0;
  const resetDays = windowIsActive && usageWindowStartedAt !== null
    ? Math.max(0, Math.ceil((usageWindowStartedAt + FREE_WINDOW_MS - now) / (24 * 60 * 60 * 1000)))
    : 21;
  const activeChatUsage = activeChat ? completedMessages(activeChat) : 0;
  const botUsername = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  const telegramLaunchUrl = botUsername ? `https://t.me/${botUsername}?startapp` : null;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isStoredState(parsed)) {
          setChats(parsed.chats);
          setActiveChatId(parsed.chats.some((chat) => chat.id === parsed.activeChatId)
            ? parsed.activeChatId
            : parsed.chats[0].id);
          const start = parsed.usageWindowStartedAt;
          const windowActive = start !== null && Date.now() >= start && Date.now() - start < FREE_WINDOW_MS;
          setUsageWindowStartedAt(windowActive ? start : null);
          setWindowUsage(windowActive ? Math.min(parsed.windowUsage, MAX_FREE_MESSAGES_PER_WINDOW) : 0);
        } else if (isLegacyStoredState(parsed)) {
          setChats(parsed.chats);
          setActiveChatId(parsed.chats.some((chat) => chat.id === parsed.activeChatId)
            ? parsed.activeChatId
            : parsed.chats[0].id);
          const previousUsage = Math.min(parsed.monthlyUsage, MAX_FREE_MESSAGES_PER_WINDOW);
          setUsageWindowStartedAt(previousUsage > 0 ? Date.now() : null);
          setWindowUsage(previousUsage);
        } else {
          setStorageWarning("Не удалось загрузить сохранённые чаты. Создан новый локальный список.");
        }
      }
    } catch {
      setStorageWarning("Браузер не смог прочитать локальную историю чатов.");
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" });
  }, [activeChat?.messages, busy]);

  useEffect(() => {
    const telegram = (window as typeof window & {
      Telegram?: {
        WebApp?: {
          initData?: string;
          ready: () => void;
          expand: () => void;
          setHeaderColor?: (color: string) => void;
          setBackgroundColor?: (color: string) => void;
        };
      };
    }).Telegram?.WebApp;
    telegram?.ready();
    telegram?.expand();
    telegram?.setHeaderColor?.("#f0f9ff");
    telegram?.setBackgroundColor?.("#f0f9ff");
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const initData = getTelegramInitData();
    if (!initData) return;

    let cancelled = false;
    void fetch("/api/chat", {
      headers: { Authorization: `tma ${initData}` }
    }).then(async (response) => {
      const data: { enforced?: boolean; usage?: UsagePayload; error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось проверить лимит.");
      if (!cancelled && data.enforced && data.usage) {
        setWindowUsage(data.usage.used);
        setUsageWindowStartedAt(data.usage.windowStartedAt);
      }
    }).catch((error: unknown) => {
      if (!cancelled) {
        setStorageWarning(error instanceof Error
          ? error.message
          : "Не удалось проверить серверный лимит.");
      }
    });

    return () => { cancelled = true; };
  }, [hydrated]);

  useEffect(() => {
    if (usageWindowStartedAt === null) return;
    const remaining = usageWindowStartedAt + FREE_WINDOW_MS - Date.now();
    if (remaining <= 0) {
      setUsageWindowStartedAt(null);
      setWindowUsage(0);
      return;
    }
    const timeout = window.setTimeout(() => {
      setUsageWindowStartedAt(null);
      setWindowUsage(0);
    }, remaining);
    return () => window.clearTimeout(timeout);
  }, [usageWindowStartedAt]);

  useEffect(() => {
    if (renamingChatId) renameRef.current?.focus();
  }, [renamingChatId]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      const state: StoredState = { chats, activeChatId, usageWindowStartedAt, windowUsage };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      setStorageWarning("Не удалось сохранить историю. Проверь свободное место браузера.");
    }
  }, [chats, activeChatId, usageWindowStartedAt, windowUsage, hydrated]);

  async function buyPackage(packageId: string) {
    try {
      const initData = getTelegramInitData();
      const response = await fetch("/api/payments/crypto/invoice", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `tma ${initData}`
        },
        body: JSON.stringify({ packageId })
      });
      const data = await response.json();
      if (data.invoiceUrl) window.location.href = data.invoiceUrl;
      else alert(data.error || "Ошибка оплаты");
    } catch {
      alert("Не удалось создать заказ");
    }
  }

  function chooseChat(chatId: string) {
    setActiveChatId(chatId);
    setSidebarOpen(false);
    setModal(null);
  }

  function openNewChat() {
    if (usedInWindow >= MAX_FREE_MESSAGES_PER_WINDOW) {
      setModal("free-limit");
      return;
    }
    if (chats.length >= MAX_CHATS) {
      setModal("chat-limit");
      return;
    }
    const chat = createChat();
    setChats((previous) => [chat, ...previous]);
    chooseChat(chat.id);
  }

  function startRename(chat: Chat) {
    setRenamingChatId(chat.id);
    setRenameDraft(chat.title);
  }

  function saveRename(chatId: string) {
    const title = renameDraft.trim().slice(0, 48);
    if (title) {
      setChats((previous) => previous.map((chat) =>
        chat.id === chatId ? { ...chat, title, updatedAt: new Date().toISOString() } : chat
      ));
    }
    setRenamingChatId(null);
    setRenameDraft("");
  }

  function deleteChat() {
    if (!deleteChatId) return;
    const remaining = chats.filter((chat) => chat.id !== deleteChatId);
    if (remaining.length === 0) remaining.push(createChat());
    setChats(remaining);
    if (activeChatId === deleteChatId) setActiveChatId(remaining[0].id);
    setDeleteChatId(null);
    setModal(null);
  }

  async function copyAnswer(content: string) {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      setStorageWarning("Не удалось скопировать текст. Разреши доступ к буферу обмена в браузере.");
    }
  }

  function applyServerUsage(usage: UsagePayload | undefined) {
    if (!usage
      || !Number.isInteger(usage.used)
      || usage.used < 0
      || usage.used > MAX_FREE_MESSAGES_PER_WINDOW
      || (usage.windowStartedAt !== null && !Number.isFinite(usage.windowStartedAt))) {
      return false;
    }
    setWindowUsage(usage.used);
    setUsageWindowStartedAt(usage.windowStartedAt);
    return true;
  }

  async function sendMessage(text = input, chatId = activeChatId) {
    const content = text.trim();
    if (!content || busy || !hydrated) return;

    const targetChat = chats.find((chat) => chat.id === chatId);
    if (!targetChat) return;

    if (usedInWindow >= MAX_FREE_MESSAGES_PER_WINDOW) {
      setModal("free-limit");
      return;
    }
    if (completedMessages(targetChat) >= MAX_MESSAGES_PER_CHAT) {
      setModal("chat-limit");
      return;
    }

    const isRetry = targetChat.messages.at(-1)?.error === true
      && targetChat.messages.at(-2)?.role === "user"
      && targetChat.messages.at(-2)?.content === content;
    const baseMessages = isRetry ? targetChat.messages.slice(0, -1) : targetChat.messages;
    const requestMessages = isRetry
      ? baseMessages
      : [...baseMessages, { id: createId(), role: "user" as const, content }];
    const title = targetChat.title === DEFAULT_TITLE
      ? (content.length > 36 ? `${content.slice(0, 36).trim()}…` : content)
      : targetChat.title;
    const updatedAt = new Date().toISOString();

    setChats((previous) => previous.map((chat) => chat.id === chatId
      ? { ...chat, title, updatedAt, messages: requestMessages }
      : chat));
    if (activeChatId === chatId) setInput("");
    setBusy(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(getTelegramInitData() ? { Authorization: `tma ${getTelegramInitData()}` } : {})
        },
        body: JSON.stringify({
          messages: requestMessages.filter((message) => !message.error).slice(-8).map(({ role, content: messageContent }) => ({
            role,
            content: messageContent
          }))
        })
      });
      const data: { reply?: string; error?: string; usage?: UsagePayload } = await response.json();
      const hasServerUsage = applyServerUsage(data.usage);
      if (!response.ok) throw new Error(data.error || `Ошибка запроса (${response.status})`);
      if (typeof data.reply !== "string") throw new Error("Модель вернула пустой ответ. Попробуй ещё раз.");

      const reply: Message = { id: createId(), role: "assistant", content: data.reply };
      setChats((previous) => previous.map((chat) => chat.id === chatId
        ? { ...chat, updatedAt: new Date().toISOString(), messages: [...requestMessages, reply] }
        : chat));
      if (!hasServerUsage && (!windowIsActive || usageWindowStartedAt === null)) {
        setUsageWindowStartedAt(Date.now());
        setWindowUsage(1);
      } else if (!hasServerUsage) {
        setWindowUsage((previous) => previous + 1);
      }
    } catch (error) {
      const errorMessage: Message = {
        id: createId(),
        role: "assistant",
        content: error instanceof Error ? error.message : "Не удалось получить ответ.",
        error: true,
        retryContent: content
      };
      setChats((previous) => previous.map((chat) => chat.id === chatId
        ? { ...chat, updatedAt: new Date().toISOString(), messages: [...requestMessages, errorMessage] }
        : chat));
      if (activeChatId === chatId) setInput(content);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage();
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  }

  const isFreeLimitReached = usedInWindow >= MAX_FREE_MESSAGES_PER_WINDOW;

  return <main className="app-layout">
    {sidebarOpen && <button className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-label="Закрыть меню" />}
    <aside id="chat-sidebar" className={`sidebar${sidebarOpen ? " sidebar-open" : ""}`}>
      <div className="sidebar-brand">
        <img className="mark" src="/strive-mark.png" alt="" aria-hidden="true" />
        <div><strong>STRIVE AI</strong><small>Личный помощник</small></div>
        <button className="sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Закрыть меню">×</button>
      </div>

      <button className="new-chat-button" onClick={openNewChat} disabled={!hydrated || busy || isFreeLimitReached}>
        <span>Новый чат</span>
        <span className="new-chat-plus" aria-hidden="true">＋</span>
      </button>
      <input
        className="history-search"
        value={historyQuery}
        onChange={(event) => setHistoryQuery(event.target.value)}
        placeholder="Поиск"
        aria-label="Поиск по чатам"
        type="search"
      />
      {telegramLaunchUrl && <a className="telegram-launch" href={telegramLaunchUrl} target="_blank" rel="noreferrer">
        Открыть в Telegram
      </a>}

      <div className="history-heading">История <span>{chats.length}/{MAX_CHATS}</span></div>
      <nav className="history-list" aria-label="История чатов">
        {chats.filter((chat) => chat.title.toLocaleLowerCase("ru").includes(historyQuery.trim().toLocaleLowerCase("ru"))).length === 0
          && <p className="history-empty" role="status">Ничего не найдено</p>}
        {chats
          .filter((chat) => chat.title.toLocaleLowerCase("ru").includes(historyQuery.trim().toLocaleLowerCase("ru")))
          .map((chat) => <div className={`history-row${chat.id === activeChatId ? " selected" : ""}`} key={chat.id}>
          {renamingChatId === chat.id
            ? <input
                ref={renameRef}
                className="rename-input"
                value={renameDraft}
                maxLength={48}
                aria-label="Название чата"
                onChange={(event) => setRenameDraft(event.target.value)}
                onBlur={() => saveRename(chat.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") saveRename(chat.id);
                  if (event.key === "Escape") setRenamingChatId(null);
                }}
              />
            : <button
                className="history-select"
                onClick={() => chooseChat(chat.id)}
                disabled={busy}
                title={chat.title}
              >
                <span className="history-title">{chat.title}</span>
              </button>}
          <div className="history-actions">
            <button onClick={() => startRename(chat)} aria-label={`Переименовать ${chat.title}`} disabled={busy}>✎</button>
            <button onClick={() => { setDeleteChatId(chat.id); setModal("delete-chat"); }} aria-label={`Удалить ${chat.title}`} disabled={busy}>×</button>
          </div>
        </div>)}
      </nav>

      <div className="sidebar-spacer" />
      <div className="sidebar-footer">
        {storageWarning && <div className="storage-warning" role="status">{storageWarning}</div>}
        <button className="profile-card" onClick={() => setModal("profile")}>
          <span className="profile-avatar">Г</span>
          <span className="profile-copy"><strong>Мой профиль</strong><small>Гость</small></span>
        </button>
        <button className="plan-card" onClick={() => setModal("upgrade")}>
          <span className="plan-title"><strong>Бесплатный план</strong><span>Текущий</span></span>
          <span className="usage-copy">{hydrated ? `${usedInWindow} из ${MAX_FREE_MESSAGES_PER_WINDOW} ответов за 3 недели` : "Загружаю лимит…"}</span>
          <span className="usage-track"><span style={{ width: `${hydrated ? Math.min(100, (usedInWindow / MAX_FREE_MESSAGES_PER_WINDOW) * 100) : 0}%` }} /></span>
        </button>
      </div>
    </aside>

    <section className="main-panel">
      <div className="topbar">
        <button
          className="menu-toggle"
          onClick={() => setSidebarOpen(true)}
          aria-label="Открыть историю чатов"
          aria-expanded={sidebarOpen}
          aria-controls="chat-sidebar"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />
          </svg>
          <span>Чаты</span>
        </button>
        <div className="topbar-title">
          <span>Текущий диалог</span>
          <strong>{activeChat?.title ?? DEFAULT_TITLE}</strong>
        </div>
        <div className="topbar-actions">
          <span className="header-chip model-chip" title="Провайдер AI-модели">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 2.5 11.8 8.2 17.5 10l-5.7 1.8L10 17.5l-1.8-5.7L2.5 10l5.7-1.8L10 2.5Z" />
              <path d="m16.1 2.6.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7.7-2.1Z" />
            </svg>
            NanoGPT
          </span>
          <span className="header-chip quota-chip">
            <span className="quota-chip-dot" aria-hidden="true" />
            {Math.max(0, MAX_FREE_MESSAGES_PER_WINDOW - usedInWindow)} ответов
          </span>
          <button
            className="topbar-new-chat"
            onClick={openNewChat}
            disabled={!hydrated || busy || isFreeLimitReached || chats.length >= MAX_CHATS}
            aria-label="Создать новый чат"
            title="Создать новый чат"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 4v12M4 10h12" />
            </svg>
            <span>Новый чат</span>
          </button>
        </div>
        <button className="topbar-profile" onClick={() => setModal("profile")} aria-label="Мой профиль">Г</button>
      </div>

      <section className="chat" ref={chatRef} aria-label="Сообщения чата">
        {activeChat?.messages.every((message) => message.welcome)
          ? <WelcomePanel onSelect={setInput} />
          : activeChat?.messages.filter((message) => !message.welcome).map((message, index) => <div className={`message ${message.role}${message.error ? " error" : ""}`} key={message.id}>
          <small>{message.role === "user" ? "Ты" : "STRIVE AI"}</small>
          {message.role === "assistant"
            ? <>
                <img className="assistant-avatar" src="/strive-mark.png" alt="" aria-hidden="true" />
                <div className="assistant-card">
                  <div className="assistant-card-label">STRIVE AI</div>
                  <div className="markdown-content">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      rehypePlugins={[rehypeHighlight]}
                      components={{ pre: CodeBlock }}
                    >
                      {message.content}
                    </ReactMarkdown>
                    {message.error && message.retryContent && <button
                      className="error-retry"
                      type="button"
                      onClick={() => void sendMessage(message.retryContent, activeChat.id)}
                      disabled={busy}
                    >
                      Повторить запрос
                    </button>}
                    {index > 0 && !message.error && !message.welcome && <button
                      className="copy-answer"
                      type="button"
                      onClick={() => void copyAnswer(message.content)}
                    >
                      Копировать ответ
                    </button>}
                  </div>
                </div>
              </>
            : <p>{message.content}</p>}
        </div>)}
        {busy && <div className="typing">
          <img src="/strive-mark.png" alt="" aria-hidden="true" />
          <span>STRIVE AI печатает…</span>
        </div>}
      </section>

      {activeChatUsage >= MAX_MESSAGES_PER_CHAT && <div className="limit-banner">
        В этом чате использованы все {MAX_MESSAGES_PER_CHAT} бесплатных ответа.
        <button onClick={() => setModal("chat-limit")}>Что дальше?</button>
      </div>}
      {isFreeLimitReached && <div className="limit-banner">
        Бесплатный лимит исчерпан. Обновление через {resetDays} дн.
        <button onClick={() => setModal("free-limit")}>Подробнее</button>
      </div>}

      <form className="composer" onSubmit={handleSubmit}>
        <div className="composer-caption">
          <span className="composer-caption-title">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 2.5 11.8 8.2 17.5 10l-5.7 1.8L10 17.5l-1.8-5.7L2.5 10l5.7-1.8L10 2.5Z" />
            </svg>
            Сообщение для STRIVE AI
          </span>
          <span className="composer-shortcut">Enter — отправить <kbd>Shift + Enter</kbd> — перенос строки</span>
        </div>
        <div className="composer-row">
          <span className="composer-input-mark" aria-hidden="true">
            <svg viewBox="0 0 20 20">
              <path d="M4.2 4.5h11.6a2 2 0 0 1 2 2v6.8a2 2 0 0 1-2 2H8l-4.1 2v-2.2a2 2 0 0 1-1.7-1.8V6.5a2 2 0 0 1 2-2Z" />
              <path d="M7 8h6M7 11h4" />
            </svg>
          </span>
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={isFreeLimitReached ? `Лимит обновится через ${resetDays} дн.` : "Напиши сообщение…"}
            disabled={!hydrated || busy || isFreeLimitReached || activeChatUsage >= MAX_MESSAGES_PER_CHAT}
            rows={1}
            aria-label="Сообщение"
          />
          <ShimmerButton disabled={!hydrated || busy || !input.trim() || isFreeLimitReached || activeChatUsage >= MAX_MESSAGES_PER_CHAT}>
            <span>Отправить</span>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4 10h11M10 4.5 15.5 10 10 15.5" />
            </svg>
          </ShimmerButton>
        </div>
      </form>
    </section>

    {modal && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setModal(null);
    }}>
      <section className="app-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <button className="modal-close" onClick={() => setModal(null)} aria-label="Закрыть">×</button>
        {modal === "profile" && <>
          <div className="modal-avatar">Г</div>
          <h2 id="modal-title">Мой профиль</h2>
          <p className="modal-subtitle">Гость · данные сохранены только в этом браузере</p>
          <div className="profile-detail"><span>Подписка</span><strong>Бесплатный план</strong></div>
          <div className="profile-detail"><span>Ответы за 3 недели</span><strong>{usedInWindow} / {MAX_FREE_MESSAGES_PER_WINDOW}</strong></div>
          <div className="profile-detail"><span>Обновление лимита</span><strong>{windowIsActive ? `через ${resetDays} дн.` : "после первого ответа"}</strong></div>
          <div className="profile-detail"><span>История чатов</span><strong>{chats.length} / {MAX_CHATS}</strong></div>
          <p className="modal-note">Вход через аккаунт и синхронизация между устройствами пока не подключены.</p>
          <button className="modal-primary" onClick={() => setModal("upgrade")}>Узнать о подписке</button>
        </>}
        {modal === "upgrade" && <>
          <h2 id="modal-title">Тарифы и Подписки STRIVE AI</h2>
          <p className="modal-subtitle">Выбери подходящий уровень для работы без ограничений.</p>
          
          <div className="subscription-option current-plan" style={{ marginBottom: "12px", border: "1px solid rgba(59, 130, 246, 0.3)", background: "rgba(59, 130, 246, 0.05)" }}>
            <div className="subscription-heading"><strong>🌱 Бесплатный план</strong><span>ТЕКУЩИЙ</span></div>
            <p style={{ marginTop: "4px", fontSize: "13px", lineHeight: "1.4" }}>• 15 AI-ответов за 3 недели<br/>• До 2 чатов одновременно<br/>• Стандартная скорость ответа</p>
          </div>

          {[
            { id: "p30", name: "⚡ 30 запросов (Пакет)", amount: 3, desc: "• 30 разовых запросов\n• До 2 чатов\n• Без срока сгорания" },
            { id: "p100", name: "🚀 100 запросов (Пакет PRO)", amount: 7, desc: "• 100 запросов для работы\n• До 3 чатов одновременно\n• Приоритетная очередь" },
            { id: "premium_month", name: "👑 Премиум (на 30 дней)", amount: 12, desc: "• 300 запросов на месяц\n• До 5 чатов одновременно\n• Ускоренная генерация текста и кода" },
            { id: "unlimited_month", name: "💎 Безлимит PRO (на 30 дней)", amount: 22, desc: "• ПОЛНЫЙ БЕЗЛИМИТ запросов\n• БЕЗЛИМИТ чатов (сохраняй всю историю)\n• Максимальный приоритет и умные модели" }
          ].map(pkg => (
            <button key={pkg.id} className="subscription-option" style={{ textAlign: "left", marginBottom: "8px", padding: "12px" }} onClick={() => void buyPackage(pkg.id)}>
              <div className="subscription-heading"><strong>{pkg.name}</strong><span style={{ color: "#3b82f6", fontWeight: "bold" }}>{pkg.amount} USDT</span></div>
              <p style={{ whiteSpace: "pre-line", marginTop: "6px", fontSize: "12px", opacity: 0.85 }}>{pkg.desc}</p>
            </button>
          ))}

          <p className="modal-note" style={{ marginTop: "12px" }}>Мгновенная оплата через официальный Crypto Bot в Telegram.</p>
          <button className="modal-secondary" onClick={() => setModal(null)}>Закрыть</button>
        </>}
        {modal === "chat-limit" && <>
          <h2 id="modal-title">Лимит этого чата</h2>
          <p className="modal-subtitle">В одном чате можно получить до {MAX_MESSAGES_PER_CHAT} ответов на бесплатном плане.</p>
          <div className="modal-note-box">
            {chats.length < MAX_CHATS
              ? "Можно начать второй чат. Бесплатный план хранит до двух историй."
              : "Уже сохранены две истории. Удали одну, чтобы начать новую, или посмотри информацию о подписке."}
          </div>
          {chats.length < MAX_CHATS && usedInWindow < MAX_FREE_MESSAGES_PER_WINDOW && <button className="modal-primary" onClick={openNewChat}>Создать новый чат</button>}
          <button className="modal-secondary" onClick={() => setModal("upgrade")}>Посмотреть подписку</button>
        </>}
        {modal === "free-limit" && <>
          <h2 id="modal-title">Бесплатный лимит исчерпан</h2>
          <p className="modal-subtitle">Ты использовал {MAX_FREE_MESSAGES_PER_WINDOW} бесплатных AI-ответов.</p>
          <p className="modal-note">Истории останутся доступны. Лимит обновится через {resetDays} дней от начала текущего периода. Новый чат его не сбрасывает.</p>
          <button className="modal-primary" onClick={() => setModal("upgrade")}>Посмотреть подписку</button>
        </>}
        {modal === "delete-chat" && <>
          <h2 id="modal-title">Удалить историю?</h2>
          <p className="modal-subtitle">Чат будет удалён из этого браузера. Использованные сообщения не восстановятся.</p>
          <button className="modal-primary danger-button" onClick={deleteChat}>Удалить чат</button>
          <button className="modal-secondary" onClick={() => { setDeleteChatId(null); setModal(null); }}>Оставить</button>
        </>}
      </section>
    </div>}
  </main>;
}
