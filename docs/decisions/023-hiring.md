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

## Amendment (2026-12-14): each job's own questions and photos

Asked by the owner for the «موديل (عارض أزياء)» job, which needs height, size and photos.

- **Its own questions** (`job_postings.questions`, JSON): each has an id made once and kept through
  edits, a label, a type, whether it is required, and an optional hint.
  - Types: short text, number (optional min and max), a choice from a list, yes/no, and photos
    (how many, at least and at most; ten at most).
  - Answers are stored by question id (`job_applications.answers`, JSON). The service holds each
    answer to its question.
  - A job's applications can be filtered by their answers: a number between two values, or one
    choice. Only within one job, whose questions give the answers their meaning.
- **Photos** go to `job_application_photos`, in the same private bucket under `hiring/`.
  - The browser turns each photo upright and shrinks it to 1600 px JPEG before sending. A photo of
    up to 10 MB is taken; at most 3 MB is sent, and 20 photos per application.
  - The page accepts HEIC where the browser can read it; elsewhere it asks for a JPG.
  - Staff open them only through `/hiring/applications/:id/photos/:photoId`, which needs
    `hiring.manage` and redirects to a link that lasts 5 minutes.
- **The standard fields a job asks differently** (`field_modes`): education, years of experience,
  working now, experience, skills, salary, start date, CV, WhatsApp, e-mail and message can each be
  required, optional or hidden. Name, gender, age, city and phone are always asked. Education,
  years of experience and working now became nullable for this.
- **Its own address** (`slug`, unique): `jobs.kashkha.sy/model`. Without one, the job's id.
- **Its own message** after applying (`success_message`).
- Applications are sent as JSON with base64, as before, so the body limit for applying is 30 MB.

## Not now

- Turning an accepted applicant into an employee (payroll) with one click.
- Deleting old applications after a period: the owner has not said how long to keep them.
- Notifications (WhatsApp or Telegram) for a new application. The system shows a count on
  «التوظيف».
