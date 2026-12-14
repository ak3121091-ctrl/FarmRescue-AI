"use client";

import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Bot, Loader2, Send, Sparkles, User } from "lucide-react";
import { aiApi } from "@/lib/api/endpoints";
import { getReadableApiError } from "@/lib/api/client";
import type { ChatMessage } from "@/types/api";

interface AssistantEntry extends ChatMessage {
  id: string;
  provider?: string;
  model?: string | null;
  note?: string | null;
}

const BUYER_PROMPTS = [
  "What surplus crops are currently available?",
  "How does the 35/30/20/15 matching score work?",
  "How do I place and track a rescue order?",
];

const FARMER_PROMPTS = [
  "What surplus produce is currently listed in the marketplace?",
  "How does the 35/30/20/15 matching score rank buyers for my crops?",
  "What tips help rescue perishable harvest lots faster?",
];

export function AiAssistantWidget({
  listingId,
  roleContext = "buyer",
}: {
  listingId?: string | null;
  roleContext?: "farmer" | "buyer";
}) {
  const suggestedPrompts =
    roleContext === "farmer" ? FARMER_PROMPTS : BUYER_PROMPTS;

  const [messages, setMessages] = useState<AssistantEntry[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        roleContext === "farmer"
          ? "Ask me about live marketplace crop supply, how FarmRescue AI scores potential buyers for your lots, or how to manage pickup orders."
          : "Ask me about available surplus produce listings, how FarmRescue AI calculates match scores, or how to submit and fulfill rescue orders.",
    },
  ]);
  const nextIdRef = useRef(1);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || isSending) return;

    setErrorMessage(null);
    const userMsgId = `u-${nextIdRef.current++}`;
    const userEntry: AssistantEntry = {
      id: userMsgId,
      role: "user",
      content: trimmed,
    };

    const historyPayload: ChatMessage[] = messages
      .filter((m) => m.id !== "welcome")
      .slice(-8)
      .map(({ role, content }) => ({ role, content }));

    setMessages((prev) => [...prev, userEntry]);
    setInput("");
    setIsSending(true);

    try {
      const res = await aiApi.chat({
        message: trimmed,
        listing_id: listingId ?? null,
        include_live_listings: true,
        conversation_history: historyPayload,
      });

      const assistantMsgId = `a-${nextIdRef.current++}`;
      setMessages((prev) => [
        ...prev,
        {
          id: assistantMsgId,
          role: "assistant",
          content: res.reply,
          provider: res.provider,
          model: res.model,
          note: res.note,
        },
      ]);
    } catch (err) {
      setErrorMessage(getReadableApiError(err));
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(input);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage(input);
    }
  };

  return (
    <div className="flex flex-col rounded-3xl border border-emerald-950/10 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-700 text-white">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              FarmRescue AI Assistant
            </h2>
            <p className="text-xs text-slate-500">
              Grounded in live Supabase marketplace listings
            </p>
          </div>
        </div>
      </div>

      {/* Suggested quick prompts */}
      <div className="flex flex-wrap gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-3">
        {suggestedPrompts.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={isSending}
            onClick={() => void sendMessage(prompt)}
            className="rounded-full border border-emerald-900/15 bg-white px-3 py-1 text-xs font-medium text-emerald-900 transition-colors hover:bg-emerald-50 disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="max-h-[420px] space-y-4 overflow-y-auto px-5 py-4">
        {messages.map((msg) => {
          const isUser = msg.role === "user";
          return (
            <div
              key={msg.id}
              className={`flex items-start gap-3 ${isUser ? "flex-row-reverse" : ""}`}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                  isUser
                    ? "bg-slate-900 text-white"
                    : "bg-emerald-100 text-emerald-800"
                }`}
              >
                {isUser ? (
                  <User className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Bot className="h-4 w-4" aria-hidden="true" />
                )}
              </span>

              <div
                className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  isUser
                    ? "bg-emerald-700 text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-800"
                }`}
              >
                <p className="whitespace-pre-line">{msg.content}</p>
                {msg.provider ? (
                  <p className="mt-2 text-[11px] text-slate-500">
                    Provider: {msg.provider}
                    {msg.model ? ` (${msg.model})` : ""}
                    {msg.note ? ` • ${msg.note}` : ""}
                  </p>
                ) : null}
              </div>
            </div>
          );
        })}

        {isSending ? (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-emerald-700" aria-hidden="true" />
            <span>Checking live listings and preparing response…</span>
          </div>
        ) : null}
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="mx-5 mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-900"
        >
          {errorMessage}
        </div>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="flex items-end gap-2 border-t border-slate-100 px-5 py-4"
      >
        <div className="flex-1">
          <label htmlFor="ai-chat-input" className="sr-only">
            Ask FarmRescue AI a question
          </label>
          <textarea
            id="ai-chat-input"
            name="message"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about available crops, freshness, matching weights, or orders…"
            className="w-full resize-y rounded-2xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-emerald-700"
          />
        </div>
        <button
          type="submit"
          disabled={isSending || !input.trim()}
          className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          <span>Send</span>
        </button>
      </form>
    </div>
  );
}
