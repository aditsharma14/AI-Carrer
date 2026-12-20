import { useEffect, useRef, useState } from 'react';
import { m as motion } from 'framer-motion';
import { Send, Sparkles } from 'lucide-react';
import { Button } from '../../shared/components/Button';
import { EmptyState } from '../../shared/components/EmptyState';
import { cn } from '../../shared/lib/cn';
import { fadeUp } from '../../shared/lib/motion';
import { useCoachingChat } from './hooks';
import { PendingApproval } from './PendingApproval';

// A plain request/response chat with the career coach. useCoachingChat creates the
// session on the first message, so opening the page costs nothing.
export function CoachingChatPage() {
  const { messages, sendMessage, isSending, pending, decide, isDeciding } = useCoachingChat();
  const [draft, setDraft] = useState('');
  const bottomRef = useRef(/** @type {any} */ (null));

  useEffect(() => {
    /** @type {any} */ (bottomRef.current)?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length, isSending]);

  function submit(/** @type {any} */ event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || isSending) return;
    sendMessage(/** @type {any} */ (text));
    setDraft('');
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Career coach</h1>
        <p className="mt-1 text-sm text-slate-500">
          Ask about your resume, a role you want, or how to prepare. Answers are AI-generated.
        </p>
      </motion.div>

      <div
        className="min-h-[18rem] space-y-3 rounded-xl border border-slate-200 bg-white p-4"
        role="log"
        aria-live="polite"
        aria-label="Conversation with the career coach"
      >
        {messages.length === 0 && (
          <EmptyState
            icon={Sparkles}
            title="Start a conversation"
            description="For example: What should I improve before applying for backend roles?"
          />
        )}
        {messages.map((message, index) => (
          <div
            key={index}
            className={cn(
              'flex',
              /** @type {any} */ (message).role === 'user' ? 'justify-end' : 'justify-start'
            )}
          >
            <p
              className={cn(
                'max-w-[85%] whitespace-pre-line rounded-2xl px-4 py-2 text-sm',
                /** @type {any} */ (message).role === 'user'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-800'
              )}
            >
              {/** @type {any} */ (message).text}
            </p>
          </div>
        ))}
        {isSending && <p className="text-sm text-slate-400">The coach is typing…</p>}
        <div ref={bottomRef} />
      </div>

      {pending && (
        <PendingApproval
          description={/** @type {any} */ (pending).description}
          onDecide={decide}
          isDeciding={isDeciding}
        />
      )}

      <form onSubmit={submit} className="flex items-end gap-2">
        <label htmlFor="coach-message" className="sr-only">
          Your message
        </label>
        <textarea
          id="coach-message"
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) submit(event);
          }}
          placeholder="Ask the coach…"
          className="w-full resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
        />
        <Button type="submit" disabled={!draft.trim()} loading={isSending}>
          <Send size={15} /> Send
        </Button>
      </form>
    </div>
  );
}
