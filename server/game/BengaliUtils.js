// server/game/BengaliUtils.js
// Specialized utilities for Bengali language processing in BanglaScribble

const segmenter = new Intl.Segmenter('bn', { granularity: 'grapheme' });

class BengaliUtils {
  /**
   * Split a Bengali word/phrase into natural grapheme clusters (letters with signs/conjuncts)
   * @param {string} text 
   * @returns {string[]}
   */
  static getGraphemes(text) {
    if (!text) return [];
    const normalized = text.normalize('NFC');
    return Array.from(segmenter.segment(normalized), s => s.segment);
  }

  /**
   * Convert Arabic digits to Bengali digits (e.g. 12 -> ১২)
   */
  static toBengaliDigits(num) {
    const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    return String(num).replace(/[0-9]/g, d => bnDigits[Number(d)]);
  }

  /**
   * Get the letter count hint for a word, respecting spaces.
   * e.g., "শহীদ মিনার" -> { count: 8, displayLength: "৪ + ৪ অক্ষর" }
   */
  static getWordStructure(text) {
    const parts = text.trim().split(/\s+/);
    const partLengths = parts.map(part => this.getGraphemes(part).length);
    const totalLetters = partLengths.reduce((a, b) => a + b, 0);
    const displayParts = partLengths.map(l => this.toBengaliDigits(l));

    return {
      totalLetters,
      partLengths,
      hintDisplay: displayParts.join(' + ') + ' অক্ষর'
    };
  }

  /**
   * Generates a masked hint string revealing specified indices of graphemes
   * @param {string} word - The secret word
   * @param {Set<number>|number[]} revealedIndices - Grapheme indices that should be shown
   * @returns {string} - e.g. "বৃ _" or "বি _ না"
   */
  static createHintMask(word, revealedIndices = []) {
    const revealedSet = new Set(revealedIndices);
    const graphemes = this.getGraphemes(word);

    return graphemes.map((char, index) => {
      if (char === ' ') return '  '; // Extra space for word boundary
      if (char === '-' || char === '/') return char;
      if (revealedSet.has(index)) return char;
      return '_';
    }).join(' ');
  }

  /**
   * Normalizes Bengali text for fair comparison:
   * Trims whitespace, collapses inner spaces, removes punctuation, NFC normalize.
   */
  static normalizeGuess(text) {
    if (!text) return '';
    return text
      .normalize('NFC')
      .trim()
      .replace(/[\u200B-\u200D\uFEFF]/g, '') // remove zero-width chars
      .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?"'–—]/g, '')
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  /**
   * Checks if guess matches the target word
   */
  static isMatch(guess, target) {
    const normGuess = this.normalizeGuess(guess);
    const normTarget = this.normalizeGuess(target);
    return normGuess.length > 0 && normGuess === normTarget;
  }

  /**
   * Calculates Levenshtein distance between two strings
   */
  static levenshteinDistance(a, b) {
    const matrix = [];
    for (let i = 0; i <= b.length; i++) {
      matrix[i] = [i];
    }
    for (let j = 0; j <= a.length; j++) {
      matrix[0][j] = j;
    }
    for (let i = 1; i <= b.length; i++) {
      for (let j = 1; j <= a.length; j++) {
        if (b.charAt(i - 1) === a.charAt(j - 1)) {
          matrix[i][j] = matrix[i - 1][j - 1];
        } else {
          matrix[i][j] = Math.min(
            matrix[i - 1][j - 1] + 1, // substitution
            matrix[i][j - 1] + 1,     // insertion
            matrix[i - 1][j] + 1      // deletion
          );
        }
      }
    }
    return matrix[b.length][a.length];
  }

  /**
   * Checks if guess is "close" to the target word (e.g. 1 typo away)
   */
  static isCloseGuess(guess, target) {
    const g = this.normalizeGuess(guess);
    const t = this.normalizeGuess(target);
    if (!g || !t || g === t) return false;

    // Must be at least 3 chars long to trigger close alert
    if (t.length >= 3 && Math.abs(g.length - t.length) <= 1) {
      const dist = this.levenshteinDistance(g, t);
      return dist === 1;
    }
    return false;
  }
}

module.exports = BengaliUtils;
