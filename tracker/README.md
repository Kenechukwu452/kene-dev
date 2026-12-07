# Tracker (kenechukwuogbuagu.dev/tracker/)

A private fitness and diet tracker: body weight, meals with calories and protein, workouts, and
daily habits (water, steps, sleep), with targets, a 90-day weight trend, the last 14 days and a JSON export.

## How it is protected

1. **Google sign-in, one account.** The Google sign-in app stays in *Testing* with only your Gmail as a test user,
   so Google refuses every other account. New sign-ups are switched off in Supabase after your first sign-in.
2. **Allowlist in the database.** Every table's row-level security requires the signed-in account to be in
   `allowed_users` (your user id only) and to own the row. Any other account can read and write nothing, and the
   page signs it out.
3. **Screen-lock PIN (optional).** On a device that is already signed in, the page asks for your PIN when opened
   and after 10 minutes in the background; 5 wrong PINs sign out. This stops someone using your unlocked phone or
   laptop; it is not what protects the data (1 and 2 are).

The page itself is public, but shows nothing until you sign in. It is excluded from search engines (`noindex` and
`robots.txt`) and is not linked from the CV page.

## One-time setup (about 20 minutes)

**Supabase**

1. Sign up at supabase.com (free plan) and create a project; a London (eu-west-2) region keeps the data in the UK.
   Note the project's reference: the `abcdefgh...` part of `https://abcdefgh....supabase.co`.
2. *SQL Editor* → *New query* → paste all of `schema.sql` → *Run*.
3. *Authentication* → *URL Configuration*: set *Site URL* to `https://kenechukwuogbuagu.dev/tracker/` and add the
   same address under *Redirect URLs*.

**Google** (console.cloud.google.com)

4. Create a project (e.g. "Tracker"). *APIs & Services* → *OAuth consent screen* (*Google Auth Platform*):
   *External*, app name "Tracker", your email as support and developer contact. Under *Audience* leave the
   publishing status as **Testing** and add **your Gmail** as the only test user.
5. *Clients* (or *Credentials*) → *Create client* → *Web application*:
   - Authorised JavaScript origins: `https://kenechukwuogbuagu.dev`
   - Authorised redirect URIs: `https://<project-ref>.supabase.co/auth/v1/callback`
   Copy the *Client ID* and *Client secret*.

**Back in Supabase**

6. *Authentication* → *Sign In / Providers* → *Google*: enable, paste the Client ID and Client secret, save.
7. *Project Settings* → *API Keys* (and *Data API* for the URL): copy the **Project URL** and the **anon** /
   **publishable** key into `config.js`. Never use the `service_role` / secret key: `config.js` is public.
   Commit and push the site.
8. Open https://kenechukwuogbuagu.dev/tracker/ and click *Sign in with Google*. You will be told the account is not
   allowed: that is expected, it creates your user. Then, in the *SQL Editor*, run (with your address):

       insert into public.allowed_users (user_id)
       select id from auth.users where email = 'your-address@gmail.com';

9. *Authentication* → *Sign In / Providers*: turn off **Allow new users to sign up**.
10. Sign in again: the tracker opens. Set a PIN under *Targets* if you want the screen lock.

## Notes

- Free Supabase projects are paused after about a week with no activity; restore the project from the dashboard
  if the page stops loading data. Regular use keeps it awake.
- *Export all data (JSON)* at the bottom of the page downloads every row, for backups.
- Typing a food you have logged before fills in its calories and protein.
- `/track/` is a short address that redirects to `/tracker/`.
- The email-and-password sign-in under the Google button is a fallback; it works only if you create a password
  user in *Authentication* → *Users* and allowlist it the same way.
