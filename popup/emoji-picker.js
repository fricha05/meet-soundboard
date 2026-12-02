// Emoji palette opened from a tile being renamed: the macOS categories, a skin-tone choice, and a
// typo-tolerant search over French and English keywords. The catalog, emoji-data.json, is built by
// scripts/build-emoji-data.mjs and only fetched the first time the palette opens.
const emojiPicker = (() => {
  const TONES = ['', '\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}'];
  const TONE_NAMES = ['Jaune', 'Peau claire', 'Peau moyennement claire', 'Peau légèrement mate', 'Peau mate', 'Peau foncée'];
  const MAX_RESULTS = 160;
  const HAND = { c: '✋', v: TONES.slice(1).map((tone) => `✋${tone}`) };

  let catalog = null;

  function load() {
    catalog ??= fetch('emoji-data.json').then((response) => response.json()).then(({ groups }) => {
      let index = 0;
      for (const group of groups) {
        for (const emoji of group.emojis) {
          emoji.index = index++;
          emoji.names = emoji.s.split(' ');
          emoji.keywords = emoji.k ? emoji.k.split(' ') : [];
        }
      }
      const all = groups.flatMap((group) => group.emojis);
      const vocabulary = [...new Set(all.flatMap((emoji) => [...emoji.names, ...emoji.keywords]))];
      return { groups, all, vocabulary };
    });
    return catalog;
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // --- Search ---

  // Same folding as scripts/build-emoji-data.mjs, so "coeur" finds "cœur" and "fete" finds "fête".
  const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replaceAll('œ', 'oe').replaceAll('æ', 'ae');

  // Optimal string alignment distance (a swap of two neighbours counts as one typo), capped at max + 1.
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let before = null;
    let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      let rowMin = i;
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost);
        if (before && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          row[j] = Math.min(row[j], before[j - 2] + 1);
        }
        rowMin = Math.min(rowMin, row[j]);
      }
      if (rowMin > max) return max + 1;
      before = previous;
      previous = row;
    }
    return previous[b.length];
  }

  function wordScore(word, token) {
    if (token === word) return 10;
    if (token.startsWith(word)) return 6 + word.length / token.length;
    if (word.length >= 3 && token.includes(word)) return 3;
    // Typos are only forgiven past the first letter: "msuic" finds "music", "laugh" does not find "daughter".
    if (word.length < 4 || token[0] !== word[0]) return 0;
    const max = word.length >= 8 ? 2 : 1;
    if (distance(word, token, max) <= max) return 2.5;
    // A typo in what is only the start of the word: "musiq" or "msuic" for "musique".
    if (token.length > word.length && distance(word, token.slice(0, word.length), max) <= max) return 2;
    return 0;
  }

  // Every word of the query must match a name or keyword word of the emoji; name matches weigh more,
  // and a shorter name wins a tie ("drum" puts 🥁 before 🛢️ "oil drum").
  function score(emoji, matches) {
    let total = 0.5 / emoji.names.length;
    for (const scores of matches) {
      let best = 0;
      for (const token of emoji.names) best = Math.max(best, 2 * (scores.get(token) ?? 0));
      for (const token of emoji.keywords) best = Math.max(best, scores.get(token) ?? 0);
      if (!best) return 0;
      total += best;
    }
    return total;
  }

  // Each query word is scored once against every distinct word of the catalog, not once per emoji.
  function search({ all, vocabulary }, query) {
    const words = fold(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!words.length) return [];
    const matches = words.map((word) => new Map(vocabulary
      .map((token) => [token, wordScore(word, token)])
      .filter(([, value]) => value > 0)));
    return all.map((emoji) => ({ emoji, score: score(emoji, matches) }))
      .filter((result) => result.score > 0)
      .sort((a, b) => b.score - a.score || a.emoji.index - b.emoji.index)
      .slice(0, MAX_RESULTS)
      .map((result) => result.emoji);
  }

  // --- Palette ---

  // The variant where every person has the chosen tone; two-tone ones stay in the right-click list.
  function toned(emoji, tone) {
    if (!tone || !emoji.v) return emoji.c;
    return emoji.v.find((variant) => [...variant.matchAll(/[\u{1F3FB}-\u{1F3FF}]/gu)]
      .every(([modifier]) => modifier === TONES[tone])) ?? emoji.c;
  }

  // Calls onPick(emoji) with the chosen emoji, then onClose() however the palette was closed.
  async function open({ onPick, onClose }) {
    const [data, settings] = await Promise.all([load(), loadSettings()]);
    const { groups, all } = data;
    let tone = settings.emojiTone;
    let results = null;

    const backdrop = node('div', 'picker-backdrop');
    const panel = node('div', 'picker');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Choisir un emoji');

    const head = node('div', 'picker-head');
    const input = node('input');
    input.type = 'search';
    input.placeholder = 'Chercher : musique, fête, chat…';
    input.setAttribute('aria-label', 'Chercher un emoji');
    input.autocomplete = 'off';
    const toneButton = node('button', 'picker-tone');
    toneButton.title = 'Teinte de peau';
    head.append(input, toneButton);

    const tones = node('div', 'picker-tones');
    tones.hidden = true;
    TONES.forEach((_, i) => {
      const button = node('button', '', toned(HAND, i));
      button.title = TONE_NAMES[i];
      button.addEventListener('click', () => {
        tone = i;
        tones.hidden = true;
        chrome.storage.local.set({ emojiTone: tone });
        render();
      });
      tones.append(button);
    });

    const tabs = node('nav', 'picker-tabs');
    const body = node('div', 'picker-body');
    const foot = node('div', 'picker-foot');
    const variants = node('div', 'picker-variants');
    variants.hidden = true;
    panel.append(head, tones, tabs, body, foot, variants);
    backdrop.append(panel);

    const sections = groups.map((group) => {
      const tab = node('button', '', group.icon);
      tab.title = group.name;
      tab.addEventListener('click', () => {
        if (input.value) {
          input.value = '';
          render();
        }
        body.scrollTop = sections.find((s) => s.group === group).element.offsetTop - body.offsetTop;
      });
      tabs.append(tab);
      return { group, tab, element: null };
    });

    function emojiButton(emoji) {
      const button = node('button', emoji.v ? 'more' : '', toned(emoji, tone));
      button.dataset.index = emoji.index;
      button.title = emoji.n;
      return button;
    }

    function render() {
      toneButton.textContent = toned(HAND, tone);
      variants.hidden = true;
      const query = input.value.trim();
      results = query ? search(data, query) : null;
      tabs.classList.toggle('searching', Boolean(results));
      if (results) {
        const grid = node('div', 'picker-grid');
        grid.append(...results.map(emojiButton));
        grid.firstChild?.classList.add('first');
        body.replaceChildren(results.length ? grid : node('p', 'picker-empty', 'Aucun emoji trouvé.'));
        describe(results[0], results.length ? 'Entrée pour choisir' : '');
      } else {
        body.replaceChildren(...sections.map((section) => {
          const element = node('section');
          const grid = node('div', 'picker-grid');
          grid.append(...section.group.emojis.map(emojiButton));
          element.append(node('h3', '', section.group.name), grid);
          section.element = element;
          return element;
        }));
        describe(null);
      }
      body.scrollTop = 0;
      highlightTab();
    }

    function describe(emoji, hint) {
      foot.replaceChildren();
      if (!emoji) {
        foot.textContent = 'Clic droit sur un emoji marqué ◢ : autres teintes';
        return;
      }
      foot.append(node('span', 'picker-foot-emoji', toned(emoji, tone)), node('span', 'picker-foot-name', emoji.n));
      if (hint) foot.append(node('kbd', '', hint));
    }

    function highlightTab() {
      const top = body.scrollTop + body.offsetTop + 8;
      let current = sections[0];
      for (const section of sections) if (section.element && section.element.offsetTop <= top) current = section;
      for (const section of sections) section.tab.classList.toggle('active', !results && section === current);
    }

    const emojiAt = (target) => {
      const button = target.closest('button[data-index]');
      return button ? { button, emoji: all[Number(button.dataset.index)] } : null;
    };

    function close() {
      backdrop.remove();
      onClose?.();
    }

    function pick(emoji) {
      onPick(emoji);
      close();
    }

    function showVariants(button, emoji) {
      variants.replaceChildren(...[emoji.c, ...emoji.v].map((variant) => {
        const option = node('button', '', variant);
        option.addEventListener('click', () => pick(variant));
        return option;
      }));
      variants.hidden = false;
      const box = button.getBoundingClientRect();
      const frame = panel.getBoundingClientRect();
      const left = Math.min(box.left - frame.left, frame.width - variants.offsetWidth - 8);
      const below = box.bottom - frame.top + 4;
      const fitsBelow = below + variants.offsetHeight < frame.height - 8;
      variants.style.left = `${Math.max(8, left)}px`;
      variants.style.top = `${fitsBelow ? below : box.top - frame.top - variants.offsetHeight - 4}px`;
    }

    body.addEventListener('click', (event) => {
      const hit = emojiAt(event.target);
      if (hit) pick(toned(hit.emoji, tone));
    });
    body.addEventListener('contextmenu', (event) => {
      const hit = emojiAt(event.target);
      if (!hit?.emoji.v) return;
      event.preventDefault();
      showVariants(hit.button, hit.emoji);
    });
    body.addEventListener('mouseover', (event) => {
      const hit = emojiAt(event.target);
      if (hit) describe(hit.emoji);
    });
    body.addEventListener('scroll', () => {
      variants.hidden = true;
      highlightTab();
    }, { passive: true });
    toneButton.addEventListener('click', () => {
      tones.hidden = !tones.hidden;
    });
    input.addEventListener('input', render);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!variants.hidden || !tones.hidden) {
          variants.hidden = true;
          tones.hidden = true;
        } else {
          close();
        }
      } else if (event.key === 'Enter' && event.target === input) {
        event.preventDefault();
        if (results?.length) pick(toned(results[0], tone));
      }
    });
    panel.addEventListener('click', (event) => {
      if (!variants.contains(event.target)) variants.hidden = true;
      if (!tones.contains(event.target) && event.target !== toneButton) tones.hidden = true;
    });
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });

    document.body.append(backdrop);
    render();
    input.focus();
  }

  return { open };
})();
