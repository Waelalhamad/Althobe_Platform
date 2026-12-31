# Alerts Module

## Responsibility

«تنبيهات» (ADR-046): what needs the owner, in one list, shown when they open the system.

## Depends On

Every module it asks, through its service: `accounting`, `retail`, `inventory`, `parties`, `payroll`,
`currency`, `locations`. None depends on it.

## Important Rules

- It works nothing out that a module already knows: a new check is a question to its service.
- A check runs only if the reader may see the matter; the list needs `accounting.view`, answering one
  `accounting.post`.
- `hide` says how one may be answered: for good only when a person alone knows if it is wrong. What is
  surely wrong can wait a week at most, or not at all.
- The words are in the app (`Alerts.tsx`), with where each one leads.
