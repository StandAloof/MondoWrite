// Mots d'un scénario : ce qui s'écrit (en-têtes, actions, dialogues…), sans les notes, sections et synopsis.

import type { Screenplay, ScreenplayElement } from "./model";

const WRITTEN = new Set(["sceneHeading", "action", "character", "parenthetical", "dialogue", "transition", "centered"]);

// --- CJK-aware counting (même logique que manuscript.ts) ---
const CJK_PUNCTUATION = "。，！？：；、《》「」『』【】（）…—·";
const CJK_PUNCT_SET = new Set(CJK_PUNCTUATION.split(""));

// Shared punctuation that counts only when adjacent to CJK
const SHARED_PUNCTUATION = new Set(["\u201c", "\u201d", "\u2018", "\u2019", "\u2026", "\u2014", "\u2013"]); // “ ” ‘ ’ … — –

/** Range check for one CJK character (Han, kana, Hangul, full-width forms, CJK punctuation). */
function isCJKCode(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||   // CJK Unified Ideographs
    (code >= 0x3400 && code <= 0x4dbf) ||   // CJK Extension A
    (code >= 0x20000 && code <= 0x2ebff) || // CJK Extension B-F
    (code >= 0x3040 && code <= 0x309f) ||   // Hiragana
    (code >= 0x30a0 && code <= 0x30ff) ||   // Katakana
    (code >= 0xac00 && code <= 0xd7af) ||   // Hangul syllables
    (code >= 0xf900 && code <= 0xfaff) ||   // CJK Compatibility Ideographs
    (code >= 0xff00 && code <= 0xffef)      // Halfwidth/Fullwidth forms
  );
}

const isCJKChar = (ch: string) => isCJKCode(ch.codePointAt(0)!) || CJK_PUNCT_SET.has(ch);

function isPrimarilyCJK(text: string): boolean {
  if (!text) return false;
  let cjk = 0;
  let total = 0;
  for (const ch of text) {
    if (isCJKChar(ch)) cjk++;
    if (ch.codePointAt(0)! >= 0x20) total++;
  }
  return total > 0 && cjk / total > 0.3;
}

function isAdjacentToCJK(text: string, i: number): boolean {
  const len = text.length;
  if (i > 0 && isCJKChar(text[i - 1])) return true;
  if (i + 1 < len && isCJKChar(text[i + 1])) return true;
  return false;
}

/** Latin words only : `\p{L}` avalerait les sinogrammes voisins (« 15写作 » = 15, puis 写, puis 作). */
const LATIN_WORD = /^[A-Za-z0-9À-ÖØ-öø-ÿĀ-ž]+(?:[’'-][A-Za-z0-9À-ÖØ-öø-ÿĀ-ž]+)*/;
const IS_LATIN_CHAR = /[A-Za-z0-9À-ÖØ-öø-ÿĀ-ž]/;

function countCJKUnits(text: string): number {
  if (!text) return 0;
  let count = 0;
  let i = 0;
  const len = text.length;
  while (i < len) {
    const ch = text[i];
    const isCJK = isCJKChar(ch);
    const isSharedPunct = SHARED_PUNCTUATION.has(ch);

    if (isCJK) {
      count++;
      i++;
    } else if (isSharedPunct && isAdjacentToCJK(text, i)) {
      count++;
      i++;
    } else if (IS_LATIN_CHAR.test(ch)) {
      const match = text.slice(i).match(LATIN_WORD);
      if (match) {
        count++;
        i += match[0].length;
      } else {
        i++;
      }
    } else {
      i++;
    }
  }
  return count;
}

function countWordsInText(text: string): number {
  if (isPrimarilyCJK(text)) return countCJKUnits(text);
  return text.split(/\s+/).filter(Boolean).length;
}

export const elementWords = (el: ScreenplayElement): number => (WRITTEN.has(el.type) ? countWordsInText(el.text) : 0);

export const screenplayWords = (sp: Screenplay | null): number => (sp ? sp.elements.reduce((sum, el) => sum + elementWords(el), 0) : 0);

/** Mots de la scène qui commence à l'élément `from` (jusqu'à `to`, exclu, ou la fin). */
export function sceneWords(sp: Screenplay, from: number, to?: number): number {
  let n = 0;
  for (let i = from; i < (to ?? sp.elements.length); i++) n += elementWords(sp.elements[i]);
  return n;
}
