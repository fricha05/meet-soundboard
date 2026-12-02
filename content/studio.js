// Turns Meet's "Studio sound" off while sounds play: it runs on Google's servers and filters out
// anything that is not speech, applause included. Meet exposes no API for it, so this drives the
// settings dialog itself (More options → Settings → Audio), hidden from the user while it works.
// Once the sounds end it is always turned back on, even if it was off before they started.
const studio = (() => {
  // Icon ligatures and jsname are the same in every language, labels are not.
  const MORE_OPTIONS = 'button[jsname="NakZHc"]';
  const STUDIO_LABEL = /st[uú]dio|noise|bruit/i;
  const RESTORE_DELAY = 800;
  const RETRY_DELAY = 1500;
  const TOAST_ID = 'meet-soundboard-toast';

  let queue = Promise.resolve();
  let isOff = false;
  let restorePending = false;
  let restoreTimer = null;
  let soundsStarted = 0;
  let skipRetryWait = () => {};

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const icon = (el) => el.querySelector('i')?.textContent.trim();

  async function waitFor(find, timeout = 3000) {
    for (const end = Date.now() + timeout; Date.now() < end; await wait(50)) {
      const found = find();
      if (found) return found;
    }
    return null;
  }

  // Meet renders its menus and dialogs in children of <body> next to the app: hide all of those.
  function hideOverlays() {
    const style = document.createElement('style');
    style.textContent = `body > :not(:has(${MORE_OPTIONS})):not(#${TOAST_ID}) { opacity: 0 !important; }`;
    document.head.append(style);
    // Let the closing animation finish unseen before showing them again.
    return () => setTimeout(() => style.remove(), 400);
  }

  // Calls `change(switchEl)` with the Studio sound switch, then closes the dialog.
  // Resolves to what `change` resolved to, or false when the switch could not be reached.
  async function withSwitch(change) {
    if (document.querySelector('[role=dialog][aria-modal=true]')) return false; // the user is in a dialog
    const more = document.querySelector(MORE_OPTIONS);
    if (!more) return false;
    const show = hideOverlays();
    try {
      more.click();
      const item = await waitFor(() => [...document.querySelectorAll('[role=menuitem]')].find((li) => icon(li) === 'settings'));
      if (!item) {
        more.click();
        return false;
      }
      item.click();
      const dialog = await waitFor(() => document.querySelector('[role=dialog][aria-modal=true]'));
      if (!dialog) return false;
      const audioTab = [...dialog.querySelectorAll('[role=tab]')].find((tab) => icon(tab) === 'speaker');
      if (audioTab?.getAttribute('aria-selected') === 'false') audioTab.click();
      const toggle = await waitFor(() => [...dialog.querySelectorAll('[role=tabpanel] [role=switch]')]
        .find((s) => STUDIO_LABEL.test(s.getAttribute('aria-label'))));
      const changed = toggle ? await change(toggle) : false;
      dialog.querySelector('[data-mdc-dialog-action="close"]')?.click();
      return changed;
    } finally {
      show();
    }
  }

  // Flips the switch if needed and resolves to true once Meet shows it in the wanted state.
  const turn = (on) => async (toggle) => {
    const wanted = String(on);
    if (toggle.getAttribute('aria-checked') !== wanted) toggle.click();
    return Boolean(await waitFor(() => toggle.getAttribute('aria-checked') === wanted, 1000));
  };

  function toast(text) {
    document.getElementById(TOAST_ID)?.remove();
    const el = document.createElement('div');
    el.id = TOAST_ID;
    el.setAttribute('role', 'alert');
    el.textContent = text;
    el.style.cssText = `position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%);
      z-index: 2147483647; max-width: min(480px, calc(100vw - 32px)); padding: 12px 16px;
      border-radius: 8px; background: #fff; color: #202124; font: 14px/1.4 system-ui, sans-serif;
      box-shadow: 0 2px 12px rgba(0, 0, 0, .3); cursor: pointer;`;
    el.addEventListener('click', () => el.remove());
    document.body.append(el);
    setTimeout(() => el.remove(), 8000);
  }

  function run(task) {
    queue = queue.then(task).catch((error) => console.warn('[Meet Soundboard] Studio sound', error));
    return queue;
  }

  // Resolves once Studio sound is off, so the sound that follows is not filtered.
  // A restore in progress gives way to it: no retry, no toast, and this sound restores it in turn.
  function suspend() {
    clearTimeout(restoreTimer);
    soundsStarted++;
    skipRetryWait();
    return run(async () => {
      restorePending = true;
      if (isOff) return;
      isOff = await withSwitch(turn(false));
    });
  }

  // Waits a little so back-to-back sounds do not flip the switch each time.
  function release() {
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => run(async () => {
      if (!restorePending) return;
      const startedBefore = soundsStarted;
      const superseded = () => soundsStarted !== startedBefore;
      // Checked again right before the click, so a sound started meanwhile does not get filtered.
      const attempt = () => withSwitch((toggle) => !superseded() && turn(true)(toggle)).catch(() => false);
      // A first failure is often the user being in a Meet dialog, or Meet still rendering.
      let on = await attempt();
      if (!on && !superseded()) {
        await new Promise((resolve) => {
          skipRetryWait = resolve;
          setTimeout(resolve, RETRY_DELAY);
        });
        skipRetryWait = () => {};
        if (!superseded()) on = await attempt();
      }
      // Off is not certain after a failure: let the next suspend look at the switch itself.
      isOff = false;
      if (superseded()) return;
      restorePending = false;
      if (!on) {
        toast("Meet Soundboard n'a pas pu réactiver le Son studio. "
          + "Réactivez-le dans Plus d'options → Paramètres → Audio.");
      }
    }), RESTORE_DELAY);
  }

  return { suspend, release };
})();
