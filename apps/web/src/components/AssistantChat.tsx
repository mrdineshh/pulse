import { useEffect, useRef, useState } from 'react';
import { Sparkles, Send, X, History, SquarePen } from 'lucide-react';
import { useSessionStore } from '../lib/auth/session-store';
import { apiClient } from '../lib/api-client/client';
import { ChatMarkdown } from './ChatMarkdown';


/** The last three conversations, kept in this browser only (never on a server), so a chat can be picked up again from the Recent button. */
interface Saved { id: string; title: string; updatedAt: number; messages: { role: 'user' | 'assistant'; text: string }[] }
const KEEP = 3;
const storeKey = (userId: string) => `pulse.assistant.recent.${userId}`;
function readSaved(userId: string): Saved[] {
  try { const raw = localStorage.getItem(storeKey(userId)); const list = raw ? (JSON.parse(raw) as Saved[]) : []; return Array.isArray(list) ? list.slice(0, KEEP) : []; } catch { return []; }
}
function writeSaved(userId: string, list: Saved[]) {
  try { localStorage.setItem(storeKey(userId), JSON.stringify(list.slice(0, KEEP))); } catch { /* storage is full or blocked: the chat still works, it is just not kept */ }
}
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const OPEN_EVENT = 'pulse:assistant';
export const openAssistant = () => window.dispatchEvent(new Event(OPEN_EVENT));

interface Msg { role: 'user' | 'assistant'; text: string; failed?: boolean }

const STARTERS = [
  'What tasks are pending for me?',
  'Explain how my score is worked out in simple words',
  'What can I do in Pulse?',
];

/**
 * The Pulse assistant. The conversation lives only in this component state: it is sent along with every question, so follow-ups work for as
 * long as the panel is open, and closing the panel throws it all away. The next time it opens it starts fresh.
 */
export function AssistantChat() {
  const [open, setOpen] = useState(false);
  // on a phone there is no floating button: the top bar asks for the assistant
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);
  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="ai-fab" aria-label="Open the Pulse assistant" title="Ask the Pulse assistant">
          <Sparkles className="w-5 h-5" />
          <span className="hidden sm:inline">Ask Pulse</span>
        </button>
      )}
      {open && <ChatPanel onClose={() => setOpen(false)} />}
    </>
  );
}

function ChatPanel({ onClose }: { onClose: () => void }) {
  const userId = useSessionStore((st) => st.currentUser?.id) ?? 'anonymous';
  const [messages, setMessages] = useState<Msg[]>([]);
  const [chatId, setChatId] = useState(() => `${Date.now()}`);
  const [recent, setRecent] = useState<Saved[]>(() => readSaved(userId));
  const [showRecent, setShowRecent] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, busy]);
  useEffect(() => { inputRef.current?.focus(); }, []);
  // keep the conversation as it grows (the three most recent are remembered in this browser)
  useEffect(() => {
    const kept = messages.filter((m) => !m.failed).map(({ role, text }) => ({ role, text }));
    if (kept.length === 0) return;
    const first = kept.find((m) => m.role === 'user')?.text ?? 'Conversation';
    const list = [{ id: chatId, title: first.slice(0, 120), updatedAt: Date.now(), messages: kept.slice(-60) }, ...readSaved(userId).filter((c) => c.id !== chatId)].slice(0, KEEP);
    writeSaved(userId, list);
    setRecent(list);
  }, [messages, chatId, userId]);
  // the typing box grows with the text up to five lines, then scrolls inside itself
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const cs = getComputedStyle(el);
    const line = parseFloat(cs.lineHeight) || 16;
    const max = Math.round(line * 5 + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 2);
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.classList.toggle('ai-scroll', el.scrollHeight > max);
  }, [draft]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const next: Msg[] = [...messages.filter((m) => !m.failed), { role: 'user', text: q }];
    setMessages(next);
    setDraft('');
    setBusy(true);
    try {
      const res = await apiClient.assistant.chat(next.map(({ role, text: t }) => ({ role, text: t })));
      setMessages([...next, { role: 'assistant', text: res.answer }]);
    } catch (e: any) {
      setMessages([...next, { role: 'assistant', failed: true, text: e?.status === 429 || /too many/i.test(e?.message ?? '') ? 'You are asking very quickly. Please wait a few seconds and ask again.' : e?.message && !/^HTTP|Failed to fetch/i.test(e.message) ? e.message : 'The assistant could not answer just now. Please try again in a moment.' }]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className="ai-panel" role="dialog" aria-label="Pulse assistant">
      <div className="ai-head">
        <div className="flex items-center gap-2 min-w-0">
          <span className="ai-badge"><Sparkles className="w-4 h-4" /></span>
          <div className="min-w-0">
            <p className="text-sm font-bold leading-tight" style={{ color: 'var(--ink)' }}>Pulse Assistant</p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button type="button" onClick={() => { setMessages([]); setChatId(`${Date.now()}`); setShowRecent(false); inputRef.current?.focus(); }} className="ai-x" aria-label="Start a new conversation" title="New conversation"><SquarePen className="w-4 h-4" /></button>
          <button type="button" onClick={() => { setRecent(readSaved(userId)); setShowRecent((v) => !v); }} className={`ai-recent ${showRecent ? 'on' : ''}`} aria-label="Recent conversations" title="Your last three conversations"><History className="w-4 h-4" /><span>Recent</span></button>
          <button type="button" onClick={onClose} className="ai-x" aria-label="Close the assistant" title="Close"><X className="w-4 h-4" /></button>
        </div>
      </div>
      {showRecent && (
        <div className="ai-recent-list">
          {recent.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--ink-3)' }}>No earlier conversations yet.</p>
          ) : (
            recent.map((c) => (
              <button key={c.id} type="button" onClick={() => { setMessages(c.messages as Msg[]); setChatId(c.id); setShowRecent(false); inputRef.current?.focus(); }} className={`ai-recent-item ${c.id === chatId ? 'on' : ''}`}>
                <span className="ai-recent-title">{c.title}</span>
                <span className="ai-recent-when">{when(c.updatedAt)} · {c.messages.filter((m) => m.role === 'user').length} question{c.messages.filter((m) => m.role === 'user').length === 1 ? '' : 's'}</span>
              </button>
            ))
          )}
        </div>
      )}

      <div className="ai-body">
        {messages.length === 0 && (
          <div className="ai-intro">
            <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Hello, how can I help?</p>
            <p className="text-xs mt-1" style={{ color: 'var(--ink-2)' }}>Ask about your work, your scores or how Pulse works.</p>
            <div className="mt-3 flex flex-col gap-2">
              {STARTERS.map((s) => (
                <button key={s} type="button" onClick={() => send(s)} className="ai-starter">{s}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, n) =>
          m.role === 'user' ? (
            <div key={n} className="ai-row ai-row-user"><div className="ai-bubble ai-user">{m.text}</div></div>
          ) : (
            <div key={n} className="ai-row"><div className={`ai-bubble ai-bot ${m.failed ? 'ai-failed' : ''}`}>{m.failed ? m.text : <ChatMarkdown text={m.text} />}</div></div>
          ),
        )}
        {busy && <div className="ai-row"><div className="ai-bubble ai-bot"><span className="ai-dots"><i /><i /><i /></span></div></div>}
        <div ref={endRef} />
      </div>

      <form className="ai-foot" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
        <textarea
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(draft); } }}
          rows={1}
          maxLength={2000}
          placeholder="Ask anything about Pulse or your work"
          className="ai-input"
        />
        <button type="submit" disabled={busy || !draft.trim()} className="ai-send" aria-label="Send"><Send className="w-4 h-4" /></button>
      </form>
    </div>
  );
}
