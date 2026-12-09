# Release notes

Newest first. Each section lists what changed, the files to look at and anything to do when deploying.

## Stage 5 — Find the part on your car: car map and part sheets (December 2026)

A new way into the catalogue for people who know where the problem is but not what the part is
called. It follows the "Mainline" concept site and goes further: 18 systems instead of 10, live
listings and fit for the customer's own car on every sheet, and links into it from the product
page and from search.

### On the home page and at `/parts`

* **A see-through car with 18 numbered pins**, one for each top-level category (Brakes, Filters,
  Engine … EV & Hybrid). The system a pin belongs to is drawn inside the car (engine block,
  radiator, exhaust line, fuel tank, seats …) and lights up when the pin is hovered or chosen.
* Beside the car, a panel for the chosen system: its number and name, one line on what it covers,
  its first six part types with a small drawing each, **View part sheet** and *Shop this system*.
* Under the car, all 18 systems as numbered buttons, so nothing depends on hitting a small pin.
  On a phone the car is wider than the screen and slides sideways; picking a system brings its
  pin to the middle.
* `/parts` has the same finder plus a card for every sheet. It is linked from the category bar
  ("Find by car"), the phone's More menu and the footer.

### The part sheet (`/parts/brakes`, `/parts/engine`, …)

* **A numbered drawing of every part type in the system** on a drawing-sheet background. There are
  176 part drawings in all, one for each part type in the catalogue.
* **Drawing ⇄ Realistic.** One switch changes every part from a line drawing to a shaded,
  coloured rendering of the same part (steel, rubber, glass, fluids), with soft shadows. The
  numbers stay exactly where they were. The choice is remembered on the device.
* **Side by side with the drawing, the same numbers as a list.** Clicking a number on the drawing
  (or a row in the list) opens that part: up to three live listings with photo, brand, part
  number, price, discount and stock, and a link to everything in that category.
* **Tick and add.** Each listing has a tick box. The bar under the list keeps a running count and
  total, and **Add to cart** puts every ticked part in the cart in one go. Parts picked from
  several numbers are added together.
* **Fit for the customer's car.** With a car selected the sheet only shows listings that fit it
  and says "5 fit your car" next to each number; without one it offers **Add my car**.
* **Good to know.** One practical tip per system ("Fitting new pads? Check the disc thickness…")
  with buttons for the parts it mentions; a part on another sheet opens that sheet at that part.
* A small car at the top shows where the system sits; *Previous sheet / All part sheets / Next
  sheet* at the bottom walk through all 18.
* A link such as `/parts/brakes?part=brake-discs` opens the sheet with that part selected.
* Keyboard and screen readers: pins, parts and list rows are buttons with names; Enter or Space
  chooses. With "reduce motion" switched on, the view change is a plain fade.

### Links into the sheets

* **Product page — "Where it sits".** The car with the part's system marked, a drawing of the
  part and **Open the part sheet**.
* **Search results.** When a category is being browsed, a one-line banner ("Not sure which part
  you need?") opens its sheet.

### Hindi and Tamil

Everything above is translated (88 new lines of text; 1,410 in total, none missing). Part and
system names come from the categories, which were already translated.

### How it is built

| | |
|---|---|
| `frontend/src/ui/partglyphs.ts` | The 176 part drawings, each a short list of shapes that name a material instead of a colour, so one definition gives both views |
| `frontend/src/ui/partart.tsx` | Draws a part as a line drawing and as a shaded rendering, one over the other |
| `frontend/src/ui/carmap.tsx` | The car, what is inside it and the pins |
| `frontend/src/lib/partsheets.ts` | The 18 sheets: pin position, which drawing goes with which part type, the description and the tip |
| `frontend/src/ui/partsheet.tsx` | The finder (home and `/parts`), "Where it sits", the search banner |
| `frontend/src/pages/store/Parts.tsx` | `/parts` and `/parts/:slug` |
| `frontend/src/styles/partsheet.css` | All styling for the feature |
| `server/src/api/catalog.ts` | `GET /api/part-sheets/{slug}?vehicle=` — the part types of a system with counts and the three best live listings for each |

* **No database change and nothing to configure.** The sheets read the existing categories and
  products. A part type an admin adds later appears on its sheet automatically (with a plain box
  as its drawing until one is added to `partsheets.ts`); a category that is switched off loses
  its pin.
* The drawings are code, not image files, so they add no downloads and stay sharp at any size.
  They are illustrations, not photographs: the "realistic" view is a shaded rendering. Sellers'
  own product photos are what appear in the listings beside it.

### Tests

* Server: 128 tests (one new: the part-sheet endpoint, with and without a car, hidden listings,
  unknown systems).
* Browser: 14 journeys (two new: car → sheet → switch view → tick → cart, and product page /
  search → sheet).

## Stage 4 — Mechanic login, two tiers, payouts by invoice (December 2026)

### Mechanic counter (`/mechanic`)

A separate sign-in and a separate, deliberately plain screen for garages. A mechanic wants to get
in, order and get back to the car, so:

* **One page, three numbered steps.** 1 Car — the garage's saved cars as big buttons, plus "Other
  car" and "Any car". 2 Part — one large search box (part name or part number) and twelve one-tap
  common parts (brake pads, oil filter, engine oil …). 3 Order — the running order with its total,
  the delivery address, cash-on-delivery / pay-online, and one green **Place order** button.
* **Rows, not pictures.** Each result is one line: name, brand, part number, "Fits this car",
  stock, the trade price with the list price struck through, a quantity stepper and **Add**.
  Nothing has to load before it can be tapped, and nothing moves.
* **No search needed for repeat work.** Before anything is typed the page shows "You order these
  most" and the latest orders with an **Order again** button that refills the order.
* On a phone the order sits below the parts, and a bar at the bottom ("3 in order · ₹1,236 · Go to
  order") keeps it one tap away.
* Works in English, Hindi and Tamil, with the same language button.
* A mechanic who signs in on the normal sign-in page is taken to the counter too; "Regular store",
  "All orders" and "Account" links lead to the full site for returns, invoices and addresses.
* New garages register at `/mechanic/join` (name, garage, mobile, address). Until an admin approves
  them they can order at regular prices; the trade price switches on with approval.

### Two tiers (Admin → Mechanics, Admin → Settings)

* **Admin → Mechanics** lists the garages with tabs (To approve / Approved / Suspended / Rejected),
  search, their order count and spend, and the buttons *Approve as Tier 1*, *Approve as Tier 2*,
  *Reject*, *Suspend*, *Reinstate*. An approved mechanic's tier can be changed from a drop-down at
  any time. The garage gets a notification for each decision; every action is in the audit log.
* **Admin → Settings → Mechanic tiers** holds four numbers: each tier's *discount to the mechanic*
  and *commission charged to the seller*. Shipped defaults (standard commission is 8%):

  | | Mechanic's discount | Commission from seller | Seller keeps |
  |---|---|---|---|
  | Regular shopper | — | 8% | 92% of the price |
  | Tier 1 | 3% | 5% | about 92% of the listed price |
  | Tier 2 (higher) | 5% | 3% | about 92% of the listed price |

  So by default the higher tier gets the bigger discount and the marketplace takes the smaller
  commission — the discount comes out of the marketplace's share, not the seller's. Change the
  four numbers to whatever the business decides; they apply to orders placed afterwards.
* How it is recorded: the order line stores the price actually charged (so GST, the tax invoice,
  refunds and payouts all use the trade price without special cases) and also the list price; the
  order stores the tier and the total discount; the shipment stores the tier's commission rate.
  Sellers see a "Mechanic order" note on such orders. Carts, checkout and order pages show a
  "Trade discount (Tier n)" line.

### Payouts: single settle, bulk payout, invoice by invoice (Admin → Payouts)

* **Single settle** (as before): a *Settle* button per seller.
* **Bulk payout**: tick the *Bulk payout* box, tick the sellers (or the box in the header for all),
  and press *Pay selected*. The sellers are paid together under one batch reference (`PB-…`); each
  still gets its own payout reference. It is all-or-nothing: if anything changed meanwhile, no one
  is paid and the page asks you to refresh.
* **Choose the invoices**: click a seller to open its list of invoices (invoice number, order,
  delivered date, gross, commission, TCS, net), each with a tick box. Untick the ones that should
  not be paid yet — for example one problem invoice out of five — and the rest are paid. This works
  in single settle and in bulk.
* **Hold**: an invoice can also be put *On hold* with a note. It then stays out of every payout
  until someone presses *Release*, so nobody has to remember to untick it each time. The seller
  sees it under "On hold" on their Payouts page.
* A confirmation shows exactly who gets how much, how many invoices are paid and how many are left.

### For developers

* Database: `server/src/migrations/0011_mechanics.sql` (table `mechanics`; `orders.mechanic_tier`,
  `orders.mechanic_discount_paise`; `order_items.list_price_paise`; `fulfilments.payout_hold_note`;
  `payouts.batch_reference`). Applied automatically on start.
* Server: `services/mechanics.ts`, `api/mechanic.ts`; pricing in `services/commerce.ts`
  (`buildQuote` / `placeOrder`); admin routes in `api/admin.ts` (`/api/admin/mechanics`,
  `/api/admin/payouts`, `/api/admin/payouts/bulk`, `/api/admin/fulfilments/{id}/payout-hold`).
* Frontend: `pages/mechanic/MechanicApp.tsx`, `styles/mechanic.css`, `pages/admin/Trade.tsx`.
* Tests: `server/tests/mechanics.test.ts` (tiers, pricing, commission, payouts) and two browser
  journeys (the counter; approving a garage).

### Deploying stage 4

* Website and API: build and deploy. Migration 0011 runs on the first start.
* Nothing to rebuild for Android; the app can open `/mechanic` like any other page.
* Demo garages (only on a database loaded with the demo seed): `ravi.garage@partpilot.test`
  (Tier 2), `imran.motors@partpilot.test` (Tier 1), `newstar.garage@partpilot.test` (waiting for
  approval); password `Demo@12345`.

## Stage 3 — Hindi and Tamil (December 2026)

Buyers and sellers can use the site in **English, हिन्दी or தமிழ்**. The admin portal stays in English.

### What the user sees

* A language button (the "文A" icon with the current language) sits in the dark strip at the very
  top of the store, in the **More** sheet on phones, and in the top bar of the seller portal.
* Picking a language opens a second step — **"Change language?"** — that asks the question in the
  current language *and* in the new one, with **Back** and **Yes, change** buttons. Nothing changes
  until the user confirms, so a mis-tap can't leave someone on a page they cannot read.
* After confirming, the page reloads in the new language. The choice is remembered on that device
  (also inside the Android app) and can be changed back the same way.
* Translated: every page of the store and the seller portal — menus, buttons, forms and their
  error messages, order statuses, the 18 part groups and 176 part types, Indian state names,
  notifications and the messages the server sends back. Dates use Hindi / Tamil month names.
* Left as they are on purpose: product titles and descriptions (seller-entered), brand and vehicle
  names, part numbers, people's names and addresses, ₹ amounts and digits, and the tax invoice
  (a legal document). Push notifications in the phone's notification tray and e-mails are still
  sent in English; the same notification is shown translated inside the site.
* Hindi and Tamil letters use the Noto Sans fonts bundled with the site (about 50 KB and 15 KB,
  downloaded only by people who switch language), so the text looks the same on every phone and
  PC, including ones without Indian fonts installed.

### How it works (for developers)

* Components stay in plain English. The whole app is compiled with a small JSX factory
  (`frontend/src/i18n/jsx-runtime.ts`) that hands each element's text to the translator before
  React renders it, and does nothing at all while the language is English.
* The word lists are `frontend/src/i18n/hi.ts` and `ta.ts`: one line per English text →
  translation (about 1,240 lines each). Sentences with a link, icon or number inside use `{0}`,
  `{1}`; sentences with a name or amount use `{s0}`, `{s1}`.
* `npm run i18n` (in `frontend/`) reads the code, lists any English text that has no translation
  yet, and regenerates `src/i18n/templates.ts` (the patterns for sentences that carry values). Run
  it after adding or changing text. Text that comes from the server is listed in
  `frontend/tools/i18n-server-strings.mjs`.
* To stop a piece of text from being translated, put `translate="no"` on its element.
* A browser journey (`e2e/flows.test.mjs`) covers switching to Hindi with the confirmation and back.

### Please review

The translations were written by me, not by a professional translator. They are natural and
consistent (one word per concept: कार्ट / கார்ட், लिस्टिंग / பட்டியல், रिटर्न / ரிட்டர்ன் …), but
have a Hindi and a Tamil speaker from the business read through the main pages before launch;
any wording can be changed by editing the line in `hi.ts` / `ta.ts`.

### Deploying stage 3

* Website only: build and deploy. No database change, no new setting.
* Android app: nothing to rebuild for this stage (the app shows the website).

## Stage 2 — Indian catalogue, new name and logo, smoother interface (December 2026)

### Partzit: name and logo

* The uploaded logo was redrawn as vector artwork (sharp at every size) in two versions: blue and
  black for white backgrounds, blue and white for the navy header, footer and portal side bar.
  Files: `frontend/src/assets/brand/`. The browser tab icon and the Android launcher icon and splash
  screen use the "P with the gear" mark.
* Every place a customer reads the name now says Partzit: page title, header, footer, sign-in and
  seller pages, error messages, notifications ("Partzit support …"), invoices and e-mails (through
  `PARTPILOT_APP_NAME`, set to `Partzit` in `server/.env`), the Android app name.
* Deliberately **not** renamed, because renaming them would break what is already deployed: the
  `PARTPILOT_*` setting names, database names, the Android app ID `com.harsivautotech.partpilot`,
  the Firebase project, the demo sign-in addresses (`…@partpilot.test`) and the `PP…` order numbers.

### Indian catalogue

| | Before | Now |
|---|---|---|
| Car makes | 7 | 43 — every maker that sells or has sold cars in India in volume, including the ones that left (Ford, Chevrolet, Fiat, Datsun, Daewoo, Opel, Hindustan Motors, Premier …) and the luxury and EV makers |
| Models | 20 | 377, from the Maruti 800, Ambassador and Padmini to the current line-up |
| Variants | 59 | about 1,350. A variant is what decides which part fits: generation × engine × fuel (petrol, diesel, CNG, electric, hybrid) × gearbox (manual, automatic, AMT, CVT, DCT), with its years, engine size and engine code |
| Part groups | 10 | 18. New: Fuel System, Exhaust & Emission, Wheels & Tyres, AC & Heating, Interior, Accessories & Car Care, Tools & Garage Equipment, EV & Hybrid |
| Part types | 27 | 176 (for example Brakes went from 3 types to 12) |
| Brands | 33 | 199: 31 vehicle-maker "genuine" brands and 168 aftermarket brands sold in India |

How it gets into a database:

* The lists live in the code: `server/src/catalog/india_vehicles.ts` (one line per generation, easy
  to read and extend) and `server/src/catalog/india_taxonomy.ts`.
* When the server starts it compares a version number (`master_data_version` in the `settings`
  table) and, if the database is behind, adds what is missing. It **only ever adds**: nothing an
  admin created, renamed or switched off is touched, existing listings and their fitment stay as
  they are, and running it twice changes nothing. On the test database this took under a second.
* It can also be run by hand: `npm run catalog-sync` in `server/`.
* One small database change comes with it: `server/src/migrations/0010_catalog_keys.sql` adds a
  `catalog_key` column to `variants` (how the sync recognises its own rows). It is applied
  automatically on start, like every migration.
* Admin → Vehicles & catalogue shows the totals and draws a make's models only when the make is
  opened, so the page stays quick with the bigger list.
* The car selector lists the popular makes first, then all makes A–Z.
* Search understands the new names. A few model names are also ordinary words ("Spark", "Bolt",
  "Seal", "Nano", "Uno", "Xenon") or just numbers; those only count as a car when the make is typed too.

Please read: the vehicle data was compiled from general knowledge of the Indian market, not from a
licensed fitment database. Years and engine codes are right for the great majority of rows but have
not been checked line by line against manufacturer data. Treat it as a strong starting point and
correct anything your team spots (Admin → Vehicles & catalogue, or the catalogue file).

### Category navigation

* The bar under the header starts with **All categories**. It opens a panel with the 18 groups on
  the left and the chosen group's part types on the right. The bar still lists the groups and
  scrolls sideways.
* The home page grid shows all 18 groups, each with its own drawing (eight new drawings in the
  same style as the existing ones: `frontend/src/assets/art/`).

### Smoother interface

Built to the rules in the motion skills you uploaded. Everything is in
`frontend/src/styles/motion.css` and `frontend/src/ui/motion.tsx`.

* Buttons, chips, tiles, cards and the bottom bar press in slightly the moment they are touched.
* Dialogs grow from the centre and now also animate out (they used to vanish). The content stays
  in place while the box leaves.
* Side sheets (Categories, More, My car, Filters) slide in from the edge and can be **swiped away**
  with a finger: they follow the finger, close on a flick or past a third of the way, and settle
  back otherwise.
* Menus open from the button that owns them; toasts slide up and fade out instead of disappearing.
* The marker under tabs slides to the chosen tab.
* The cart number gives a small bump when something is added.
* Pages fade in on navigation; home page sections rise into view as you scroll; product and
  category pictures fade in when loaded instead of popping.
* Hover effects only run on devices with a mouse, so phones no longer get "stuck" hover states.
* Only position and opacity are animated, so it stays smooth on low-end phones. With the phone's
  "reduce motion" setting on, movement is replaced by short fades.

### Deploying stage 2

* Website and API: build and deploy as usual. The first start applies migration 0010 and loads
  the catalogue (look for "Catalogue updated: …" in the log).
* Set `PARTPILOT_APP_NAME=Partzit` on the server (already done in the `.env` in this package; on
  Cloud Run change the environment variable).
* Android app: name, icon and splash changed, so build a new APK (`npx cap sync android`, then the
  usual build). The app ID is unchanged, so it installs over the old one.

## Stage 1 — fixes from the test round (December 2026)

Nine reported issues. No database change in this stage: deploy the code and it is live.

| # | Reported | What changed | Where |
|---|---|---|---|
| 1 | Unable to create the seller account | The application form now checks every field in the browser before sending, shows each problem under its own field in plain words, and scrolls to the first one (on a phone the problems used to sit off-screen above the Submit button, so nothing seemed to happen). The GSTIN example under the field is now a valid one. Applications have their own request allowance, separate from sign-up. On demo sites a "Fill sample details" link fills the form with made-up details that pass the checks. | `frontend/src/pages/store/Sell.tsx`, `server/src/api/seller.ts`, `server/src/security/ratelimit.ts` |
| 2 | GST calculation showing wrong | "Includes GST" left out the GST inside the delivery charge, so it disagreed with the tax invoice whenever delivery was charged, and it was rounded to whole rupees. It now counts parts and delivery (the same rule as the invoice) and is shown to the paisa in the cart, checkout and order pages. Older orders show the corrected figure too. | `server/src/util.ts` (`gstInShipment`), `server/src/services/commerce.ts`, `server/src/services/invoice.ts`, `server/src/api/orders.ts`, cart / checkout / order pages |
| 3 | Eye icon on "Choose your password" | All three password boxes have the show / hide eye. | `frontend/src/pages/admin/Admins.tsx`, `frontend/src/pages/store/Auth.tsx` |
| 4 | Wrong message when "Repeat new password" is empty | An empty box now says it is empty ("Repeat new password can't be empty."). "Passwords don't match." is only shown for two different passwords. | `frontend/src/pages/admin/Admins.tsx` |
| 5 | Shopper list also lists sellers | The "New shoppers" tile on the admin overview opened the Users page on "All". It now opens the Shoppers tab. | `frontend/src/pages/admin/AdminApp.tsx` |
| 6 | Empty filter shows a blank list | Lists with nothing for the chosen tab show "No data found". | `frontend/src/ui/core.tsx` (`NoData`), admin Sellers / Users / Audit log / Orders / Listing review, seller Listings / Orders, buyer Orders |
| 7 | Search with no result shows a blank list | Same "No data found" line. Search boxes that used to say "Nothing matches …" use the same wording now. | as above, plus Admins, Vehicles & catalogue, Payouts |
| 8 | Exit should ask first | Signing out (the exit button in the seller / admin top bar, "Sign out" in the store menus) asks "Are you sure you want to exit?". In the Android app the Back button on the first page asks the same question before closing the app. | `frontend/src/ui/exitConfirm.tsx`, `frontend/src/layouts/*.tsx`, `mobile/` |
| 9 | "Submit for review" stays on the edit page | After a listing is submitted the seller lands on the Listings page, where it shows as "In review". | `frontend/src/pages/seller/ListingEditor.tsx` |

### Deploying stage 1

* Website and API: build and deploy as usual.
* Android app: the sign-out question works straight away (it is part of the website). The Back-button
  question needs the new native plugin, so build a new APK once:

  ```powershell
  cd mobile
  npm install
  npx cap sync android
  npx cap open android     # then Build -> Build APK(s)
  ```

  An app built before this keeps working exactly as before.
