import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { Modal } from '../../shared/components/Modal';
import { Button } from '../../shared/components/Button';
import { feedbackApi } from './api';

const MAX = 2000;
// On a phone the button would sit on top of the page, so there it is not drawn; the account menu sends this event instead.
export const OPEN_FEEDBACK = 'open-feedback';

// A small "Feedback" button on every signed-in page. The page it was written on travels with the message so the operator knows what the
// note is about; nothing else is collected (the server adds the signed-in user and organization).
export function FeedbackWidget() {
  const location = useLocation();
  const [returnTo, setReturnTo] = useState(/** @type {HTMLElement | null} */ (null)); // set when the account menu opened it
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [rating, setRating] = useState(0);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  // Stable identity: the Modal re-runs its focus handling whenever onClose changes, which would move focus out of the textarea on every
  // keystroke if this were a new function each render.
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const open = (/** @type {any} */ event) => {
      setReturnTo(event.detail?.returnTo ?? null);
      openDialog();
    };
    window.addEventListener(OPEN_FEEDBACK, open);
    return () => window.removeEventListener(OPEN_FEEDBACK, open);
  });

  function openDialog() {
    if (sent) {
      setSent(false);
      setMessage('');
      setRating(0);
    }
    setOpen(true);
  }

  async function submit(/** @type {any} */ event) {
    event.preventDefault();
    if (!message.trim()) {
      setError('Write a message first.');
      return;
    }
    setError('');
    setSending(true);
    try {
      await feedbackApi.submit({
        message: message.trim(),
        ...(rating ? { rating } : {}),
        page: location.pathname,
      });
      setSent(true);
    } catch (err) {
      setError(/** @type {any} */ (err).message || 'Could not send your feedback. Try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="fixed bottom-4 right-4 z-40 flex max-sm:hidden items-center gap-2 rounded-full bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-lg hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
      >
        <MessageSquare size={16} aria-hidden="true" /> Feedback
      </button>

      <Modal open={open} onClose={close} title="Send feedback" returnFocusTo={returnTo}>
        {sent ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">Thank you. We read every note.</p>
            <Button onClick={close}>Close</Button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="feedback-message" className="text-sm font-medium text-slate-700">
                What would you like to tell us?
              </label>
              <textarea
                id="feedback-message"
                value={message}
                maxLength={MAX}
                rows={5}
                onChange={(e) => setMessage(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
              />
              <span className="text-xs text-slate-500">
                {message.length} / {MAX}. Please do not include passwords or other people's personal
                data.
              </span>
            </div>

            <fieldset>
              <legend className="text-sm font-medium text-slate-700">
                How is it going? (optional)
              </legend>
              <div className="mt-1 flex gap-2" role="radiogroup">
                {[1, 2, 3, 4, 5].map((n) => (
                  <label key={n} className="cursor-pointer">
                    <input
                      type="radio"
                      name="feedback-rating"
                      value={n}
                      checked={rating === n}
                      onChange={() => setRating(n)}
                      aria-label={`${n} out of 5`}
                      className="peer sr-only"
                    />
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 text-sm text-slate-700 peer-checked:border-indigo-600 peer-checked:bg-indigo-600 peer-checked:text-white peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-indigo-500">
                      {n}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {error && (
              <p role="alert" className="text-sm text-rose-700">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" loading={sending}>
                Send
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
