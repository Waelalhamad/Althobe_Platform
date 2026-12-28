# ADR-039: An invoice to send, as a PDF

- Status: **Accepted** · built 2026-12-28
- Date: 2026-12-28
- Builds on: ADR-014 (the till), ADR-022 (drawing a page as an image), ADR-024 (the shop's contacts)

## Context

The till prints a receipt on 80 mm paper. The owner asked for an invoice that looks professional and can
be sent to the customer.

## Decision

- **«📄 PDF للزبون»**, after a sale and on any receipt's page: sale, refund or exchange. A5, so it reads
  on a phone without zooming and prints on any paper; more pages when the pieces need them.
- **Made in the browser, with no new dependency.** The browser shapes the Arabic and draws each page
  (`html-to-image`, as for labels), and `pdf.ts` puts the images in a PDF, a file of a few objects. PDF
  libraries need the font and the Arabic shaping done again. The cost: its text cannot be selected.
- **The same facts as the till's paper,** and like it, a raised price is not shown as raised (ADR-037)
  and the shop's exchange terms are not printed (ADR-032).
- **The name** is the account's or the member's, or typed for this file only; it is not saved.
- **The shop's phone, WhatsApp and address** come from «إعدادات المتجر الإلكتروني», and are left out while
  they are empty.
- **Sending:** «إرسال» opens the device's own share sheet with the file, where there is one. WhatsApp lets
  no web page attach a file, so otherwise the file is downloaded and the customer's chat opened.

## Not yet

- Sending by itself from the shop's WhatsApp number: needs the WhatsApp Business API.
