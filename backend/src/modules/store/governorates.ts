// The Syrian governorates the store delivers to (ADR-024), in the order the checkout lists them.
// The owner's fee and time for each live in delivery_zones; a governorate with no row there is
// offered with the fee told on confirmation.
export const GOVERNORATES = [
  { code: 'DAMASCUS', name: 'دمشق' },
  { code: 'RIF_DIMASHQ', name: 'ريف دمشق' },
  { code: 'ALEPPO', name: 'حلب' },
  { code: 'HOMS', name: 'حمص' },
  { code: 'HAMA', name: 'حماة' },
  { code: 'LATAKIA', name: 'اللاذقية' },
  { code: 'TARTUS', name: 'طرطوس' },
  { code: 'IDLIB', name: 'إدلب' },
  { code: 'DARAA', name: 'درعا' },
  { code: 'SWEIDA', name: 'السويداء' },
  { code: 'QUNEITRA', name: 'القنيطرة' },
  { code: 'DEIR_EZZOR', name: 'دير الزور' },
  { code: 'RAQQA', name: 'الرقة' },
  { code: 'HASAKAH', name: 'الحسكة' },
] as const;

export type GovernorateCode = (typeof GOVERNORATES)[number]['code'];

export const GOVERNORATE_CODES = GOVERNORATES.map((g) => g.code) as [
  GovernorateCode,
  ...GovernorateCode[],
];
