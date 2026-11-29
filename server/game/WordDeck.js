// server/game/WordDeck.js
// One shared "deck" of words for the whole server (all rooms use the same deck).
// Every word that is shown to a drawer is taken out of the deck, so no word comes
// back until every other word has been used. After that the deck is shuffled again,
// and the words used most recently are placed at the very end of the new deck.

const wordData = require('../data/words.json');

const RECENT_COUNT = 60; // words dealt last stay at the back after a reshuffle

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

  refill() {
    const fresh = this.shuffle(this.allWords);
    const recentSet = new Set(this.recent);
    const early = fresh.filter(w => !recentSet.has(w.word));
    const late = fresh.filter(w => recentSet.has(w.word));
    // cards are dealt from the END of the array, so recently used words go first in the array
    this.deck = [...late, ...early];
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
