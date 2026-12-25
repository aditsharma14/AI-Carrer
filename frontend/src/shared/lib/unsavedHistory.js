// The one history entry the unsaved-changes guard keeps ahead of a form (see UnsavedChangesGuard). Routing is not a data router here, so there
// is no blocker: while a form has unsaved text there is one extra entry for the same page, Back lands on the real one (the page stays
// mounted) and the guard asks. At most ONE such entry exists, and it is taken away again when the form is clean or left, so it never piles up
// and never makes a saved page need two presses of Back.
const MARK = '__unsavedGuard';
let own = false; // our entry is the one on top of the history
let queue = Promise.resolve();
let ours = 0; // traversals we started ourselves: the popstate they raise is not the person pressing Back

export const isOurTraversal = () => ours > 0;
export function ownEntryLeftBehind() {
  own = false;
}

/** Puts the entry on top (once), after any removal still under way. */
export function holdEntry() {
  queue = queue.then(() => {
    if (own) return;
    window.history.pushState({ ...window.history.state, [MARK]: true }, '');
    own = true;
  });
  return queue;
}

/** Takes the entry away again, if it is still the current one. Resolves when the browser has finished going back. */
export function releaseEntry() {
  queue = queue.then(
    () =>
      new Promise((resolve) => {
        const onTop = own && window.history.state?.[MARK];
        own = false;
        if (!onTop) return resolve(undefined);
        ours += 1;
        // The browser always answers history.back() with a popstate; the timer only guarantees that a save is never held up for good if it did not.
        let timer = 0;
        const done = () => {
          window.removeEventListener('popstate', done);
          window.clearTimeout(timer);
          ours -= 1;
          resolve(undefined);
        };
        window.addEventListener('popstate', done, { once: true });
        timer = window.setTimeout(done, 1000);
        window.history.back();
      })
  );
  return queue;
}
