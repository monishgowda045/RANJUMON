# Ranjumon

Our private list of places to go. Phone-first web app. Static files on GitHub Pages, login and data on Supabase (free plan).

## Setup (about 20 minutes, one time)

### 1. Create the Supabase project
1. Go to supabase.com, sign in, click **New project**.
2. Name it `ranjumon`, pick region **Mumbai (ap-south-1)** (or closest to you), set a database password and save it somewhere.

### 2. Create the database
1. Open `supabase/setup.sql` and change the two example emails and names near the top to your real ones (lowercase emails).
2. In Supabase, go to **SQL Editor > New query**, paste the whole file, click **Run**. It should say "Success". It is safe to run again later.

### 3. Lock down login
1. **Authentication > Sign In / Providers**: turn **off** "Allow new users to sign up". Keep Email enabled.
2. **Authentication > Users > Add user > Create new user**: add your email with a password, tick **Auto Confirm User**. Do the same for her email.
   These must be the same two emails you put in `setup.sql`.

### 4. Add the keys to the app
1. **Project Settings > API Keys**: copy the **Project URL** and the **Publishable key** (`sb_publishable_...`). The older "anon" key also works.
2. Paste both into `config.js`. These are meant to be public. Never paste the **secret** / service_role key anywhere in this repo.

### 5. Put it on GitHub Pages
1. Create a new GitHub repo (it must be **public** for free Pages; your data stays private, only the code is visible).
2. Push every file in this folder, including `.github/` and `.nojekyll`.
3. Repo **Settings > Pages**: Source = **Deploy from a branch**, Branch = `main`, folder = `/ (root)`. Save.
4. After a minute your app is at `https://<your-username>.github.io/<repo-name>/`.

### 6. Turn on the keep-alive ping
1. Repo **Settings > Secrets and variables > Actions > New repository secret**. Add:
   - `SUPABASE_URL` = your Project URL
   - `SUPABASE_KEY` = your Publishable key
2. **Actions** tab > **Keep Supabase awake** > **Run workflow**. It should go green. After that it runs daily on its own.

### 7. Install on both phones
- **iPhone:** open the link in Safari > Share > **Add to Home Screen**.
- **Android:** open in Chrome > menu (⋮) > **Install app**.
Log in once. It stays logged in.

## How to use
- Top: tap the city name to switch city.
- Chips: tap a category. Tabs: Want to go / Been there.
- Search looks across all categories and both tabs in the current city.
- **＋** to add. Type a name and hit Save. City and category are pre-filled from what you're looking at.
- Fastest way to add from Google Maps: in Maps tap **Share > Copy**, then in Ranjumon tap ＋ and paste into the name box. It splits the name and the link by itself.
- Android only: after installing, Ranjumon shows up in the Google Maps **Share** menu directly.
- Tap a place for details, Open in Maps, mark as been, edit or delete. Tap 🧭 on a row to open Maps directly.
- ⋯ menu: add categories (pick an emoji), delete empty ones, log out.

## Good to know
- **Forgot password:** reset it in Supabase > Authentication > Users > the user > Send password recovery, or delete and re-add the user (places are not lost).
- **Adding a third person:** add their email to `allowed_emails` in SQL Editor and create their user. Nothing else changes.
- **Updating the app:** push changes to GitHub. Phones pick them up on next open (sometimes needs a second open).
- **Backup:** Supabase free plan has no backups. Once in a while, Table Editor > places > Export to CSV.
- **If the ping ever fails** and the project pauses, open the Supabase dashboard and click Restore. Data is kept.
