# Usage Module

## Responsibility

How the platform is used (ADR-031): what the app reports of its own use, by week, and what to
improve from it. Never what a person typed.

## Depends On

- `inventory`: `scanSessions.usageStats` and `inventory.countCorrections`, for the stock work.

## Important Rules

- `usage.schema.ts` accepts only names the app made (routes, error codes, requests without ids).
  Do not loosen its patterns: they are what keeps personal data out.
- Events are kept 90 days; a finished week's numbers are kept in `usage_weeks` (`runDaily`).
- Reading needs `admin.usage`; recording only a login.

## Tests

- `usage-summary.unit.test.ts`: weeks in Damascus, device names, the suggestions.
- `usage.int.test.ts`: recording, what is refused, the daily run, who reads it.
