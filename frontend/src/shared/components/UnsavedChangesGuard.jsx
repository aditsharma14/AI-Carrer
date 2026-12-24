import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from './ConfirmDialog';
import { useUnsavedChangesWarning } from '../hooks/useUnsavedChangesWarning';

// While `when` is true: the browser asks before a reload or closing the tab, and a click on a link inside the app (the sidebar, the
// header) asks in a dialog before the page is left (P2-11). The Back button is not stopped (that needs a data router); a form that keeps
// a draft (shared/lib/drafts.js) still has its text when the person comes back.
/**
 * @param {{ when: boolean }} props
 */
export function UnsavedChangesGuard({ when }) {
  useUnsavedChangesWarning(when);
  const navigate = useNavigate();
  const [target, setTarget] = useState(/** @type {string | null} */ (null));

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

  return (
    <ConfirmDialog
      open={target !== null}
      title="Leave this page?"
      confirmLabel="Leave without saving"
      cancelLabel="Keep editing"
      destructive
      onCancel={() => setTarget(null)}
      onConfirm={() => {
        const to = target;
        setTarget(null);
        if (to) navigate(to);
      }}
    >
      <p>What you typed here is not saved yet.</p>
    </ConfirmDialog>
  );
}
