import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Calendar, Check, ChevronRight, Clock, ListTodo, Phone, Play, Plus, Sparkles, Trophy, X } from 'lucide-react';
import { usePersonalDashboard } from '../features/tasks/hooks';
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

const TOPICS = {
  work: ['My work', [[ListTodo, 'What tasks are pending for me?'], [AlertTriangle, 'What is overdue or due soon?'], [Clock, 'How many hours did I put in this month?']]],
  score: ['My score', [[Trophy, 'Explain how my score is worked out in simple words'], [Play, 'What should I finish first to raise my score?'], [Check, 'Why did my score change?']]],
  how: ['How Pulse works', [[Sparkles, 'What can I do in Pulse?'], [Calendar, 'How do I ask for more time on a task?'], [Phone, 'How do I log a customer call?']]],
} as const;
const BEAT = 'M0 16h30l6-10 9 22 8-26 7 18 5-4h55';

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
  const me = useSessionStore((st) => st.currentUser);
  const userId = me?.id ?? 'anonymous';
  const navigate = useNavigate();
  const now = usePersonalDashboard().data as any;
  const [topic, setTopic] = useState<keyof typeof TOPICS>('work');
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
    setShowRecent(false);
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

  const fresh = () => { setMessages([]); setChatId(`${Date.now()}`); setShowRecent(false); inputRef.current?.focus(); };
  const stats: [number, string, string, string][] = now ? [
    [(now.open_tasks ?? []).length, 'open now', `/tasks?assignee_id=${userId}`, ''],
    [now.overdue_count ?? 0, 'overdue', `/tasks?assignee_id=${userId}&overdue=true`, now.overdue_count ? 'late' : ''],
    [now.due_this_week_count ?? 0, 'due this week', `/tasks?assignee_id=${userId}&due_this_week=true`, ''],
  ] : [];

  return createPortal(
    <div id="layer">
      <div className="veil" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Pulse assistant">
        <div className={`ai${busy ? ' busy' : ''}`}>
          <header className="aihead">
            <svg className="beat" viewBox="0 0 120 32" aria-hidden="true"><path className="rest" d={BEAT} /><path pathLength={100} d={BEAT} /></svg>
            <div>
              <h2>Hi {me?.full_name?.split(' ')[0] ?? 'there'}</h2>
              <p>{busy ? 'Thinking…' : 'Ask about your work, your scores or how Pulse works.'}</p>
            </div>
            <span className="aitools">
              <button type="button" onClick={fresh} title="New conversation" aria-label="New conversation"><Plus className="w-4 h-4" /></button>
              <button type="button" onClick={() => { setRecent(readSaved(userId)); setShowRecent((v) => !v); }} aria-pressed={showRecent} title="Your last three conversations" aria-label="Recent conversations"><Clock className="w-4 h-4" /></button>
              <button type="button" onClick={onClose} title="Close" aria-label="Close the assistant"><X className="w-4 h-4" /></button>
            </span>
          </header>

          <div className="aibody">
            {showRecent ? (
              recent.length === 0 ? <div className="empty"><b>Nothing yet</b>Your conversations show here.</div> : (
                <div className="aicards">
                  {recent.map((c) => (
                    <button key={c.id} type="button" className="aicard" onClick={() => { setMessages(c.messages as Msg[]); setChatId(c.id); setShowRecent(false); inputRef.current?.focus(); }}>
                      <span><Clock className="w-4 h-4" /></span>
                      <b>{c.title}<small className="block muted">{when(c.updatedAt)}</small></b>
                      <ChevronRight className="i w-4 h-4" />
                    </button>
                  ))}
                </div>
              )
            ) : messages.length === 0 ? (
              <>
                <div className="ainow" aria-label="Your work right now">
                  {stats.map(([n, label, to, late]) => <button key={label} type="button" className={late} onClick={() => { onClose(); navigate(to); }}><b>{n}</b><span>{label}</span></button>)}
                </div>
                <div className="seg" role="group" aria-label="Topic">
                  {(Object.keys(TOPICS) as (keyof typeof TOPICS)[]).map((k) => <button key={k} type="button" aria-pressed={k === topic} onClick={() => setTopic(k)}>{TOPICS[k][0]}</button>)}
                </div>
                <div className="aicards" key={topic}>
                  {TOPICS[topic][1].map(([Icon, q]) => (
                    <button key={q} type="button" className="aicard" onClick={() => send(q)}><span><Icon className="w-4 h-4" /></span><b>{q}</b><ChevronRight className="i w-4 h-4" /></button>
                  ))}
                </div>
              </>
            ) : (
              <div className="talk" aria-live="polite">
                {messages.map((m, n) => (m.role === 'user'
                  ? <p key={n} className="mine">{m.text}</p>
                  : <div key={n} className={`them${m.failed ? ' failed' : ''}`}>{m.failed ? m.text : <ChatMarkdown text={m.text} />}</div>))}
                {busy && <p className="typing" aria-label="Pulse is typing"><i /><i /><i /></p>}
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form className="aiask" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(draft); } }}
              rows={1}
              maxLength={2000}
              placeholder="Ask anything about Pulse or your work"
              aria-label="Your question"
            />
            <button type="submit" disabled={busy || !draft.trim()} aria-label="Send" title="Send"><ChevronRight className="w-4 h-4" /></button>
          </form>
        </div>
      </div>
    </div>,
    document.body,
  );
}
