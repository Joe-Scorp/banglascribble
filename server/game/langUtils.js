// Picks the right text helper (hints, answer matching) for a room's language.
const BengaliUtils = require('./BengaliUtils');
const EnglishUtils = require('./EnglishUtils');
module.exports = (lang) => (lang === 'en' ? EnglishUtils : BengaliUtils);
