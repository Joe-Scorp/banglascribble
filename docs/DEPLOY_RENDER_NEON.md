# Deploying on Render with a Neon database

Your game keeps running on Render exactly like before. The only new thing is a free **Neon** PostgreSQL database that stores words, votes, feedback and announcements, so nothing is lost when Render restarts.

**Safe to do in any order:** until `DATABASE_URL` is set the site still works. It plays from the built-in word lists, and the admin dashboard shows a red "no database" banner.

## Step 1. Create the Neon database (about 3 minutes, free)

1. Go to https://neon.tech and sign up (GitHub or Google login is fine).
2. Click **Create project**. Name it `banglascribble`. Pick the region closest to your Render region (for example *Singapore* if your Render service is in Singapore). Leave the rest as default.
3. On the project dashboard click **Connect** (top right).
4. Make sure **Connection pooling** is switched **on**, and copy the **connection string**. It looks like:
   `postgresql://neondb_owner:xxxx@ep-something-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
5. Keep that string private. Anyone who has it can read and change your data.

You do **not** create any tables. The server creates them by itself on first start and loads the Bengali and English words.

## Step 2. Add the environment variables on Render

Render dashboard -> your service -> **Environment** -> **Add Environment Variable**:

| Name | Value |
|---|---|
| `DATABASE_URL` | the Neon connection string from Step 1 |
| `ADMIN_PASSWORD` | your admin password (see the note below) |
| `SESSION_SECRET` | a long random string. Generate one: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |

Click **Save changes**. Render redeploys automatically.

## Step 3. Push the new code to GitHub

Upload/commit this project to your repository as usual. `.env` files are ignored by `.gitignore`, and nothing in the code contains a password or connection string. Render builds with `npm install` and starts with `npm start`. If Render asks for a Node version, use 20 or newer.

## Step 4. Check that it works

1. Open `https://YOUR-SITE.onrender.com/api/info`. You should see `"database":"connected"`, about 2049 Bengali and 2138 English words.
2. Open your site and click the word **Joe** in the footer. Log in with `ADMIN_PASSWORD`.
3. The **Overview** page should show no red banner.
4. Add a test word, then refresh the page: it is still there.

## Admin password

- The password only ever lives in the `ADMIN_PASSWORD` variable on Render. It is **not** in the code.
- Because it was shared in a chat message, I recommend you **change it** after your first login: Admin -> **Settings** -> *Change admin password*. The new password is stored as a salted hash in the database and replaces the Render variable.
- If you ever forget it: delete the `admin_password` row from the `app_settings` table in Neon's SQL editor (`DELETE FROM app_settings WHERE key='admin_password';`). The `ADMIN_PASSWORD` variable on Render works again.
- After 5 wrong attempts from one address the login is locked for 15 minutes.

## Things worth knowing

- **Neon free plan sleeps** after a few minutes without traffic. The first request after that can take about a second longer. The server reconnects by itself.
- **If Neon is unreachable** the game keeps working from the built-in word lists. Admin edits, voting and feedback show a clear error instead of pretending to save. The server reconnects on its own every 30 seconds, no restart needed.
- **Game rooms live in memory** (as before). A Render restart ends running games. Words, votes, feedback and announcements are safe in the database.
- **One server instance:** word edits show up in the game immediately on that instance, and every 60 seconds on any other instance, so you can scale later.
- **Screenshots** from the feedback form are stored in the database (compressed to roughly 300-500 KB each). Delete handled feedback regularly to keep the free 0.5 GB plan small.
- The original word files (`words.json`, `words_en.json`) are only the **starting data**. They are copied into the database once. Editing those files later does **not** change a live game; use the dashboard.
