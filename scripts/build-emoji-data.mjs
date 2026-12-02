// Builds popup/emoji-data.json, the emoji picker's catalog, from pinned public sources:
// - the Unicode emoji list (every fully-qualified emoji, its group and skin-tone variants),
// - CLDR annotations in English and French (names and keywords),
// - emojilib, whose looser keywords make searches like "music" also find 📻 or 🎧.
// EMOJI_VERSION follows what the latest macOS can draw, so the picker never shows an empty box.
import { writeFileSync } from 'node:fs';

const EMOJI_VERSION = '17.0';
const CLDR_VERSION = '49.0.0';
const EMOJILIB_VERSION = '4.0.3';
const LANGUAGES = ['fr', 'en'];

const CLDR = `https://raw.githubusercontent.com/unicode-org/cldr-json/${CLDR_VERSION}/cldr-json`;
const SOURCES = {
  list: `https://www.unicode.org/Public/${EMOJI_VERSION}.0/emoji/emoji-test.txt`,
  emojilib: `https://unpkg.com/emojilib@${EMOJILIB_VERSION}/dist/emoji-en-US.json`,
};
for (const lang of LANGUAGES) {
  SOURCES[`annotations-${lang}`] = `${CLDR}/cldr-annotations-full/annotations/${lang}/annotations.json`;
  SOURCES[`derived-${lang}`] = `${CLDR}/cldr-annotations-derived-full/annotationsDerived/${lang}/annotations.json`;
}

// The macOS palette's categories and order. Unicode's "Component" group (bare skin tones, hair) is left out.
const GROUPS = [
  { id: 'people', name: 'Smileys et personnes', icon: '😀', unicode: ['Smileys & Emotion', 'People & Body'] },
  { id: 'nature', name: 'Animaux et nature', icon: '🐻', unicode: ['Animals & Nature'] },
  { id: 'food', name: 'Nourriture et boissons', icon: '🍔', unicode: ['Food & Drink'] },
  { id: 'activities', name: 'Activités', icon: '⚽', unicode: ['Activities'] },
  { id: 'travel', name: 'Voyages et lieux', icon: '🚗', unicode: ['Travel & Places'] },
  { id: 'objects', name: 'Objets', icon: '💡', unicode: ['Objects'] },
  { id: 'symbols', name: 'Symboles', icon: '🔣', unicode: ['Symbols'] },
  { id: 'flags', name: 'Drapeaux', icon: '🏁', unicode: ['Flags'] },
];

const SKIN_TONE = /[\u{1F3FB}-\u{1F3FF}]/u;

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.text();
}

// Same folding as the picker's search: lower case, no accents, words of two characters or more.
function words(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('œ', 'oe').replaceAll('æ', 'ae')
    .split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1);
}

const raw = Object.fromEntries(await Promise.all(
  Object.entries(SOURCES).map(async ([key, url]) => [key, await download(url)]),
));

// CLDR keys leave out the U+FE0F presentation selector that fully-qualified emoji carry.
const bare = (emoji) => emoji.replaceAll('️', '');
const annotations = Object.fromEntries(LANGUAGES.map((lang) => [lang, {
  ...JSON.parse(raw[`derived-${lang}`]).annotationsDerived.annotations,
  ...JSON.parse(raw[`annotations-${lang}`]).annotations.annotations,
}]));
const emojilib = JSON.parse(raw.emojilib);

const byUnicodeGroup = new Map(GROUPS.flatMap((group) => group.unicode.map((name) => [name, group])));
const output = GROUPS.map(({ id, name, icon }) => ({ id, name, icon, emojis: [] }));
let unicodeGroup = null;
let base = null;
let count = 0;

for (const line of raw.list.split('\n')) {
  const header = /^# group: (.+)$/.exec(line);
  if (header) unicodeGroup = header[1];
  const match = /^[0-9A-F ]+; fully-qualified\s+# (\S+)/.exec(line);
  const group = byUnicodeGroup.get(unicodeGroup);
  if (!match || !group) continue;
  const emoji = match[1];
  count++;

  // Each skin-tone sequence follows the emoji it varies (two-tone handshakes follow 🤝).
  if (SKIN_TONE.test(emoji) && base) {
    (base.v ??= []).push(emoji);
    continue;
  }

  const [fr, en] = LANGUAGES.map((lang) => annotations[lang][bare(emoji)] ?? {});
  const names = [fr.tts?.[0], en.tts?.[0]].filter(Boolean);
  if (!names.length) throw new Error(`no CLDR name for ${emoji}`);
  const nameWords = new Set(names.flatMap(words));
  const keywords = new Set([...(fr.default ?? []), ...(en.default ?? []), ...(emojilib[emoji] ?? [])].flatMap(words));
  for (const word of nameWords) keywords.delete(word);

  base = { c: emoji, n: names[0], s: [...nameWords].join(' '), k: [...keywords].join(' ') };
  output[GROUPS.indexOf(group)].emojis.push(base);
}

writeFileSync('popup/emoji-data.json', `${JSON.stringify({
  emojiVersion: EMOJI_VERSION, cldrVersion: CLDR_VERSION, emojilibVersion: EMOJILIB_VERSION, groups: output,
})}\n`);
console.log(`popup/emoji-data.json: ${count} emoji, ${output.reduce((sum, g) => sum + g.emojis.length, 0)} without skin-tone variants`);
