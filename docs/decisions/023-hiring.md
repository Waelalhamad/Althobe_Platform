# ADR-023: Hiring for كشخة (التوظيف)

- Status: **Accepted**
- Date: 2026-12-09
- Builds on: ADR-005 (Vite SPAs served by the API), ADR-010 (private S3 bucket)

## Context

The owner wants to publish jobs and receive applications (2026-12-08). The jobs are for **كشخة**,
the first brand, so they go on a page of their own, linked to the system, not on arabthob.com
(owner, 2026-12-09). Its domain is not chosen yet.

## Decision

- **A public careers page**, `apps/careers` (Vite + React, Arabic RTL, كشخة's charcoal and bronze).
  No account: open jobs, one job, and its application form. No router library and no new
  dependency: two screens.
- **Served by the same API server**, so the page and `/api/v1` share one origin (no CORS):
  - under `/jobs/` on the system's domain, now;
  - at `/` on its own domain once set: `CAREERS_HOSTS=<domain>` makes the server rewrite that
    domain's paths to `/jobs/…`. `CAREERS_URL` is the address the system links to.
- **A `hiring` module** owns `job_postings` and `job_applications`.
  - A job is `DRAFT` until published (`OPEN`), then `CLOSED`. Only `OPEN` jobs are shown and take
    applications.
  - An application has the person's details, age, education and experience. The CV is
    **optional** (owner, 2026-12-09): a PDF or image, up to 4 MB, in the private bucket under
    `hiring/`, opened by a short-lived link.
  - Status: جديد ← قيد المراجعة ← مقابلة ← مقبول / مرفوض, with private notes. Each status
    change is audited.
- **Applications are personal data.** Only `hiring.manage` reads them (owner; the manager role
  gets it as "everything except admin and payroll"). The public endpoints return the applicant
  only their number.
- **Against abuse:** 5 applications per IP per 10 minutes; a hidden field that bots fill (their
  application is dropped while they are told yes); the same phone for the same job within a week
  gets its first number back, without a second row.

## Not now

- Turning an accepted applicant into an employee (payroll) with one click.
- Deleting old applications after a period: the owner has not said how long to keep them.
- Notifications (WhatsApp or Telegram) for a new application. The system shows a count on
  «التوظيف».
