/**
 * Lightweight zero-dependency Arabic contextual shaper & BiDi visual-order helper
 * for selectable-text jsPDF vector output (when rendering with a Unicode TTF font
 * supporting Arabic Presentation Forms-B U+FE70..U+FEFF).
 *
 * Pure ASCII / Latin strings pass through untouched.
 */

const HAS_ARABIC_RE = /[\u0600-\u06FF]/;
const IS_ARABIC_CHAR_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const IS_DIACRITIC_RE = /[\u064B-\u065F\u0670]/;

// [isolated, final, initial, medial] — null means letter does not join to the following (left) letter
const ARABIC_FORMS: Record<string, [string, string, string | null, string | null]> = {
  '\u0621': ['\uFE80', '\uFE80', null, null], // HAMZA
  '\u0622': ['\uFE81', '\uFE82', null, null], // ALEF WITH MADDA
  '\u0623': ['\uFE83', '\uFE84', null, null], // ALEF WITH HAMZA ABOVE
  '\u0624': ['\uFE85', '\uFE86', null, null], // WAW WITH HAMZA ABOVE
  '\u0625': ['\uFE87', '\uFE88', null, null], // ALEF WITH HAMZA BELOW
  '\u0626': ['\uFE89', '\uFE8A', '\uFE8B', '\uFE8C'], // YEH WITH HAMZA ABOVE
  '\u0627': ['\uFE8D', '\uFE8E', null, null], // ALEF
  '\u0628': ['\uFE8F', '\uFE90', '\uFE91', '\uFE92'], // BEH
  '\u0629': ['\uFE93', '\uFE94', null, null], // TEH MARBUTA
  '\u062A': ['\uFE95', '\uFE96', '\uFE97', '\uFE98'], // TEH
  '\u062B': ['\uFE99', '\uFE9A', '\uFE9B', '\uFE9C'], // THEH
  '\u062C': ['\uFE9D', '\uFE9E', '\uFE9F', '\uFEA0'], // JEEM
  '\u062D': ['\uFEA1', '\uFEA2', '\uFEA3', '\uFEA4'], // HAH
  '\u062E': ['\uFEA5', '\uFEA6', '\uFEA7', '\uFEA8'], // KHAH
  '\u062F': ['\uFEA9', '\uFEAA', null, null], // DAL
  '\u0630': ['\uFEAB', '\uFEAC', null, null], // THAL
  '\u0631': ['\uFEAD', '\uFEAE', null, null], // REH
  '\u0632': ['\uFEAF', '\uFEB0', null, null], // ZAIN
  '\u0633': ['\uFEB1', '\uFEB2', '\uFEB3', '\uFEB4'], // SEEN
  '\u0634': ['\uFEB5', '\uFEB6', '\uFEB7', '\uFEB8'], // SHEEN
  '\u0635': ['\uFEB9', '\uFEBA', '\uFEBB', '\uFEBC'], // SAD
  '\u0636': ['\uFEBD', '\uFEBE', '\uFEBF', '\uFEC0'], // DAD
  '\u0637': ['\uFEC1', '\uFEC2', '\uFEC3', '\uFEC4'], // TAH
  '\u0638': ['\uFEC5', '\uFEC6', '\uFEC7', '\uFEC8'], // ZAH
  '\u0639': ['\uFEC9', '\uFECA', '\uFECB', '\uFECC'], // AIN
  '\u063A': ['\uFECD', '\uFECE', '\uFECF', '\uFED0'], // GHAIN
  '\u0640': ['\u0640', '\u0640', '\u0640', '\u0640'], // TATWEEL
  '\u0641': ['\uFED1', '\uFED2', '\uFED3', '\uFED4'], // FEH
  '\u0642': ['\uFED5', '\uFED6', '\uFED7', '\uFED8'], // QAF
  '\u0643': ['\uFED9', '\uFEDA', '\uFEDB', '\uFEDC'], // KAF
  '\u0644': ['\uFEDD', '\uFEDE', '\uFEDF', '\uFEE0'], // LAM
  '\u0645': ['\uFEE1', '\uFEE2', '\uFEE3', '\uFEE4'], // MEEM
  '\u0646': ['\uFEE5', '\uFEE6', '\uFEE7', '\uFEE8'], // NOON
  '\u0647': ['\uFEE9', '\uFEEA', '\uFEEB', '\uFEEC'], // HEH
  '\u0648': ['\uFEED', '\uFEEE', null, null], // WAW
  '\u0649': ['\uFEEF', '\uFEF0', null, null], // ALEF MAKSURA
  '\u064A': ['\uFEF1', '\uFEF2', '\uFEF3', '\uFEF4'], // YEH
};

// LAM + ALEF ligatures [isolated, final]
const LAM_ALEF_LIGATURES: Record<string, [string, string]> = {
  '\u0622': ['\uFEF5', '\uFEF6'], // LAM + ALEF WITH MADDA
  '\u0623': ['\uFEF7', '\uFEF8'], // LAM + ALEF WITH HAMZA ABOVE
  '\u0625': ['\uFEF9', '\uFEFA'], // LAM + ALEF WITH HAMZA BELOW
  '\u0627': ['\uFEFB', '\uFEFC'], // LAM + ALEF
};

function canJoinNext(ch: string | undefined): boolean {
  if (!ch) return false;
  const f = ARABIC_FORMS[ch];
  return Boolean(f && f[2] !== null);
}

function canJoinPrev(ch: string | undefined): boolean {
  if (!ch) return false;
  return Boolean(ARABIC_FORMS[ch]);
}

function shapeArabicWord(word: string): string {
  // Strip combining tashkeel diacritics that confuse jsPDF advance widths
  const chars = [...word].filter((c) => !IS_DIACRITIC_RE.test(c));
  const out: string[] = [];

  for (let i = 0; i < chars.length; i++) {
    const cur = chars[i];
    const prev = i > 0 ? chars[i - 1] : undefined;
    const next = i + 1 < chars.length ? chars[i + 1] : undefined;

    // Handle LAM + ALEF ligatures
    if (cur === '\u0644' && next && LAM_ALEF_LIGATURES[next]) {
      const joinPrev = canJoinNext(prev);
      const lig = LAM_ALEF_LIGATURES[next];
      out.push(joinPrev ? lig[1] : lig[0]);
      i++; // consume ALEF
      continue;
    }

    const forms = ARABIC_FORMS[cur];
    if (!forms) {
      out.push(cur);
      continue;
    }
    const joinPrev = canJoinNext(prev);
    const joinNext = forms[2] !== null && canJoinPrev(next);
    if (joinPrev && joinNext && forms[3]) {
      out.push(forms[3]);
    } else if (joinPrev) {
      out.push(forms[1]);
    } else if (joinNext && forms[2]) {
      out.push(forms[2]);
    } else {
      out.push(forms[0]);
    }
  }
  return out.join('');
}

const MIRROR_BRACKETS: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
};

/**
 * Shapes an Arabic span (contiguous Arabic words + internal numbers/spaces) into visual LTR order
 * so jsPDF renders connected RTL Arabic properly when laying out left-to-right text lines.
 */
function shapeRtlRun(run: string): string {
  // Tokenize into Arabic words, LTR tokens (digits/Latin), and separators
  const tokens = run.match(/[\u0600-\u06FF\u064B-\u065F]+|[A-Za-z0-9.,:%/+\-_]+|\s+|[^\s]/g) || [run];
  const visualTokens: string[] = [];
  for (let i = tokens.length - 1; i >= 0; i--) {
    const tok = tokens[i];
    if (HAS_ARABIC_RE.test(tok)) {
      const shaped = shapeArabicWord(tok);
      visualTokens.push([...shaped].reverse().join(''));
    } else if (tok.length === 1 && MIRROR_BRACKETS[tok]) {
      visualTokens.push(MIRROR_BRACKETS[tok]);
    } else {
      visualTokens.push(tok);
    }
  }
  return visualTokens.join('');
}

export function containsArabicText(text: string): boolean {
  return HAS_ARABIC_RE.test(text);
}

/**
 * Prepares a mixed English + Arabic line for jsPDF `doc.text()`.
 * - Pure Latin/ASCII text is returned unchanged.
 * - Arabic runs inside an English sentence (e.g. `Project: المصنع الاسترشادي (247م × 151م) | Factory: ...`)
 *   are shaped and reversed visually within each Arabic run while preserving surrounding English order.
 */
export function shapeTextForPdf(text: string): string {
  if (!text || !HAS_ARABIC_RE.test(text)) return text;
  // Match strictly contiguous Arabic letter runs (allowing internal spaces, digits, Arabic punctuation, and × between Arabic words)
  // without ever swallowing surrounding English labels, colons, pipes, or Latin dimension units.
  return text.replace(
    /[\u0600-\u06FF][\u0600-\u06FF\u064B-\u065F]*(?:[\s،ـ×\-+]+(?:[\u0600-\u06FF][\u0600-\u06FF\u064B-\u065F]*|\d+(?:\.\d+)?[\u0600-\u06FF]+))*/g,
    (match) => {
      const lead = match.match(/^\s*/)?.[0] || '';
      const trail = match.match(/\s*$/)?.[0] || '';
      const core = match.slice(lead.length, match.length - trail.length);
      if (!IS_ARABIC_CHAR_RE.test(core)) return match;
      return lead + shapeRtlRun(core) + trail;
    }
  );
}
