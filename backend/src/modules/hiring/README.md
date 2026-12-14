# Hiring Module

## Responsibility

Jobs for كشخة and the applications from the public careers page — ADR-023.

## Depends On

- shared S3 storage (`PhotoStorage`) for the optional CV and the applicants' photos, under `hiring/`.

## Used By

- `apps/careers` (public): `GET /careers/jobs`, `GET /careers/jobs/:idOrSlug`, `POST /careers/jobs/:id/apply`
- the warehouse app, «المالية» → «التوظيف» (`/hiring`)

## Important Rules

- Only `OPEN` jobs are public and take applications; a new job is a `DRAFT`.
- Applications are personal data: every staff read and write needs `hiring.manage`. The public
  side gets back only the application number.
- A repeat from the same phone for the same job within 7 days returns the first number.
- The CV key is built from ids, never from the applicant's input; the type is sniffed from the
  bytes (PDF, JPEG, WebP, PNG).
- A job's own questions keep their ids through edits; answers are stored by id and held to their
  question by the service. Photos are `JPEG`, `WebP` or `PNG`, sniffed from the bytes, 3 MB each.
- A job's `fieldModes` make education, experience, CV and the other optional standard fields
  required, optional or hidden; a hidden field is dropped even when sent.
