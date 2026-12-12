# Casey's Aces camp registration site

A small website where families register one or more children for one or more weeks of camp, plus a password-protected admin page for Casey.

## What it does

**For families (`/`)**
- Camp info, pricing, daily schedule and what to bring, all from last year's RegFox page
- One form for the whole family: add each child, tick weeks, pick 4 or 5 days per week
- Two camp sites by age (Edenwilde ages 4–10, Jefferson Township ages 10–16, set in `config.json` under `sites`; add a third by adding a site and its weeks). Weeks stay hidden until a camper's date of birth is entered, then only the weeks at the site(s) that fit their age show. Age is counted on the first day of camp. A camper who fits both can pick weeks at either, but not the same week at both. The server checks all of this again.
- HOA vs non-HOA pricing, automatic $20 sibling discount (per week, for each camper after the first), discount codes (CASEYSACES, MEMBER at 10%), one discount per child (whichever is bigger), same as RegFox
- Shows spots left per week and refuses sign-ups once a week is full
- Health info (allergies, meds, physical and social/emotional notes), pickup list, emergency contact, waiver with typed signature, photo permission
- After registering, a **Download your signed waivers** button opens the family's copy (waiver wording, their choices, drawn signature, date) ready to save as PDF. The link is private to that family. Casey can open any family's copy from the admin page.

**For Casey (`/admin`)**
- Totals: families, campers, camper-weeks, paid, still owed
- Each week's fill level; click a week for its roster (ages, health notes, parent phone)
- Mark families paid / unpaid / cancelled
- **Live Google Sheet in Casey's Drive**: every registration and payment change is copied there within seconds (Families tab, All campers tab, one tab per week). Setup guide: `google/SETUP.md`
- Download any week, or everything, as a CSV backup
- **Logins and activity** tab: give each person their own username and password, with full access (mark payments, manage logins) or view only (see rosters and health notes). Turn a login off or remove it at any time. A log shows who changed which payment or login and when.

**For camp staff (`/checkin`, made for phones)**
- Pick the day (opens on today; arrows jump between camp days). Summer camp shows one list per site for that day (4-day campers are left off Fridays, except in a 4-day-only week); on the caseysaces.com service it shows that day's one-day camps.
- Tap **Check in** as kids arrive. Tap **Check out** at pickup and choose who picked them up from the parent, second contact, pickup list or emergency contact, or type another name (with a warning that they are not on the list). Every step records the time and who did it, and can be undone.
- Counts of not here yet / here now / gone home (tap to filter), name search, and allergy, meds, health notes, no-photos, unpaid and TEST tags. Tap a name for health details, the pickup list and Call/Text buttons for parent and emergency contacts.
- Phones refresh every 20 seconds, so several staff can check kids in at once.
- Any login works. Give counselors a **Check-in only** login (Logins and activity tab): it opens `/checkin` and nothing else, no payments or admin pages. Tip: on iPhone, Share > Add to Home Screen.

## Changing prices, weeks, wording

Everything lives in `config.json`. Weeks, capacity, prices, discount codes, waiver text, refund policy, schedule.

## Running it

Needs Node.js 22 or newer. No other installs.

```
ADMIN_PASSWORD=pick-a-good-one node server.js
```

Then open http://localhost:3000 (family form) and http://localhost:3000/admin (any username, the password above).

`ADMIN_PASSWORD` is the owner's master key: it works with any username that isn't one of the named logins. Keep it private and give everyone else a named login from the Logins and activity tab. Passwords for named logins are stored scrambled (scrypt), never as plain text. After 10 wrong passwords from one address, sign-in is blocked from there for 15 minutes.

Data is saved in `data/camp.db` (a single file). Back it up.

## Main caseysaces.com pages (lessons and one-day camps)

The same app also runs Casey's year-round site. Content (groups, prices, bio, waiver) lives in `site.json`; the code is in `site-server.js` and `public/home.html`, `lessons.html`, `daycamp.html`, `site-admin.html`.

- **Two Render services, one repo.** The camp service (no `SITE_ROLE`) serves the summer camp at `/`. The caseysaces.com service has `SITE_ROLE=main` and `SUMMER_CAMP_URL` (the camp site's address): its front page is the home page, `/admin` goes to `/admin/site`, and the summer camp link goes to the camp site. Each has its own disk and database. Set `MAIN_SITE_URL` on the camp service to send any lesson or one-day camp visitors there. Both can use the same Google Sheet and Stripe account: each service writes only its own tabs, and each needs its own Stripe webhook endpoint.
- **Home** at `/` on the caseysaces.com service (also `/home`).
- **Lessons** at `/lessons/signup`: player, group, day(s), HOA, first month, waiver and signature. With Stripe connected the family pays the first month by card, and Stripe then charges the same card on the 5th of each month (`chargeDay` in `site.json`). In Stripe this shows as a subscription in a "trial" until the next 5th; that is just how the billing date is moved. Families can change their card from their thank-you page (turn on the Customer portal in Stripe: Settings > Billing > Customer portal).
- **One-day camps**: Casey adds them on the admin page (date, ages, prices for 1/2/3 children, optional capacity and flyer) and sets them to Open. Each gets its own page at `/camps/<name-year>`. One card payment at registration.
- **Admin** at `/admin/site` (same logins as the camp admin): players by group with status (active, card failed, not paid yet, stopped), change a player's group/days/price, stop billing after the paid month or now, a weekly schedule, payments, and one-day camps with their registrations.
- **Google Sheet**: a "Lessons" tab and one tab per one-day camp are added to the same sheet. No change to the Apps Script is needed.
- **Stripe webhook** events needed (same endpoint `/api/stripe-webhook`): `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.deleted`.

## Deploying

The live site runs on Render. Pushing to `main` on GitHub should deploy it automatically within a couple of minutes (Render: service > Settings > Auto-Deploy: On Commit). If a change doesn't show up, use Manual Deploy > Deploy latest commit in Render.

## Payments

- **Default:** no card payment on the site. Families are told Casey will send payment instructions, and Casey marks them paid in the admin page.
- **Card payments (Stripe):** set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `PUBLIC_URL`, and families are sent to Stripe's secure checkout after the form. Stripe tells the site when payment succeeds and the family is marked paid automatically. Point a Stripe webhook at `PUBLIC_URL/api/stripe-webhook` for the `checkout.session.completed` event.

## Google Sheet

Set `GOOGLE_SHEET_URL` and `GOOGLE_SHEET_SECRET` after following `google/SETUP.md`. The admin page shows whether the last sync worked and has a "Sync now" button.

## Preview

`python3 tools/build_preview.py` makes `preview.html`, a browser-only demo with sample families, for showing people what it looks like.

## Not built yet

- Confirmation emails to families (needs an email service)
- Families editing or switching weeks themselves (Casey does it for now)
- Before-care sign-up and billing
