// server/game/EnglishUtils.js
// English answer matching and hints. Same interface as BengaliUtils.
const store = require('../services/WordStore');
const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });

const lev = (a, b) => {
  const m = [];
  for (let i = 0; i <= b.length; i++) m[i] = [i];
  for (let j = 0; j <= a.length; j++) m[0][j] = j;
  for (let i = 1; i <= b.length; i++) for (let j = 1; j <= a.length; j++) {
    m[i][j] = b[i - 1] === a[j - 1] ? m[i - 1][j - 1] : Math.min(m[i - 1][j - 1] + 1, m[i][j - 1] + 1, m[i - 1][j] + 1);
  }
  return m[b.length][a.length];
};

class EnglishUtils {
  static getGraphemes(text) { return text ? Array.from(seg.segment(text.normalize('NFC')), s => s.segment) : []; }

  static getWordStructure(text) {
    const parts = text.trim().split(/\s+/);
    const lens = parts.map(p => this.getGraphemes(p).length);
    return { totalLetters: lens.reduce((a, b) => a + b, 0), partLengths: lens, hintDisplay: lens.join(' + ') + (lens.length === 1 && lens[0] === 1 ? ' letter' : ' letters') };
  }

  static createHintMask(word, revealed = []) {
    const set = new Set(revealed);
    return this.getGraphemes(word).map((ch, i) => {
      if (ch === ' ') return '  ';
      if (ch === '-' || ch === '/') return ch;
      return set.has(i) ? ch : '_';
    }).join(' ');
  }

  // lowercase, remove accents, drop punctuation (keeps hyphen/apostrophe as separators), collapse spaces
  static normalizeGuess(text) {
    if (!text) return '';
    return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  // Possible singular forms of one word: "cherries"->cherry, "knives"->knife, "boxes"->box, "cats"->cat
  static forms(tok) {
    const f = new Set([tok]);
    if (tok.length > 3 && tok.endsWith('ies')) f.add(tok.slice(0, -3) + 'y');
    if (tok.length > 3 && tok.endsWith('ves')) { f.add(tok.slice(0, -3) + 'f'); f.add(tok.slice(0, -3) + 'fe'); f.add(tok.slice(0, -1)); }
    if (tok.length > 3 && /(ches|shes|xes|sses|zes|oes)$/.test(tok)) f.add(tok.slice(0, -2));
    if (tok.length > 2 && tok.endsWith('s') && !tok.endsWith('ss')) f.add(tok.slice(0, -1));
    return f;
  }

  static sameWord(a, b) {
    if (a === b) return true;
    const fa = this.forms(a);
    for (const x of this.forms(b)) if (fa.has(x)) return true;
    return false;
  }

  static isMatch(guess, target) {
    const g = this.normalizeGuess(guess), t = this.normalizeGuess(target);
    if (!g || !t) return false;
    if (g === t) return true;
    if (g.replace(/ /g, '') === t.replace(/ /g, '')) return true; // "icecream" = "ice cream"
    const gt = g.split(' '), tt = t.split(' ');
    if (gt.length === tt.length && gt.every((w, i) => this.sameWord(w, tt[i]))) return true; // plural / singular
    // one-letter typo, only for long words and never if the guess is itself another real word
    const gc = g.replace(/ /g, ''), tc = t.replace(/ /g, '');
    if (tc.length >= 8 && Math.abs(gc.length - tc.length) <= 1 && lev(gc, tc) === 1 && !store.hasWord('en', g)) return true;
    return false;
  }

  static isCloseGuess(guess, target) {
    const g = this.normalizeGuess(guess).replace(/ /g, ''), t = this.normalizeGuess(target).replace(/ /g, '');
    if (!g || !t || g === t || t.length < 3) return false;
    return Math.abs(g.length - t.length) <= 1 && lev(g, t) === 1;
  }
}

module.exports = EnglishUtils;
