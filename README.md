# SplitBill

A shared-expense tracker for housemates, friends and travel groups. Add what you paid, choose who it
was for, and the app works out who owes whom and the few payments needed to settle up.

- **Groups** are found by postcode or Group ID. New people need the group PIN, or an invite link or QR code from an admin.
- **Expenses** have an amount, date, description, optional receipt photo, and a split.
- **Splits** are equal, by shares, by percentage or in exact amounts. Admins set the group's usual split;
  any bill can have its own.
- **Balances** are shown month by month or for all time. Months with unpaid debts are flagged.
- **Settling up** takes payments of any amount, with an optional screenshot, and shows what is left.
- **Each bill** has a page with its photo, who pays what, refunds and comments. Everyone can open it.
- **Categories and budgets** show where the money goes and warn from 80% of a monthly limit.
- **Activity** (in History) lists who added, changed or deleted what.
- **Phone notifications**, light and dark colours, and it installs on a phone as a PWA.

## Stack

React 18, Vite and Tailwind 4 in `src/`; Django 4.2, Django REST Framework and SQLite in `backend/`.
Netlify serves the frontend and proxies `/api` and `/media` to the backend.

## Run it locally

Backend, on port 8000:

```
cd backend
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

Frontend, in a second terminal:

```
npm install
npm run dev
```

## Checks

```
npm run lint
npm test
npm run build
cd backend && python manage.py test
```

## Backend settings

All optional environment variables:

| Name | Purpose |
| --- | --- |
| `DJANGO_SECRET_KEY` | Secret key. If unset, one is generated in `backend/.secret_key` (git-ignored). |
| `DJANGO_DEBUG` | `1` shows detailed error pages. Never set it in production. |
| `DJANGO_ALLOWED_HOSTS` | Extra host names, comma separated. |
| `DJANGO_CORS_ORIGINS` | Origins allowed to call the API directly, comma separated. |
| `DJANGO_DB_PATH`, `DJANGO_MEDIA_ROOT` | Where the database and receipt photos live. |
| `DJANGO_ENABLE_PAY_DETAILS` | `1` lets people save bank details. Only turn it on once the whole connection uses HTTPS. |
| `DJANGO_VAPID_KEY_FILE` | Key for notifications. Made on first use in `backend/.vapid_key.pem` (git-ignored). Keep it: without it everyone must turn notifications on again. |
| `DJANGO_PUSH_CONTACT` | Web address or `mailto:` that push services can use to reach you. |

## Deploying

The frontend and backend must be released together. On the server:

1. Back up `db.sqlite3`. The PIN migration cannot be reversed.
2. `pip install -r requirements.txt`
3. `python manage.py migrate`
4. Restart the backend, then deploy the frontend.

Notifications need the server to reach the internet over HTTPS. On iPhone they only work once the app has
been added to the Home Screen (iOS 16.4 or later).

`netlify.toml` and `public/_redirects` send `/api` to the server over plain HTTP, so PINs are not encrypted on that
stretch. Give the server HTTPS and change both files before turning on bank details.

## Who can do what

| Action | Who |
| --- | --- |
| Add expenses and members | Any member |
| Edit, delete or custom-split an expense; delete a refund | Whoever added it, or an admin |
| Add refunds and comments | Any member. You can delete your own comments, and admins any |
| Set categories, group budgets, move dates and invite links | Admins |
| Set a personal budget | You; nobody else sees it |
| See someone's bank details | People who owe them, while they owe them |
| Clear debts that cancel out | Either person, or an admin |
| Set how bills are normally split | Admins |
| Record a payment you made | You; it counts once confirmed |
| Record a payment for someone else | The person who was paid, or an admin; it counts at once |
| Confirm, refuse or undo a payment | The person who was paid, or an admin |
| Cancel a payment still waiting | Whoever recorded it |
| Edit the group, change its PIN, reset PINs, remove members, appoint admins | Admins |

Admins cannot confirm a payment they made themselves, unless the person they paid has not joined yet.

## How payments work

- Balances only change when a payment is confirmed.
- Money goes to the oldest unpaid month first, and one payment can cover several months.
- Debts in opposite directions between the same two people become one, and paying the difference clears both.
- Nobody can record more than is owed, counting payments still waiting.
- Undoing a confirmed payment brings the debt back and leaves the payment waiting.

## Refunds, days and moving

- A refund is shared like its bill and follows changes to it. Refunds cannot add up to more than the bill.
- *Split by days* counts each person's days in a period: half the days means half their usual part.
- New bills leave out anyone who was not living there on the bill's date. Older bills do not change.

## How the group split works

With percentages and exact amounts, anyone set to *Rest* shares what is left equally: one person on 10%
and three on Rest gives 10 / 30 / 30 / 30.

Every bill stores its own split. Changing the group split updates bills that follow it, except:

- bills with a custom split;
- bills in settled months, meaning any payment was recorded or nobody owes anything;
- people who joined after the bill's date, who are not added to it.

Five wrong PINs lock that account for 15 minutes. If someone forgets theirs, an admin can use
**Members > name > Reset PIN**.
