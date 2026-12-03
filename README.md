# 🎨 BanglaScribble (বাংলা স্ক্রিবল)
> **আঁকো, বোঝাও, জিতে যাও!**

একটি পূর্ণাঙ্গ, রিয়েল-টাইম মাল্টিপ্লেয়ার ড্রয়িং এবং শব্দ অনুমানের ওয়েব অ্যাপ্লিকেশন (Skribbl.io এর মত), যা বিশেষভাবে বাংলা ভাষাভাষী মানুষের জন্য তৈরি।

---

## What is new in version 2

- **Two languages, one app.** Bengali (default) and English. Switch with the selector on the home page, or open `/?lang=en` or `/?lang=bn`. Room links open in the room's language automatically. Public matchmaking and private rooms never mix languages.
- **Community word moderation.** The drawer can press "Too Difficult / Don't Know" on a word. Three votes from different browsers hide it (the threshold is a setting). The drawer can also ask for a new set of three words once per turn.
- **Admin dashboard** at `/admin` (click "Joe" in the home page footer): overview, Bengali/English words, hidden words, word statistics, feedback inbox, announcements, rooms, settings.
- **Feedback form** with optional screenshot (compressed in the browser, checked and re-encoded on the server).
- **Announcement strip** on the home page, edited from the dashboard.
- **Persistent database** (PostgreSQL, built for Neon). Without a database the game still runs from the built-in word files (read-only).

Setup on Render + Neon: see [`docs/DEPLOY_RENDER_NEON.md`](docs/DEPLOY_RENDER_NEON.md).
Word review list for the Bengali words: [`docs/BENGALI_WORD_REVIEW.md`](docs/BENGALI_WORD_REVIEW.md).
Project status and what is left: [`docs/PROGRESS.md`](docs/PROGRESS.md).

### Environment variables

| Name | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL / Neon connection string (optional locally) |
| `ADMIN_PASSWORD` | Initial admin password |
| `SESSION_SECRET` | Long random string |
| `PORT` | Set by Render |

Copy `.env.example` for a template. Never commit a real `.env`.

### How to add a text or a language string

1. Add the key to **both** `public/js/locales/bn.js` and `public/js/locales/en.js`.
2. In HTML use `data-i18n="your.key"`; in JavaScript use `I18N.t('your.key')`.
3. Messages the server sends live in `server/i18n.js` (also both languages).

### Tests

```bash
npm run test:original      # the original game tests (no database needed)
npm run test:fallback      # server without a database
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/db npm run test:backend   # needs a real PostgreSQL; it ERASES that database
```

## ✨ প্রধান বৈশিষ্ট্যসমূহ (Key Features)

1. **কোনো রেজিস্ট্রেশন ছাড়া সরাসরি খেলা**: নাম লিখে যেকোনো ব্রাউজার থেকে সরাসরি খেলা শুরু করা যায়।
2. **পাবলিক ম্যাচমেকিং (Public Matchmaking)**: সারা বিশ্বের যেকোনো খেলোয়াড়ের সাথে স্বয়ংক্রিয়ভাবে রুমে যুক্ত হয়ে খেলার সুবিধা।
3. **প্রাইভেট রুম ও লিংক শেয়ারিং (Private Rooms)**: বন্ধুদের সাথে খেলার জন্য ইউনিক রুম কোড (যেমন: `AB12CD`) এবং সরাসরি ইনভাইট লিংক (`?room=AB12CD`) তৈরি।
4. **৭০০+ সমৃদ্ধ খাঁটি বাংলা শব্দভাণ্ডার**:
   - ১৪টি বিশেষ ক্যাটাগরি: দৈনন্দিন জীবন, খাবার ও পানীয়, বাংলাদেশ ও সংস্কৃতি, গ্রামবাংলা, প্রাণী ও পাখি, ফলমূল ও শাকসবজি, পেশা ও মানুষ, খেলাধুলা, সিনেমা ও বিনোদন, প্রযুক্তি, প্রকৃতি, মজার শব্দ, কঠিন শব্দ, এবং বিখ্যাত ব্যক্তি ও স্থান।
   - ৩টি কাঠিন্যের স্তর (সহজ, মাঝারি, কঠিন)।
5. **বুদ্ধিমান বাংলা ইউনিকোড ও হিন্ট ইঞ্জিন**:
   - বাংলা যুক্তবর্ণ ও কারচিহ্ন ঠিক রেখে অক্ষরের সংখ্যা (`৩ অক্ষর`, `৪ + ৪ অক্ষর`) ও হিন্ট প্রদান (`_ _ _`)।
   - কাছাকাছি উত্তরের জন্য বিশেষ সতর্কবার্তা ("খুব কাছাকাছি! আর একটু চেষ্টা করুন!")।
   - অক্ষরের মাঝের স্পেস ও সাধারণ ভুলের প্রতি সহনশীল তুলনা।
6. **স্মুথ ক্যানভাস ড্রয়িং ইঞ্জিন**:
   - মাউস এবং মোবাইল টাচস্ক্রিন উভয় সাপোর্ট (`touch-action: none`)।
   - ব্রাশ, মুছনি (Eraser), রং ভরাট (Bucket Flood Fill), আনডু (Undo) এবং ক্যানভাস ক্লিয়ার।
   - ১৬টি প্রাণবন্ত রঙের প্যালেট ও ৫টি ব্রাশ সাইজ।
7. **স্বয়ংক্রিয় সাউন্ড এফেক্টস (Web Audio API)**:
   - সঠিক উত্তরের সাউন্ড, টাইমার ব্লিপ, টার্ন শুরুর সাউন্ড এবং পোডিয়াম ফ্যানফেয়ার (কোনো বাহ্যিক অডিও ফাইল লোড করার ঝামেলা নেই)।
   - সহজ মিউট / আনমিউট সুইচ।
8. **বাংলা বর্ণমালা ও কারচিহ্ন সহায়ক (Virtual Bangla Helper)**:
   - পিসিতে বা ফোনে বাংলা কীবোর্ড সেটআপ না থাকলেও সহজে কারচিহ্ন (া, ি, ী, ু, ইত্যাদি) ও যুক্তবর্ণ লেখার সহায়ক ট্রেই।
9. **সম্পূর্ণ রেসপন্সিভ ডিজাইন**:
   - ডেস্কটপ, ল্যাপটপ, ট্যাবলেট এবং স্মার্টফোনে সুন্দরভাবে উপযোগী।

---

## 🚀 কিভাবে প্রজেক্ট চালু করবেন (How to Run)

### ১. ডিপেনডেন্সি ইনস্টল করুন:
```bash
npm install
```

### ২. সার্ভার রান করুন:
```bash
npm start
```
অথবা ডেভেলপমেন্ট মোডে স্বয়ংক্রিয় রিলোড সহ:
```bash
npm run dev
```

### ৩. ব্রাউজারে প্রবেশ করুন:
যেকোনো ব্রাউজারে ওপেন করুন:
```
http://localhost:3000
```

---

## 🧪 স্বয়ংক্রিয় টেস্ট রান করা

প্রজেক্টের ম্যাচমেকিং, সকেট সিঙ্ক এবং ড্রয়িং-গেসিং টেস্ট করার জন্য:
```bash
node test/gameplayTest.js
node test/publicMatchmakingTest.js
```

---

## 📁 প্রজেক্ট স্ট্রাকচার (Project Structure)

```text
banglascribble/
├── package.json               # প্রজেক্ট ডিপেনডেন্সি ও স্ক্রিপ্টস
├── server/
│   ├── server.js              # Express + Socket.IO সার্ভার
│   ├── game/
│   │   ├── RoomManager.js     # পাবলিক ম্যাচমেকিং ও রুম লাইফসাইকেল
│   │   ├── Room.js            # গেম স্টেট মেশিন, টাইমার, স্কোরিং ও টার্ন
│   │   ├── Player.js          # প্লেয়ার মডেল ও অবতার ডেটা
│   │   └── BengaliUtils.js    # বাংলা অক্ষরের গ্রাফিম, হিন্ট ও নরমালাইজেশন
│   └── data/
│       ├── buildWords.js      # ৭০০+ শব্দের কম্পাইলার স্ক্রিপ্ট
│       └── words.json         # ক্যাটাগরিভিত্তিক শব্দভাণ্ডার ডেটাবেস
├── public/
│   ├── index.html             # আধুনিক সিঙ্গেল-পেজ ইন্টারফেস
│   ├── css/
│   │   ├── style.css          # গ্লোবাল থিম, ভ্যারিয়েবল ও লবি ডিজাইন
│   │   └── game.css           # ক্যানভাস, স্কোরবোর্ড, চ্যাট ও রেসপন্সিভ গ্রিড
│   └── js/
│       ├── main.js            # প্রধান অ্যাপ লজিক ও সকেট ইভেন্ট হ্যান্ডলার
│       ├── canvas.js          # স্মুথ ক্যানভাস ড্রয়িং ও ফ্লাড-ফিল ইঞ্জিন
│       ├── chat.js            # চ্যাট ও বাংলা ভার্চুয়াল ট্রেই ম্যানেজার
│       ├── audio.js           # Web Audio API সাউন্ড সিন্থেসাইজার
│       └── avatars.js         # ভেক্টর SVG অবতার জেনারেটর
└── test/
    ├── gameplayTest.js        # সম্পূর্ণ ড্রয়িং ও গেসিং ইন্টিগ্রেশন টেস্ট
    └── publicMatchmakingTest.js # পাবলিক ম্যাচমেকিং টেস্ট
```

---

## 🌐 ক্লাউডে হোস্ট করার সহজ উপায়

এই অ্যাপ্লিকেশনটি Node.js ও Socket.IO নির্ভর। এটি সহজেই যেকোনো প্ল্যাটফর্মে ফ্রি বা কম খরচে হোস্ট করা যায়:
1. **Render.com** (Web Service হিসেবে ডিপ্লয় করুন, Start Command: `npm start`)
2. **Railway.app** (গিটহাব রেপো লিঙ্ক করলেই স্বয়ংক্রিয়ভাবে চালু হয়ে যাবে)
3. **Fly.io** বা **DigitalOcean App Platform** / **VPS**
