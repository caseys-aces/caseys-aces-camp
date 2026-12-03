# Connect the camp website to Casey's Google Sheet

About 5 minutes, done once. Do this signed in to **Casey's** Google account.

When it's done, every registration shows up in the Sheet within a few seconds, with:
- **Families** tab: one row per family, with total and paid/unpaid
- **All campers** tab: one row per camper per week, with health notes and contacts
- **One tab per week**: that week's roster (cancelled families left out)

The Sheet is rewritten by the website, so treat those tabs as read-only. Add your own tabs for notes; they're never touched. Payment status is changed in the website's admin page, and the Sheet follows.

## Steps

1. Go to **sheets.google.com** and create a blank spreadsheet. Name it something like *Casey's Aces 2027 Registrations*.
2. In the menu, click **Extensions → Apps Script**. A code editor opens in a new tab.
3. Delete everything in the editor, then paste in the whole contents of `Code.gs` (Claude will send you the text).
4. On the line `const SECRET = 'CHANGE-ME-...'`, replace the text between the quotes with a long made-up password (for example four random words strung together). Keep the quotes. Save (the disk icon or Cmd+S).
5. Click **Deploy → New deployment**. Click the gear next to "Select type" and choose **Web app**.
   - Description: *camp website*
   - Execute as: **Me**
   - Who has access: **Anyone**
   Click **Deploy**.
6. Google asks to authorize. Click **Authorize access**, pick Casey's account. If you see "Google hasn't verified this app", click **Advanced → Go to (project name)** → **Allow**. That warning appears because it's Casey's own private script, not a published app.
7. Copy the **Web app URL** it shows (it ends in `/exec`).
8. Send that URL and the password from step 4 to whoever is setting up the website. They go in the website's settings as `GOOGLE_SHEET_URL` and `GOOGLE_SHEET_SECRET`.

To test: open the Web app URL in a browser. It should say *Camp sheet connector is running.* Then in the website's admin page, click **Sync to Google Sheet now**.

## Why "Anyone" is safe here

"Anyone" only means the website can reach the script without logging in as Casey. The script refuses anything that doesn't carry the secret password, and it can only write to this one spreadsheet. The spreadsheet itself stays private to Casey (and whoever she shares it with).

## If something changes

- If you edit the script later, use **Deploy → Manage deployments → edit (pencil) → Version: New version → Deploy**, so the URL stays the same.
- To disconnect, delete the deployment in **Manage deployments**, or remove `GOOGLE_SHEET_URL` from the website's settings.
