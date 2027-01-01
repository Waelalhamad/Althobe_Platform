# Project Status

Last updated: 2026-12-26

Read this first in every session. It is the only file that describes what actually exists.
If it disagrees with the code, the code wins — and this file gets fixed in the same PR.

## Current phase

**Phase 3 — Warehouse app, complete: ✅ inventory side built and verified (2026-09-27).**
**Next: try it in practice mode with the real scanner and printer, then hosting.**

Verification: **67 / 67 backend tests** (58 ledger + 9 API), **2 / 2 browser end-to-end tests**
(opening count; transfer · damage · stocktake · adjustment · history · report · users),
typecheck, lint, formatting, build.

**Product options (2026-10-05, ADR-008):** products ثوب / كلابية are built by tapping values of
editable option types — القصة، الزر، السحاب، الكم، القماش، اللون، القياس — on the new «الخيارات»
page; products and variants can be edited, retired and restored.

**Prices (2026-10-06, ADR-009):** each variant has a retail and a wholesale price in USD — set when
creating variants, per variant in the table, or in bulk for a filtered list; shown on the product
page, the scan screen and balances. The suit (الطقم) types موديل الطقم and عدد القطع are in place.


**Photos (2026-10-07, ADR-010):** product photos in the private S3 bucket — uploaded from phone or
PC (shrunk in the browser), tagged with the option values they show; every variant, the product list
and the scan screen show the best-matching photo. **Next for products:** categories.

**كشخة's online store in Syria (2026-12-09 → 2026-12-12, ADR-024):** a complete store, not yet
deployed.

- **The site** (`apps/store`, under `/shop/`; on **kashkha.sy** once its DNS points here: set
  `STORE_HOSTS=kashkha.sy` and `STORE_URL=https://kashkha.sy`, and add it as a Railway custom
  domain): home, all products (filters, search, sort), product page, cart, checkout, the order's
  page with its status, order tracking, about, delivery and contact. Pounds or dollars.
- **Ordering:** cash on delivery, to any of the 14 governorates or collected at the branch. The
  pieces are **held** the moment the order is placed: a delivery from the warehouses first, a
  pickup from the shop first. The till sells only what is not held (the inventory policy now
  allows holds at the store).
- **Staff:** «المتجر» ← «الطلبات» (`orders.manage`: owner, manager, store staff), with a badge for
  new orders. جديد → مؤكد (the agreed delivery fee may be set here) → مع الشحن / جاهز للاستلام →
  تم التسليم: the pieces leave from where they were held and the goods total becomes a receipt of
  the store's open shift (the courier keeps the delivery fee). Cancelling frees the pieces.
- **Settings** («الإعدادات» ← «إعدادات المتجر الإلكتروني», `store.publish`): WhatsApp, phone,
  address, hours, social links, the announcement bar, pickup on/off, and each governorate's fee
  and time (no fee: told on confirmation).
- **Publishing:** from a product's page («المتجر الإلكتروني»); shown only with a Syrian retail
  price. Search engines and WhatsApp get each product's own title, image and data.
- **Tests:** orders 17, store 10 + 4 unit, HTTP 6.
- **Not yet:** the courier as a party that owes us the cash it collects; customer accounts and
  membership points online; returns; electronic payment; releasing unconfirmed orders
  automatically (staff cancel them).

**Costs put right (2026-12-23, ADR-029):** «المخزون ← تعديل الكلفة»: the real cost of pieces in
stock, by product or size, typed or pasted from a sheet; their value moves against 3902 تسوية كلفة
البضاعة, with a log of who, when, why, and each cost before and after.

**Store pricing and price labels (2026-12-22, ADR-028):** «المتجر ← تسعير المحل»: what the store
holds, priced in dollars one by one or many at once (one price, or cost + a percentage); the shop's
own rate, apart from the books'; and a price label, the barcode label's size, for every piece whose
label is missing or shows another price.

**The dollar bought and sold (2027-01-01, ADR-048):** two rates at the shop, «بيع» and «شراء», in the settings; receipts and
invoices in pounds whatever they are paid in.

**Expenses from the drawer (2027-01-01, ADR-047):** «مصروف من الدرج» at the till: how much, on what and why, straight into
the books and the shift.

**The owner's warnings (2027-01-01, ADR-046):** what needs the owner opens over the first page of the day, never over the
till; counted in the header, listed on «اليوم», and answered in place.

**The drawer knows the vouchers (2026-12-31, ADR-045):** whatever is posted on the store boxes while a shift is open is
in what the drawer should hold; «سحبت للدرج» takes money out of the Sham Cash wallet, and the shift shows what is left in it.

**Paying in several ways (2026-12-31, ADR-044):** dollars, pounds and Sham Cash on one bill, change in either money, and
the same for the difference of an exchange and what is paid now of a bill on account.

**Swapping a gift (2026-12-31, ADR-043):** «🔁 تبديل» on a gift: a piece comes back, another goes, and the gift shows
both.

**Debts by Sham Cash (2026-12-30, ADR-042):** part of a bill on account, or a debt, paid into the shop's wallet from the
till or the customer's page.

**Cancelling and correcting a sale (2026-12-30, ADR-041):** «آخر الفواتير» from the till: «إلغاء» (it never was: not
sold, not returned), «تعديل» (back on the till, the right one replaces it), and returns as before.

**Statements of account (2026-12-28, ADR-040):** on a supplier's or customer's page, goods and payments by day
with a PDF to send, short or detailed; payments written later or paid by the owner, undoing one, and
«تمت المطابقة», which the next statement opens on.

**Invoice PDF (2026-12-28, ADR-039):** «📄 PDF للزبون» after a sale and on every receipt: a branded A5 invoice to
share, download, or send in the customer's WhatsApp chat.

**Debts in dollars at the till (2026-12-28, ADR-038):** a customer kept in dollars owes the dollar prices;
part may be paid now in dollars or pounds, and what comes back goes off the account in dollars.

**Selling above the price (2026-12-27, ADR-037):** «المزيد ← بيع بسعر أعلى», in pounds or dollars, for that
bill only; the shift shows how much above, the customer's receipt does not.

**Dollars and Sham Cash at the till (2026-12-27, ADR-036):** «💵 دولار» charges the dollar price itself,
with the rest or the change in either currency; «📱 شام كاش» shows the shop's QR code, and the cashier
confirms once the money is on the shop's phone. The wallet has its own boxes, apart from the drawer.
Refunds can go back the way they were paid. **Next:** the official API, once there is a commercial
account.

**Correcting a drawer, and pieces the system does not have (2026-12-26, ADR-034):** a shift opened on
other money than the last count says why, and closing on 0 is asked about. The owner or the accountant
puts a wrong count («تصحيح المعدود», with its entry) or opening («تعديل المبلغ الافتتاحي») right on
the shift's page, with a log. «قطعة مش موجودة بالسيستم» at the till goes to «عمل المخزون» and comes back
answered. A receipt cost under half of its product's or category's is asked about. Labels are drawn
only while printing. **Next:** vouchers on the store box (an exchange for dollars) are not yet counted
in what the drawer should hold.

**A simpler till, and pieces found without a barcode (2026-12-26, ADR-033):** tap the kind, the
fabric, the colour, the size and what the front looks like; it works without internet, puts the piece on the bill
and prints it a new label. The till shows the bill and one green button; the rest is under «المزيد». What to give
back is asked after the sale (ADR-035), shown and never saved: barcodes were scanned into the old
question before it.
«الإعدادات ← صور المنتجات» sends a whole folder of photos to their products by code.

**A new release says so (2026-12-26):** a page left open notices within minutes that a newer build is
served (`/api/v1/mode` → `release`) and shows «في تحديث جديد للسيستم» in a corner. It never reloads by
itself, waits while a bill or an exchange is on the screen, and «بعدين» hides it for half an hour.

**Exchange, wrong codes, closing the drawer (2026-12-26, ADR-032):** «نقطة البيع ← ↩ إرجاع أو استبدال»:
the sale is found by its number or by scanning the piece; what came back is swapped in one step
(the difference shown, one paper) or paid back; damaged pieces are written off. «بدّل الكود» (stock
home, balances) moves pieces from a wrong code to the right one with their value, no stock
difference. Closing a shift asks for a count of every currency the drawer should hold, and for a
reason when it is more than 10 $ off.

**How the platform is used (2026-12-25, ADR-031):** «الإعدادات ← استخدام المنصة» (owner): each week's
pages, active minutes, error messages, print failures, searches with no result, scan sessions left
unfinished, accounts and computers, beside the week before, with the three things most worth
improving. Nothing typed is recorded; events are kept 90 days, the weeks' numbers for good.

**Supplier bills at the right cost (2026-12-23, ADR-030):** on a supplier's page, «عدّل الدين حسب
الكلفة» brings their bills to the costs put right since (3902 ↔ 2101), and receipts written on the
wrong supplier move to the right one.

**Retail price in dollars (2026-12-21, ADR-027):** each product's retail price in Syria is set in
dollars («المفرق — سوريا ($)»); the till and the online store charge it in pounds at the owner's
rate, rounded up to 100 ل.س (a pound price typed by hand still wins). The till takes Syrian pounds
only, shows the total's dollars, and has «🧮 حاسبة» ($ ↔ ل.س).

**The till without internet (2026-12-21, ADR-026):** the store's till opens and sells through an
outage. It keeps the store's pieces, prices and rates on the computer; a sale with no internet is
kept there, printed with a temporary number «م-1», and sent by itself when the internet is back
(one receipt however often it is sent; the till's price, rate and time). Cash only offline; the
shift cannot close while a sale is still kept; a sale the server refuses (stock held meanwhile) is
shown to a manager to send again or drop. Tests: 4 integration, 1 browser (offline → sell → back).

**Shelves (2026-12-16, ADR-025):** each location has a fixed list of shelves, numbered on «الرفوف»
(aisle-cabinet-shelf, A-2-3). On «الأرصدة» each product is put on one of them (in place, or
everything filtered at once), with a filter by shelf, cabinet or aisle; the cashier's name search
shows the shelf. A note to find pieces by; stock is still counted per location.

**Hiring for كشخة (2026-12-09, ADR-023):** «المالية» ← «التوظيف»: write a job, publish it, and
read the applications from the public careers page (`apps/careers`, under `/jobs/` until its own
domain is set with `CAREERS_HOSTS` / `CAREERS_URL`). The CV is optional. Applications move
جديد ← مراجعة ← مقابلة ← مقبول / مرفوض, with private notes; only `hiring.manage` reads them.
Live at jobs.kashkha.sy (2026-12-10). **Each job's own questions (2026-12-14):** text, number,
choice, yes/no and photos (several, shrunk in the browser, private); the standard fields
required, optional or hidden per job; its own address (jobs.kashkha.sy/model) and message after
applying; the applications list shows the first photo and filters by answers (e.g. height ≥ 175).

**The store receives directly (2026-12-07):** «استلام» works at the store too, for goods on sale
before they reach a warehouse (`docs/inventory.md` policy table).

**Re-audit fixes (2026-10-24):**
- **Approving alone:** with nobody else active who may approve, the asker approves their own
  adjustment or applies their own count. It is marked on it («قرّره لحالو», `self_approved` /
  `applied_alone`). Otherwise four eyes stay.
- **The two «بالطريق» accounts are named for what they hold:**
  - the road location's account: «بضاعة بالطريق — شحنات بين الفروع»;
  - 110599: «تحويلات بين المواقع والفروع».
- **A manual journal line always has a country:** the one chosen, else the account's, else Syria.

**Cost correction (2026-10-24, report F-07; ADR-017 addendum):**
- **Correcting a cost:** «تصحيح الاستلام» also takes the right cost per piece of a line. The pieces
  go back at their cost and in again at the right one, so the stock value and the supplier's bill
  (or the opening balances) change, and the quantity and the profit do not.
- **Limits:** it is refused once a piece of the line has gone, and only those with
  `inventory.adjust.approve` can do it.
- **Warning at receipt:** a receipt now also warns when a cost is more than 15% from what the same
  size already costs in that warehouse.

**Libya as a branch (2026-10-23, ADR-020; report F-04):** WH2 is «مستودع ليبيا» (branch LY), and
every stock posting there is Libya's.
- **Sending:** a transfer to the other branch is a shipment. It leaves for «بالطريق» at once.
- **Receiving:** the other end scans what arrived on «الشحنات» ← «استلام الشحنة». What arrived
  enters at its value, and what did not is «فقد بالشحن» (5104).
- **People kept to a branch:** a user can be kept to one branch (Users ← الفرع), and then sees and
  moves only its stock.

**Gifts (2026-10-23, ADR-019; report F-06):** «🎁 هدية / إكرامية» at each location (owner only):
scan the pieces, and say who received them (kept in a list, with their kind) and why. A shipment
number and a delivery receipt photo are optional. They leave stock to 5212, never to damage.
«الهدايا» lists every gift, with totals per recipient and month.

**«تراجع» (2026-10-23, ADR-018):** the owner undoes a manual adjustment or damage made by mistake,
from the history, with a reason. Same type, opposite quantity, exactly the original value, so no
profit or loss comes of it. Refused once the pieces were sold or moved. Nothing is ever deleted.

**Receipt corrections and adjustment approvals (2026-10-23, ADR-017; report F-02, F-03):**
- **«تصحيح الاستلام»** on a confirmed receipt: the right quantity (0 takes a line back), or part
  moved to the right size. It goes at the line's own cost, against the supplier's bill or the
  opening balances, and never through the profit. It is refused once the goods were sold or
  moved.
- **Manual adjustments have a fixed reason**, each with its account: فرق جرد 5103، تالف 5102،
  عينة 5210، استهلاك داخلي 5299، هدية 5212 (with who got it). Only a count difference adds
  stock.
- **Approval:** an increase, or more than 3 pieces or 50 $ out, waits on «طلبات التعديل» for
  someone other than the asker (`inventory.adjust.approve`), and changes nothing until then.

**Developer report fixes (2026-10-22, report «أخطاء النظام المالية» of 2026-10-21):**
- **F-01:** every receipt says where the goods came from:
  - **a supplier:** named, required, with the invoice number;
  - **a cash purchase:** from a box;
  - **stock owned before the system:** 3901;
  - **the owner's goods or production:** 3201.
  The plain confirm of a receipt is refused (`RECEIPT_NEEDS_SOURCE`). The unnamed balance can be
  closed as opening stock.
- **F-05:** a warning on «المالية» and «اليوم» whenever a box's currency has no rate. Every rate
  set is kept with its date and who set it; closing a month revalues at the rate of its last day.
- **F-07 (warning part):** a receipt line costing more than 15% away from the other sizes of the
  same product asks for a tick before confirming.
- **F-08:** «تكلفة البضاعة المباعة» is 5101 only. Damage and stock differences show apart, as
  «خسائر وفروقات مخزون», on «المالية» and in the income statement.
- **F-09:** a stocktake counted more than three days ago cannot be applied
  (`STOCKTAKE_STALE`); count again.
- **F-10:** an entry dated more than two days back needs `accounting.close` and a reason. Closed
  months refuse it, as before.
- **F-11:** new accounts:
  - 1106 ذمم شركات الشحن (heading);
  - 1107 عهدة مندوب التحصيل;
  - 1202 مجمع الإهلاك;
  - 5212 هدايا وإكراميات;
  - 5213 أجور شحن الطلبات;
  - 5214 إعلانات ممولة;
  - 5215 مصروف الإهلاك.
- **F-13:**
  - a malformed id answers 404, not 500;
  - `/inventory/movements` honours `limit` (1–200);
  - entry memos count pieces the Arabic way.
- **Still to agree** (bigger designs): F-04 Libya as a branch, F-06 gifts, F-07 cost correction, F-12 online
  orders.

**An easier till (2026-10-21):**
- **Three steps:** scan → pay → done. The scanner box keeps the focus; the last piece shows
  framed, with a sound.
- **Search by name** (F2), for pieces without a readable label.
- **The cart:** finger-sized − / + per line.
- **Paying:** one tap «كاش ليرة — المبلغ كامل» (F4), round amounts in pounds, banknotes in
  dollars and lira, a big keypad for any other amount, and «الباقي على حساب زبون». What is
  missing, or the change, shows in large figures.
- **After the sale:** the receipt prints by itself, a full-screen «✓ الباقي للزبون», and the till
  is empty for the next customer; «آخر فاتورة» reopens it.
- **Opening a shift** starts from the last count: one tap when the drawer is unchanged.

**Suppliers and customers (2026-10-21, ADR-016):**
- **One page, «الموردون والزبائن»:** إلنا عندهم (customers) and إلهم علينا (suppliers), each in
  their own currency. Every party has a statement (كشف حساب).
- **Receipts:** pick the supplier, and «بالدين» or «دفعت كاش» from a box. The cost must be in the
  supplier's currency.
- **Paying and collecting:** from or into any box; another currency counts at today's rates.
  Exchange differences go to their account.
- **The till:** «على الحساب» for a known customer, in part or in full. A refund goes back onto
  the account, and the receipt shows it.
- **Wholesale:** goods out of a warehouse can go on a merchant at an agreed total (4103), until
  the full wholesale phase.
- **Unnamed balance:** what the books hold with no supplier named (live: 13,902.45 $ from 62
  older receipts) shows on the page and on «اليوم». The owner closes it: paid from a box, or
  already paid.
- **The books' accounts 1103 and 2101** move only this way now.

**Payroll and advances (2026-10-20, ADR-015):**
- **Employees** with their salary, its currency (SYP, USD, LYD, TRY) and whether they are paid
  monthly or weekly, under «المالية» → «الرواتب والسلف».
- **Advances:** given out of a box, taken back on a pay sheet (the owner picks how much) or paid
  back in cash; each employee's page shows what they owe and every movement.
- **Pay sheets:** new sheet → edit bonus, deduction, advance → approve (the salary expense goes
  into its own month) → pay from a box per currency, everyone or one by one. An approved sheet
  nobody was paid from can be cancelled.
- **The books stay in step:** 1104 and 2102 move only with payroll and are checked against it;
  «اليوم» shows unpaid salaries and a missing sheet; «إقفال الشهر» warns before closing a month
  without its sheet.
- **Who sees salaries:** the owner and the accountant only.

**Simpler app (2026-10-20, research report «تبسيط واجهة نظام الثوب»):**
- **One home per job:** the owner lands on «اليوم» (sold today, money per box, what needs
  attention, six big actions); a cashier goes straight to the till; warehouse staff get «عمل
  المخزون».
- **The switch** المخزون | المتجر | المالية shows only to people with more than one side.
- **Setup in one place:** «الإعدادات» holds options, rates (once), locations, users and the
  chart of accounts.
- **Selling at the store is the POS only;** the warehouse keeps «إخراج بضاعة».
- **Money in plain words:** مصروف، مصاري دخلت، تحويل، صرافة, with the expense form showing
  expense accounts first. Entries, the chart and closing a month are grouped «للمحاسب».
- **Small fixes:** Arabic-Indic digits are accepted in amounts and barcodes; an offline banner
  shows when the connection drops; bigger buttons at the till.

**Point of sale (2026-10-20, ADR-014):**
- «المتجر» is the third side of the switch.
- **Shifts:** a shift opens with the drawer counted in SYP, USD and TRY, and closes with it
  counted again; the shortage or overage is shown per currency.
- **Selling:** scan, take SYP, dollars and/or Turkish lira at the owner's rates, change in SYP,
  and the receipt prints on 80 mm.
- **Refunds and discounts** are a manager's (`retail.manage`). Refunds come back at the cost the
  pieces left with.
- **The books:** each closed shift posts one entry (cash per currency, sales, returns,
  over/short).
- **The Turkish lira** is a fourth currency: rates, a store box, costs.

**Accounting — ledger core (2026-10-19, ADR-013):**
- **Books:** double entry in USD, with each line's own currency (SYP, LYD), tagged Syria or Libya.
  The database itself refuses unbalanced, edited or deleted entries, and anything dated in a closed
  month.
- **Stock posts by itself:** every stock movement posts at its stored value (a stock account per
  location, goods in transit, cost of goods sold, damage, stock differences, suppliers). The books
  check compares each location's stock account with its stock value.
- **Vouchers** on «المالية»: سند قبض, سند صرف, تحويل, صرافة and قيد يومية, posted once per request
  (idempotent), with gap-free numbers. Corrections are reversing entries.
- **Reports:** box balances, account statements, the daybook (printable), profit and loss, the
  balance sheet, the trial balance, and the دفتر الجرد print.
- **Month close:** SYP and LYD are revalued at the owner's rate, then the month is locked.
- **Chart of accounts:** installed at start-up, with three boxes (store SYP/USD, Libya LYD/USD,
  owner's safe USD). The owner can add accounts.
- **Permissions:** `accounting.view` / `.post` / `.close`. The accountant role has view and post.
- **Opening counts now require a unit cost**, like receipts.
- **Next:** 7b, suppliers and customers with their statements.

**Currencies (2026-10-13, ADR-012):** retail prices typed per country — SYP for Syria, LYD (3
decimals) for Libya; wholesale stays USD. Stock value, average cost and reports are in USD (the
ledger was converted by replaying it). The owner sets the SYP and LYD rates on «أسعار الصرف»
(`admin.rates.write`); a cost in SYP or LYD starts at that rate.

**Category → product → size (2026-10-11, ADR-011):** ثوب and طقم are categories (a tree, up to
three levels); a product is one design (its options except the size) with its own photos and
price; its sizes carry barcode, SKU and stock. Everything is editable; what never had stock can be
deleted.

**Live (2026-10-11):** https://system.arabthob.com — Railway (europe-west4), real Neon database,
S3 photos. Railway's auto-deploy from GitHub is not connected yet: deploy with `railway up`.

**Guided app (2026-10-12):** the home page lists the six setup steps (options → categories →
products → prices and photos → labels → opening count), ticks them from the data and opens the
next one with one button. Every page says what it is for; empty lists explain what goes there; the
menu is grouped (الإعداد · المخزون · التقارير) and filtered by permission, with a phone menu; stop and
delete sit in a «إيقاف وحذف» box at the bottom; a green message confirms each save and names the
next step; «؟» hints and the «المساعدة» page explain the words. Option types and values that
nothing uses can now be deleted. Text is 18 px; label bars are sized in whole printer dots.

**Membership and points, phase 1 (2026-12-05, ADR-021):**

- **Members:** registered at the till or on «الأعضاء». Each has a card number `KSH-000127`, which
  the card will carry as a barcode and a QR code.
- **At the till:** the card is scanned like a piece. Each sale earns points on what is paid, and
  the member can spend points on part of a bill. A refund gives spent points back and takes
  earned ones back. The receipt shows the points and the balance.
- **The rules** are on «العضوية والنقاط» in «الإعدادات». They start at 1 point per dollar, a point
  worth 5 ¢, and at least 20 points to spend.
- **The books:** the points are the store's debt in 2105, and what they cost goes to 5216.
- **Tests:** 8 integration tests, 4 unit tests and 1 browser test.
- **Phase 2, the card (2026-12-05):**
  - Each member page shows both faces of the Kashkha card. The back carries the number as a QR
    code and a barcode, and both scan.
  - A photo can be added for the card. The faces can be downloaded.
  - «🖨 اطبع الكرت» prints through a small agent on the PC beside the Evolis printer, set up once
    with `install-card-agent.bat`.
  - **Not yet tried on the real printer.** The name font (HSDream) is still missing, so the name
    is in Somar Bold.
- **Phase 3 (2026-12-05):**
  - Points expire 12 months after they were earned, first in first out. The member page warns
    of what expires within 30 days.
  - A member gets 100 points in the month of their birthday, once a year.
  - Both run by themselves every few hours, and both are set on «العضوية والنقاط».
- **Later:** member offers, and membership in Libya (once Libya has a till).

**Printers (2026-12-05, ADR-022):** one setup file (`install-printers.bat`) per laptop installs a
print agent that sends each paper to its printer with no dialog: receipts to the XP-T80Q, barcode
labels to the XP-365B, waybills to the XP-480B, cards to the Evolis. «الإعدادات ← الطابعات» holds the
token and prints a test page on each. Without the agent the browser's print is used, as before.
**Not yet tried on a real Windows laptop.**

**Waybill (2026-12-05):**

- Every confirmed transfer prints «🖨 اطبع البوليصة»: a 100 × 150 mm thermal label that travels
  with the goods.
  - A transfer inside a branch is `TR-…`, from its id.
  - A shipment between branches is `SH-n`, «بوليصة شحن دولي بين الفروع».
- **On the label:**
  - the number, the date and a QR code (a shipment's opens «الشحنات» to receive it);
  - from → to, with the branch;
  - the number of boxes, typed before printing;
  - every piece with its size, barcode and quantity, and the totals;
  - two signatures, sender and receiver.
- No prices and no driver details. A long list runs on to further labels, with the header
  repeated.
- It is also on each shipment in «الشحنات». Frontend only (`pages/Waybill.tsx`).
- **Test:** `e2e/waybill.spec.ts`.

**Till printer (2026-11-21):** the shop's receipt printer is an Xprinter XP-T80Q (80 mm, USB) — the
receipt's size already. `/cashier-setup.bat` (linked from «المساعدة») makes a desktop shortcut that
opens the till in its own Chrome profile with `--kiosk-printing`, so receipts print with no dialog,
and turns off Chrome's header and footer. **Not yet tried on the cashier PC.** The label printer is
an Xprinter XP-480B (USB + Bluetooth).

**Practice mode:** `pnpm dev:practice` runs the app on a separate `althobe_practice` database with a
yellow «وضع التدريب» banner — for learning the scanner and printer without touching real stock.

## Roadmap

| Phase | Name | Status |
| --- | --- | --- |
| 0 | Documentation foundation | ✅ Done |
| 1 | Inventory foundation — the ledger | ✅ Done |
| 2 | Thin slice to the scanner — login, products, labels, opening count, receive | ✅ Done |
| 3 | Warehouse app, complete — transfer, damage, stocktake, adjustment, history, reports, user management | ✅ Done (OpenAPI client deferred) |
| 4 | Store / POS | ✅ Syrian store (2026-10-20, ADR-014) |
| 5 | Purchasing | |
| 6 | Sales + customers | |
| 7 | Accounting | 7a ✅ ledger core (2026-10-19) · 7c ✅ POS posting (2026-10-20) · 7d ✅ payroll (2026-10-20, ADR-015) · 7b ✅ suppliers and customers (2026-10-21, ADR-016) |

MVP path: Products/Variants → Barcode → Locations → Receive → Transfer → Count → Balance → Audit →
Scanner UI, then connect the store.

## Phase 1 checklist

- [x] Docs aligned with the decisions below
- [x] Workspace tooling: pnpm, TypeScript strict, ESLint (type-aware, module boundaries, promise-function-async), Prettier
- [x] Neon: project `plain-rain-33747865`, Postgres 18, Frankfurt; test database `althobe_test`
- [x] Prisma schema + first migration — applied (17 tables, 14 check constraints, 2 append-only triggers, barcode sequence)
- [x] Shared kernel: money, barcode, errors, audit, idempotency, permissions, ids
- [x] Catalogue: products, variant matrix, barcode allocation and resolution
- [x] Locations; movement policy in `inventory.policy.ts`
- [x] Inventory: `applyMovements`, seven stock operations, reads, `verifyLedger`
- [x] Scan sessions (OPENING / RECEIVE / TRANSFER / DAMAGE)
- [x] Stocktake (snapshot → count → review → apply by a second user)
- [x] Tests — 58 / 58 passing against Neon
- [x] Seed — run
- [ ] CI pipeline — written, **not yet run** (needs the repo on GitHub + `NEON_API_KEY`, `NEON_PROJECT_ID`)

## Phase 3 checklist

- [x] Transfer and damage screens (scan sessions): destination / required reason, **available** column, over-scan blocks confirm
- [x] Stocktake API + screens: blind counting, review with differences, approval by a second person, cancel
- [x] Adjustment API (`Idempotency-Key` required) + form on the balances page with a required reason
- [x] Movement history: per item / location, with who did it and why
- [x] Stock report per location and product; value only with `inventory.cost.view`
- [x] User management (owner only): create with one-time password, roles, deactivate, reset password; change own password; lockout protection
- [x] `manager` role no longer includes `admin.*` (docs/security.md)
- [x] Confirm / finish buttons wait for typed quantities and counts to finish saving (bug found by the E2E test)
- [x] Scanner input accepts Arabic-Indic / Persian digits (Arabic keyboard layout)
- [x] Practice mode (`pnpm dev:practice`, separate database, banner)
- [x] **Goods leaving and coming back** (2026-09-28): `SALE` (إخراج / بيع, optional customer/invoice note) and `RETURN` (مرتجع, reason required) scan sessions at any location; new permission `inventory.return`; store staff can record sales and returns; home actions grouped into وارد / صادر
- [ ] OpenAPI document + generated client — deferred (developer convenience, no business impact)
- [ ] Reservation endpoints — with wholesale (Phase 6)
- [ ] Nightly ledger check and reservation expiry jobs — with hosting

## Phase 2 checklist

- [x] Auth: argon2id passwords, Postgres sessions (cookie holds a random token; only its hash is stored), 12 h sliding expiry, login rate limit, logout revokes server-side
- [x] Roles → permissions in code (`modules/auth/roles.ts`): owner, manager, inventory_manager, warehouse_keeper, store_staff, accountant
- [x] `pnpm user:create` — no self-registration
- [x] Fastify API (`/api/v1`): thin routes, domain errors → HTTP status, JSON-only writes (CSRF), security headers, bigint as strings
- [x] Warehouse app (Vite + React + TanStack Router/Query + Tailwind v4), Arabic RTL, brand tokens, Somar
- [x] Screens: login, locations home, products + variant generation, label printing, scan session, balances
- [x] Scanner: always-focused scan field, queued scans (never blocks), found / duplicate / not-found sounds, big running count
- [x] Labels: EAN-13 via bwip-js in the browser; A4 24-up (70×37 mm) and thermal 50×30 mm; lazy-loaded
- [x] Playwright end-to-end test using the installed Chrome
- [ ] OpenAPI + generated client — moved to Phase 3 (Phase 2 uses a hand-typed client)

## Go-live steps (for the business)

1. Create the owner login on the real database (run in your own terminal so the password is not in chat):
   `pnpm --filter @althobe/backend user:create --email <you> --name "<الاسم>" --roles owner`
2. Buy a scanner (USB or Bluetooth, **HID keyboard mode**). Labels can start on A4 sticker sheets.
3. Deploy on **Railway** (ADR-007): reset the Neon password first (it was once shared in chat);
   Railway → New Project → GitHub repo, branch `main` → region europe-west4 → variables
   `DATABASE_URL`, `DIRECT_URL`, `NODE_ENV=production`, `BASE_CURRENCY=SYP` → generate a domain.
   Remove the sample product `THB-CLASSIC` from the real database before the opening count.
   Later, for photos: `AWS_REGION`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and
   a bucket CORS rule for the Railway domain.
4. Create the real products, print labels, stick them on, then run the opening count per location.

## Settled decisions

| Area | Decision | Where |
| --- | --- | --- |
| Architecture | Modular monolith | ADR-002 |
| Database | PostgreSQL | ADR-001 |
| Barcode | EAN-13, prefix 2, check digit; supplier barcodes also accepted | ADR-003 |
| Money | Integer minor units; SYP + USD; rate on every costed movement; base SYP | ADR-004 |
| Front-end | Vite + React SPAs, not Next.js | ADR-005 |
| Database host | Neon, Postgres 18, Frankfurt; WebSocket driver on port 443; tests in `althobe_test`; no local DB | ADR-006 |
| Stock places | `Location` with kind WAREHOUSE / STORE: two warehouses, one store | inventory.md |
| Variant | One value per option type; types and values edited in the app (القصة، الزر، السحاب، الكم، القماش، اللون، القياس) | ADR-008 |
| Opening stock | Start from zero; scanned `OPENING` count | inventory.md |
| Costing | Moving weighted average, per variant per location, in SYP | inventory.md |
| Stocktake | First-class, never an adjustment; second user approves | inventory.md |
| Units | PIECE now; BOX / METER / KG reserved; no conversions | inventory.md |
| Negative stock | Never allowed | inventory.md, database checks |
| Sessions | Postgres, not Redis | security.md |
| Brand | #8A1913 · #EBD8D2 · #DAD3CB · #AA999A, Somar | brand.md |

## Open items

Resolved 2026-09-25: labels are printed for everything (no existing barcodes); no label printer yet (A4 sheets + thermal both supported); Somar licence allows web use; SVG logo to follow.

| # | Question | Needed by |
| --- | --- | --- |
| 2 | **Label printer model + label size** (printer bought 2026-09-27) — to add its exact label format | Now |
| 3 | ~~Vector logo~~ — received 2026-09-27, in use | Done |
| 5 | Real location names and codes (placeholders: WH1 / WH2 / STORE) | Phase 2 go-live |
| 6 | Does the store ever receive directly from suppliers? (policy says no) | Phase 2 |
| 7 | API hosting: a VPS or platform **in Frankfurt**, next to Neon (a local server is ruled out by latency — ADR-006) | Phase 2 go-live |
| 8 | At least two people with access (stocktake needs a second approver) | Phase 3 |

## Known issues

- **A silently dropped WebSocket to Neon can hang a request** (seen twice on the VPN during tests:
  once for hours, once 120 s). Add connection and query timeouts to the database pool so a request
  fails fast and the scan queue can retry. Scheduled with the weak-network work (improvement #4).

- **Reset the Neon password**: it was pasted in chat on 2026-09-24, and a debugging command printed a
  connection string again on 2026-09-27.
- Somar's bold digit 8 has an open top and can look like "a" at small sizes; watch legibility on
  warehouse screens.

- **Development-network latency.** Through the VPN a query takes 100–300 ms and a scan ~1–6 s
  from this machine; the full backend suite takes 9–20 min. Production is unaffected once the API
  runs in Frankfurt (one ~0.3 s round trip per scan from Syria, and scans queue).
- Port 5173 is used by something else on the development machine; the app's dev server uses 5180.

- **Rotate the Neon password** — it was shared in a chat. Neon console → Roles → `neondb_owner` →
  Reset password, then update `backend/.env`.
- **Port 5432 is blocked on the development network.** The app and migrations use Neon's
  WebSocket driver on port 443 (ADR-006 amendment). Do not run `prisma migrate deploy` locally;
  use `pnpm db:migrate`.
- **The integration suite takes ~9 minutes from the development machine** (~105 ms per query,
  ~400 ms overhead per transaction to Frankfurt). Production is unaffected: the API will run in
  Frankfurt next to the database.
- The project moved from `F:\#Dev_Projects\Althobe` to `F:\Dev_Projects\Althobe` (Vite cannot run
  from a path containing `#`). The old folder is a stale copy; delete it once nothing has it open.
- The Neon CI actions (`create-branch-action@v5`, `delete-branch-action@v3`) are unverified until
  the first CI run.
