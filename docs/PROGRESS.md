# Progress and status

## Done and tested

| Area | Status | How it was verified |
|---|---|---|
| Database layer (Neon/PostgreSQL), migrations, seeding | Done | Real PostgreSQL; restart cycle keeps data and does not re-seed |
| Database-down fallback | Done | Test run with no DB, and a real outage (DB killed, server kept serving words, then reconnected by itself) |
| Hard-word voting (3 different browsers) | Done | Same browser twice counted once; 3rd browser hides; hidden word never dealt in 4000 draws; restore resets votes |
| New Words (once per turn) | Done | Second request refused; new set shares no word with old set |
| Word statistics (offered, selected, guessed, votes, status) | Done | Values checked in the database after a played turn |
| Admin login, sessions, logout, password change, lockout | Done | Wrong password, CSRF header, lockout after 5, hash stored (never plain text) |
| Admin word management (add, bulk add, edit, delete, hide, restore, search, sort, filter) | Done | API tests and real browser (add + delete with confirmation) |
| Feedback inbox, screenshot upload, 3 per hour limit | Done | PNG, fake image, SVG, 2.2 MB file, honeypot, rate limit all tested |
| Announcements (create, edit, publish, unpublish, delete) | Done | Homepage checked in a real browser, including reduced-motion |
| Bengali / English interface (i18n) | Done | English homepage and English game screen contain no Bengali text |
| Separate language rooms, room links switch language | Done | Both directions tested in real browsers |
| English word list | Done | 2,138 words, 20 categories |
| English answer matching | Done | Case, plurals, "icecream", long-word typo; "car" vs "cat" refused |
| Original game | Still works | Original tests pass; two phone-size browsers played Bengali and English rounds |

## Needs you
1. Create the Neon database and add the three variables on Render (`docs/DEPLOY_RENDER_NEON.md`).
2. Decide on the Bengali review list (`docs/BENGALI_WORD_REVIEW.md`).
3. Change the admin password after the first login.

## Not done / honest limits
- **Not tested on Render itself or against Neon itself.** I could not reach your accounts. I tested against a real local PostgreSQL, but Neon's connection string, SSL and sleeping behaviour are handled in code and not yet proven in the cloud. Please run Step 4 of the deploy guide and tell me what you see.
- **Not tested on real phones or in Safari/Firefox.** Browser tests used Chromium with phone-size screens and touch emulation.
- The 3-vote limit uses an anonymous cookie. A person who clears cookies is a new voter. The practical protection is that a vote only works for a word that was really offered to the drawer in a live game.
- "Games played overall" counts from the first run with the database; there is no history before that.
- The English list was written by me, not tested by players. Let the vote system and **Word Statistics** tell you which words need to go.
- Blocked words for nicknames/chat and player moderation are not built (you listed them as future options). The dashboard is split into separate pages so they can be added later.
