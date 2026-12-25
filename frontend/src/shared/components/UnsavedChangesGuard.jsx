import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from './ConfirmDialog';
import { useUnsavedChangesWarning } from '../hooks/useUnsavedChangesWarning';
import { holdEntry, releaseEntry, isOurTraversal, ownEntryLeftBehind } from '../lib/unsavedHistory';

// While `when` is true: the browser asks before a reload or closing the tab, a click on a link inside the app (the sidebar, the header)
// asks in a dialog before the page is left, and so does the Back button. Back is not a click, and the router here is not a data router
// (no blocker), so the guard adds one history entry for the same page: Back then lands on the same page, which stays mounted, and the
// guard asks. Choosing to leave goes back one more; choosing to stay adds the entry again.
/**
 * @param {{ when: boolean }} props
 */
export function UnsavedChangesGuard({ when }) {
  useUnsavedChangesWarning(when);
  const navigate = useNavigate();
  const [target, setTarget] = useState(/** @type {string | null} */ (null));
  const [backAsked, setBackAsked] = useState(false);

  useEffect(() => {
    if (!when) return;
    function onClick(/** @type {MouseEvent} */ event) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = /** @type {HTMLElement | null} */ (event.target)?.closest?.('a[href]');
      if (!link || link.getAttribute('target') === '_blank' || link.hasAttribute('download'))
        return;
      const url = new URL(/** @type {HTMLAnchorElement} */ (link).href, window.location.href);
      if (url.origin !== window.location.origin) return; // another site: the browser's own prompt covers it
      if (url.pathname + url.search === window.location.pathname + window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      setTarget(url.pathname + url.search + url.hash);
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [when]);

  useEffect(() => {
    if (!when) return;
    holdEntry();
    function onPop() {
      if (isOurTraversal()) return;
      ownEntryLeftBehind(); // Back moved off our entry: it is now the one ahead
      setBackAsked(true);
    }
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      releaseEntry();
    };
  }, [when]);

  return (
    <ConfirmDialog
      open={target !== null || backAsked}
      title="Leave this page?"
      confirmLabel="Leave without saving"
      cancelLabel="Keep editing"
      destructive
      onCancel={() => {
        setTarget(null);
        if (backAsked) {
          setBackAsked(false);
          holdEntry();
        }
      }}
      onConfirm={() => {
        const to = target;
        setTarget(null);
        if (backAsked) {
          setBackAsked(false);
          window.history.back();
        } else if (to) releaseEntry().then(() => navigate(to));
      }}
    >
      <p>What you typed here is not saved yet.</p>
    </ConfirmDialog>
  );
}
