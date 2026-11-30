// server/game/WordDeck.js
// One shared "deck" of words for the whole server (all rooms use the same deck).
// Every word that is shown to a drawer is taken out of the deck, so no word comes
// back until every other word has been used. After that the deck is shuffled again,
// and the words used most recently are placed at the very end of the new deck.
// Single words are dealt more often than multi-word phrases (see isPhrase / PHRASE_DELAY).

const wordData = require('../data/words.json');

const RECENT_COUNT = 60; // words dealt last stay at the back after a reshuffle
const PHRASE_DELAY = 0.4; // bigger number = single words come even more often than phrases

class WordDeck {
  constructor(words) {
    this.allWords = words;
    this.deck = [];
    this.recent = [];
    this.refill();
  }

  shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  // Single words (no space or hyphen) are easier to draw and guess, so they get priority:
  // phrases get a "delay" and are mostly dealt later in each pass through the word list.
  isPhrase(word) {
    return /[\s-]/.test(word);
  }

  refill() {
    const recentSet = new Set(this.recent);
    const keyed = this.allWords.map(w => {
      let key = Math.random();
      if (this.isPhrase(w.word)) key += PHRASE_DELAY;
      if (recentSet.has(w.word)) key += 10; // words used most recently go to the very end
      return { w, key };
    });
    // cards are dealt from the END of the array, so sort with the biggest key first
    keyed.sort((x, y) => y.key - x.key);
    this.deck = keyed.map(k => k.w);
  }

  size() {
    return this.allWords.length;
  }

  remaining() {
    return this.deck.length;
  }

  // Deal one word. `exclude` is a Set of words that must not be dealt right now
  // (for example the other words already in the same choice of three).
  draw(exclude = new Set()) {
    for (let tries = 0; tries < this.allWords.length + 5; tries++) {
      if (this.deck.length === 0) this.refill();
      const w = this.deck.pop();
      if (exclude.has(w.word)) {
        this.deck.unshift(w); // put it back at the far end, deal another one
        continue;
      }
      this.recent.push(w.word);
      if (this.recent.length > RECENT_COUNT) this.recent.shift();
      return w;
    }
    // Safety net, should never happen
    return this.allWords[Math.floor(Math.random() * this.allWords.length)];
  }
}

module.exports = new WordDeck(wordData.words);
