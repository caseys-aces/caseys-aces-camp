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
