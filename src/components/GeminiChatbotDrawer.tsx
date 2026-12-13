import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  X,
  AlertCircle,
} from 'lucide-react';
import type { ChatMessageItem, UserRole } from '../types';
import { apiRequest } from '../lib/api';

interface GeminiChatbotDrawerProps {
  userRole: UserRole;
  userName: string;
}

const ROLE_WELCOME: Record<UserRole, { title: string; subtitle: string; prompts: string[] }> = {
  student: {
    title: 'AI Study Assistant',
    subtitle: 'Ask about MS Office, Excel formulas, Computer Fundamentals, or exam concepts.',
    prompts: [
      'Explain the difference between VLOOKUP and HLOOKUP in Excel',
      'What does INT(-67.1) return in MS Excel and why?',
      'Summarize common MS Word keyboard shortcuts for exams',
    ],
  },
  teacher: {
    title: 'Faculty AI Assistant',
    subtitle: 'Draft clear explanations, remedial practice plans, or topic summaries.',
    prompts: [
      'Create a 10-minute revision plan for students weak in Excel formulas',
      'Explain primary key vs foreign key in simple terms for DCA students',
      'Suggest 3 practical exercises for MS Word Mail Merge',
    ],
  },
  admin: {
    title: 'Institute AI Assistant',
    subtitle: 'Assist with curriculum organization, question review, and assessment planning.',
    prompts: [
      'Suggest a balanced difficulty distribution for a 30-question MS Office exam',
      'List core chapters to include in an ADCA syllabus',
      'How should negative marking be calibrated for practice tests?',
    ],
  },
};

export function GeminiChatbotDrawer({ userRole, userName }: GeminiChatbotDrawerProps) {
  const [open, setOpen] = useState(false);
  const [modelMode, setModelMode] = useState<'general' | 'fast'>('general');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const welcome = ROLE_WELCOME[userRole];

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [open, messages.length]);

  async function sendMessage(textToSend?: string) {
    const content = (textToSend ?? input).trim();
    if (!content || sending) return;

    setError('');
    const userMsg: ChatMessageItem = {
      id: `u-${Date.now()}`,
      role: 'user',
      content,
      createdAt: new Date().toISOString(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const res = await apiRequest<{ reply: string; model: string; createdAt: string }>(
        '/api/chat',
        {
          method: 'POST',
          body: {
            modelMode,
            messages: nextHistory.map((m) => ({
              role: m.role,
              content: m.content,
            })),
          },
        }
      );

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          createdAt: res.createdAt,
          model: res.model,
        },
      ]);
    } catch (err: any) {
      setError(err?.message || 'Unable to reach AI assistant right now.');
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  return (
    <>
      {/* Floating Assistant Trigger Button */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open AI Study Assistant"
        data-testid="open-gemini-chatbot"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-4 py-3 rounded-full bg-[var(--app-btn-bg,#2196F3)] hover:bg-[var(--app-btn-hover,#1976D2)] text-[var(--app-btn-text,#FFFFFF)] text-sm font-semibold shadow-lg transition-colors whitespace-nowrap"
      >
        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">AI Assistant</span>
      </button>

      {/* Slide-Over Chat Drawer */}
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-[#172B4D]/35 backdrop-blur-xs"
            onClick={() => setOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={welcome.title}
            data-testid="gemini-chatbot-drawer"
            className="relative z-10 w-full max-w-md h-full bg-white dark:bg-slate-900 border-l border-[#DCE8F8] dark:border-slate-800 flex flex-col shadow-2xl"
          >
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-[#DCE8F8] dark:border-slate-800 flex items-center justify-between gap-2 bg-[#F8FBFF] dark:bg-slate-900">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#E3F2FD] dark:bg-[#2196F3]/20 text-[#1976D2] dark:text-[#64B5F6] flex items-center justify-center shrink-0">
                  <Bot className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-[#172B4D] dark:text-white truncate">
                    {welcome.title}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Signed in as {userName}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMessages([]);
                      setError('');
                    }}
                    aria-label="Clear conversation"
                    title="Clear conversation"
                    className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close AI assistant"
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Model Speed Selector */}
            <div className="px-4 py-2 border-b border-[#EEF5FD] dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-medium">
                Response Mode
              </span>
              <div className="inline-flex rounded-lg border border-[#DCE8F8] dark:border-slate-700 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setModelMode('general')}
                  className={`px-2.5 py-1 font-semibold transition-colors whitespace-nowrap ${
                    modelMode === 'general'
                      ? 'bg-[#2196F3] text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Balanced
                </button>
                <button
                  type="button"
                  onClick={() => setModelMode('fast')}
                  className={`px-2.5 py-1 font-semibold transition-colors whitespace-nowrap ${
                    modelMode === 'fast'
                      ? 'bg-[#2196F3] text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Fast
                </button>
              </div>
            </div>

            {/* Scrollable Message Thread */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
              {messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-[#F3F8FF] dark:bg-slate-800/70 border border-[#DCE8F8] dark:border-slate-700">
                    <p className="text-sm font-semibold text-[#172B4D] dark:text-white">
                      How can I help today?
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                      {welcome.subtitle}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Quick Prompts
                    </p>
                    {welcome.prompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => sendMessage(prompt)}
                        className="w-full text-left px-3 py-2.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-white dark:bg-slate-800/40 hover:bg-[#F3F8FF] dark:hover:bg-slate-800 text-xs font-medium text-[#172B4D] dark:text-slate-200 transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                        msg.role === 'user'
                          ? 'bg-[#2196F3] text-white'
                          : 'bg-[#F3F8FF] dark:bg-slate-800 text-[#172B4D] dark:text-slate-100 border border-[#DCE8F8] dark:border-slate-700'
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                ))
              )}

              {sending && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2196F3]" />
                  Thinking...
                </div>
              )}

              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div ref={endRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="p-3 border-t border-[#DCE8F8] dark:border-slate-800 bg-white dark:bg-slate-900"
            >
              <div className="flex items-end gap-2">
                <label htmlFor="gemini-chat-input" className="sr-only">
                  Ask a question
                </label>
                <textarea
                  id="gemini-chat-input"
                  ref={inputRef}
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask a question... (Enter to send)"
                  disabled={sending}
                  className="flex-1 resize-none px-3 py-2 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3]"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  aria-label="Send message"
                  className="min-w-[42px] min-h-[42px] px-3 rounded-lg bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 text-white flex items-center justify-center shrink-0 transition-colors"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}
    </>
  );
}
