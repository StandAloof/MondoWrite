// Manuscrit d'un roman : un texte par scène, dans l'ordre du Plan. Fonctions pures.
// Sur disque : manuscrit/<id de la carte Scène>.md, du Markdown sans en-tête (le titre reste celui de la carte).

import { withoutChoices } from "./interactive/choices";
import type { CardData } from "./types";
import { plainText } from "./search";

/** Texte de chaque scène, en HTML (format de travail de l'éditeur), par identifiant de carte. */
export type Manuscript = Record<string, string>;

/** Scène sans texte : ni mot, ni image dans le texte (#87 : une scène faite d'une seule image reste écrite). */
export const isBlank = (html: string | undefined) => !html || (plainText(html) === "" && !/<img\b[^>]*\bdata-media=/.test(html));

// --- CJK-aware counting -----------------------------------------------------
// Chinese/Japanese/Korean don't use spaces between words. For CJK text we count
// "characters" (字数): each Han character, kana, and full-width punctuation = 1 unit.
// Latin words/numbers mixed in count as 1 unit each.
// Curly quotes, ellipses, dashes (“” ‘’ … —) count only when adjacent to CJK text.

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

/** Returns true if the text contains a significant proportion of CJK characters. */
function isPrimarilyCJK(text: string): boolean {
  if (!text) return false;
  let cjk = 0;
  let total = 0;
  for (const ch of text) {
    if (isCJKChar(ch)) cjk++;
    if (ch.codePointAt(0)! >= 0x20) total++; // count printable characters
  }
  return total > 0 && cjk / total > 0.3; // 30% threshold
}

/** Checks if a character at position i is adjacent to CJK text. */
function isAdjacentToCJK(text: string, i: number): boolean {
  const len = text.length;
  // Check previous character
  if (i > 0 && isCJKChar(text[i - 1])) return true;
  // Check next character
  if (i + 1 < len && isCJKChar(text[i + 1])) return true;
  return false;
}

/** Counts units for CJK text: characters + full-width punctuation + Latin words + shared punctuation adjacent to CJK.
 * The Latin-word regex is limited to ASCII letters/digits (plus their accents): `\p{L}` alone would
 * swallow the neighbouring Han characters into the same "word" (« 15写作 » counts 15, then 写, then 作). */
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
      // Shared punctuation (curly quotes, ellipsis, dashes) counts when next to CJK
      count++;
      i++;
    } else if (IS_LATIN_CHAR.test(ch)) {
      // Consume the whole Latin word/number (including internal apostrophes/hyphens)
      const match = text.slice(i).match(LATIN_WORD);
      if (match) {
        count++;
        i += match[0].length;
      } else {
        i++;
      }
    } else {
      // Other characters (spaces, ASCII punctuation, etc.) - skip
      i++;
    }
  }
  return count;
}

/** Nombre de mots d'un texte (HTML de l'éditeur).
 * Pour les textes CJK (chinois/japonais/coréen), compte en "caractères" (字数) :
 * chaque sinogramme, kana, ponctuation pleine chasse = 1 unité ;
 * chaque mot/nombre latin mélangé = 1 unité. */
export function countWords(html: string | undefined): number {
  if (!html) return 0;
  const text = plainText(withoutChoices(html));
  if (isPrimarilyCJK(text)) return countCJKUnits(text);
  return text.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

export const totalWords = (manuscript: Manuscript, ids: string[]) => ids.reduce((sum, id) => sum + countWords(manuscript[id]), 0);

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Texte brut replié (sans balises, casse ni accents) d'un HTML, gardé : la Bible le demande pour chaque fiche
 * et chaque scène (400 fiches × 60 scènes recalculaient sinon le même texte 24 000 fois).
 */
const folded = new Map<string, string>();
const FOLDED_LIMIT = 2000;
function foldedText(html: string | undefined): string {
  if (!html) return "";
  let text = folded.get(html);
  if (text === undefined) {
    text = fold(plainText(html));
    if (folded.size >= FOLDED_LIMIT) folded.delete(folded.keys().next().value!);
    folded.set(html, text);
  }
  return text;
}
/** Articles qu'on ne prend jamais pour un prénom (titre « The Mother », « Les Thénardier »…). */
const ARTICLES = new Set(["the", "les", "une", "des", "aux", "der", "die", "das", "los", "las", "una", "uno", "gli"]);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Un trait d'union lie deux mots en un seul : « la mère » n'est pas citée dans « la mère-grand ».
const hasWord = (text: string, word: string) => new RegExp(`(?<![\\p{L}\\p{N}]-?)${escape(word)}(?!-?[\\p{L}\\p{N}])`, "u").test(text);

/**
 * Personnages et lieux cités dans le texte d'une scène : par leur titre entier, ou, pour un personnage,
 * par son prénom (premier mot du titre, s'il fait au moins trois lettres). Sans casse ni accents.
 */
export function detectCards(html: string | undefined, cards: CardData[]): CardData[] {
  const text = foldedText(html);
  if (!text) return [];
  return cards.filter((card) => (card.type === "personnage" || card.type === "lieu") && namesOf(card).some((name) => hasWord(text, name)));
}

/**
 * Cartes du panneau « Cités dans le texte » du Manuscrit (#85) : les personnages et les lieux de `detectCards`, puis
 * les objets nommés par leur titre entier. Les événements et les secrets n'y sont pas : leur titre (« La trahison »)
 * est rarement écrit tel quel. `detectCards` reste tel quel (frise, images, croisements).
 */
export function citedCards(html: string | undefined, cards: CardData[]): CardData[] {
  const text = foldedText(html);
  if (!text) return [];
  return cards.filter((card) => {
    if (card.type === "personnage" || card.type === "lieu") return namesOf(card).some((name) => hasWord(text, name));
    if (card.type !== "objet") return false;
    const title = fold(card.title).trim();
    return title.length >= 3 && hasWord(text, title);
  });
}

/** Les façons dont le texte peut nommer une carte : titre entier, prénom, surnoms (personnage). Repliées. */
export function namesOf(card: CardData): string[] {
  const title = fold(card.title).trim();
  if (!title) return [];
  const names = [title];
  if (card.type === "personnage") {
    const first = title.split(/\s+/)[0];
    // Le prénom seul (« Inès » pour « Inès Morvan »), jamais un article : « The Wolf » serait cité à chaque « the ».
    if (first.length >= 3 && first !== title && !ARTICLES.has(first)) names.push(first);
    for (const nick of (card.fiche?.surnoms ?? "").split(/[,;]/)) if (nick.trim().length >= 2) names.push(fold(nick).trim());
  }
  return [...new Set(names)];
}

/** Nombre de scènes (dans `order`) dont le texte nomme la carte, par son titre entier ou ses autres noms. */
export function scenesNaming(card: CardData, manuscript: Manuscript, order: string[]): number {
  const names = namesOf(card);
  if (names.length === 0) return 0;
  return order.filter((id) => names.some((name) => hasWord(foldedText(manuscript[id]), name))).length;
}

/**
 * Présence d'une carte dans le manuscrit (idée reprise de la Bible du fork de NEO) : nombre de fois où le
 * texte la nomme, et première scène où elle apparaît, dans l'ordre du récit.
 */
export function mentionsIn(card: CardData, manuscript: Manuscript, order: string[]): { count: number; first: string | null } {
  const names = namesOf(card);
  if (names.length === 0) return { count: 0, first: null };
  // Le nom le plus long d'abord : « Inès Morvan » ne compte pas aussi pour « Inès ».
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.sort((a, b) => b.length - a.length).map(escape).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  let count = 0;
  let first: string | null = null;
  for (const id of order) {
    const n = foldedText(manuscript[id]).match(re)?.length ?? 0;
    if (n > 0 && first === null) first = id;
    count += n;
  }
  return { count, first };
}

/**
 * Présence d'une carte dans le livre, pour la Bible (« cité 12 fois, dès la scène 3 ») : `scene` est le rang de
 * la première scène du récit qui la nomme, sans compter les pages du livre (`pages` : titre, dédicace,
 * prologue…). Nommée seulement dans une page : `first` est cette page et `scene` vaut 0.
 */
export function presenceIn(card: CardData, manuscript: Manuscript, order: string[], pages: ReadonlySet<string>): { count: number; first: string | null; scene: number } {
  const all = mentionsIn(card, manuscript, order);
  if (all.count === 0) return { ...all, scene: 0 };
  const story = order.filter((id) => !pages.has(id));
  const first = mentionsIn(card, manuscript, story).first;
  return first ? { count: all.count, first, scene: story.indexOf(first) + 1 } : { ...all, scene: 0 };
}

/**
 * Mots du livre : seulement les textes des scènes qui ont une carte Scène vivante. Les textes sans carte (carte à
 * la corbeille ou supprimée) restent dans le projet mais ne comptent pas dans le volume.
 */
export function bookWords(manuscript: Manuscript, cards: readonly Pick<CardData, "id" | "type">[]): number {
  return cards.reduce((sum, c) => (c.type === "scene" && manuscript[c.id] ? sum + countWords(manuscript[c.id]) : sum), 0);
}

/**
 * Textes dont la carte Scène n'existe plus : ils restent dans le projet, jamais effacés par l'app. Ceux dont la
 * carte est à la corbeille (`trashed`) n'y sont pas : la corbeille les rend avec leur carte, et la liste
 * s'encombrait de chaque scène supprimée.
 */
export function orphanTexts(manuscript: Manuscript, sceneIds: string[], trashed: Iterable<string> = []): string[] {
  const hidden = new Set([...sceneIds, ...trashed]);
  return Object.keys(manuscript).filter((id) => !hidden.has(id) && !isBlank(manuscript[id]));
}
