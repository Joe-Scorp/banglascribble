// server/game/WordDeck.js
// One shuffled "deck" per language, shared by every room of that language.
// A dealt word does not come back until the whole deck has been used. Single words come before phrases.
// The deck follows the WordStore: hidden/deleted words are dropped, new words are mixed in.
const store = require('../services/WordStore');

const RECENT_COUNT = 60;
const PHRASE_DELAY = 0.4;

class WordDeck {
  constructor(lang) {
    this.lang = lang;
    this.allWords = [];
    this.deck = [];
    this.recent = [];
    this.known = new Set();
    this.sync();
  }

  shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  isPhrase(word) { return /[\s-]/.test(word); }

  // Called whenever the word list changes (admin edit, vote hid a word, DB came back).
  sync() {
    const fresh = store.getActive(this.lang);
    const byId = new Map(fresh.map(w => [w.id, w]));
    this.allWords = fresh;
    const hadDeck = this.deck.length > 0 || this.known.size > 0;
    // keep the not-yet-dealt cards that are still valid (using the up-to-date object)
    this.deck = this.deck.filter(w => byId.has(w.id)).map(w => byId.get(w.id));
    if (!hadDeck) { this.known = new Set(fresh.map(w => w.id)); this.refill(); return; }
    // brand-new words are slipped into the undealt cards at random places
    for (const w of fresh) {
      if (!this.known.has(w.id)) {
        const pos = Math.floor(Math.random() * (this.deck.length + 1));
        this.deck.splice(pos, 0, w);
      }
    }
    this.known = new Set(fresh.map(w => w.id));
  }

  refill() {
    const recentSet = new Set(this.recent);
    const keyed = this.allWords.map(w => {
      let key = Math.random();
      if (this.isPhrase(w.word)) key += PHRASE_DELAY;
      if (recentSet.has(w.word)) key += 10;
      return { w, key };
    });
    keyed.sort((x, y) => y.key - x.key); // cards are dealt from the END
    this.deck = keyed.map(k => k.w);
  }

  size() { return this.allWords.length; }
  remaining() { return this.deck.length; }

  draw(exclude = new Set()) {
    if (!this.allWords.length) return null;
    for (let tries = 0; tries < this.allWords.length + 5; tries++) {
      if (this.deck.length === 0) this.refill();
      const w = this.deck.pop();
      if (exclude.has(w.word)) { this.deck.unshift(w); continue; }
      this.recent.push(w.word);
      if (this.recent.length > RECENT_COUNT) this.recent.shift();
      return w;
    }
    return this.allWords[Math.floor(Math.random() * this.allWords.length)];
  }
}

const decks = { bn: new WordDeck('bn'), en: new WordDeck('en') };
store.onChange((lang) => { if (decks[lang]) decks[lang].sync(); });

module.exports = { getDeck: (lang) => decks[lang] || decks.bn, decks };
