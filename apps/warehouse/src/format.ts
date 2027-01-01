import {
  ApiError,
  type Currency,
  type LocationKind,
  type Money,
  type OptionGroup,
  type OptionValue,
  type PriceKey,
  type Prices,
  type RecipientKind,
  type SessionKind,
  type Variant,
} from './api';

// Arabic copy keyed by the API's stable error codes (docs/api.md: clients switch on `code`).
const ERRORS: Record<string, string> = {
  INVALID_CREDENTIALS: 'البريد الإلكتروني أو كلمة المرور غير صحيحة',
  NOT_AUTHENTICATED: 'انتهت الجلسة، يرجى تسجيل الدخول من جديد',
  PERMISSION_DENIED: 'ليس لديك صلاحية لهذا الإجراء',
  RATE_LIMITED: 'محاولات كثيرة، انتظر دقيقة ثم حاول مجدداً',
  VALIDATION_FAILED: 'البيانات المدخلة غير صحيحة',
  BARCODE_NOT_FOUND: 'الباركود غير معروف — لا يوجد صنف بهذا الرمز',
  INVALID_BARCODE: 'قراءة خاطئة للباركود — امسح مرة أخرى',
  VARIANT_INACTIVE: 'هذا الصنف موقوف',
  LOCATION_INACTIVE: 'هذا الموقع موقوف',
  MOVEMENT_NOT_ALLOWED_AT_LOCATION: 'هذه العملية غير مسموحة في هذا الموقع',
  SCAN_SESSION_NOT_OPEN: 'هذه الجلسة مغلقة',
  SCAN_SESSION_EMPTY: 'لا يوجد شيء لتأكيده',
  SCAN_SESSION_MISSING_COST: 'يجب إدخال التكلفة لكل صنف قبل التأكيد',
  COST_NOT_ALLOWED: 'لا تُدخل تكلفة في هذا النوع من الجلسات',
  OPENING_ALREADY_RECORDED: 'تم جرد هذا الصنف افتتاحياً في هذا الموقع من قبل',
  INSUFFICIENT_STOCK: 'الكمية المتوفرة غير كافية',
  INSUFFICIENT_AVAILABLE_STOCK: 'الكمية المتاحة غير كافية (جزء منها محجوز)',
  PRODUCT_CODE_TAKEN: 'رمز المنتج مستخدم مسبقاً',
  PRODUCT_INACTIVE: 'المنتج موقوف',
  PHOTOS_DISABLED: 'تخزين الصور غير مفعّل على هذا الخادم',
  INVALID_IMAGE: 'الملف ليس صورة (JPEG أو WebP أو PNG)',
  IMAGE_TOO_LARGE: 'الصورة كبيرة جداً',
  INVALID_PHOTO_TAGS: 'لا يمكن ربط الصورة بقيمة ليست من خيارات هذا المنتج',
  OPTION_GROUP_TAKEN: 'يوجد نوع خيار بهذا الاسم',
  OPTION_VALUE_TAKEN: 'هذه القيمة موجودة مسبقاً',
  CATEGORY_CODE_TAKEN: 'يوجد تصنيف بهذا الرمز',
  CATEGORY_INACTIVE: 'هذا التصنيف موقوف',
  RECEIPT_COST_ON_THE_ROAD:
    'في قطع من هالمقاس بالطريق لليبيا — أكّد وصول الشحنة أول، وبعدين صلّح التكلفة',
  RECEIPT_COST_ADJUSTED:
    'كلفة هالصنف تعدّلت بعد هالاستلام — إذا بدك تغيّرها كمان، غيّرها من «تعديل الكلفة»',
  RECEIPT_HAS_SOURCE: 'هالاستلام إلو مورد أو مصدر من قبل',
  SPLIT_GROUP_INVALID: 'اختار خيار من خيارات هالتصنيف (مو القياس)، ويكون مستعمل بمنتجاتو',
  SPLIT_CONFLICT: 'في تصنيف داخلي فيه منتج بنفس التصميم — شوف التصنيف الداخلي قبل',
  CATEGORY_TOO_DEEP: 'التصنيفات حتى ثلاثة مستويات، ولا يوضع تصنيف داخل نفسه',
  CATEGORY_HAS_CHILDREN: 'احذف التصنيفات الفرعية أو انقلها أولاً',
  HAS_STOCK: 'له حركات مخزون — أوقفه بدل حذفه',
  OPTION_VALUE_TOO_DEEP: 'التفاصيل حتى ثلاثة مستويات فقط',
  OPTION_CODE_TAKEN: 'هذا الرمز مستخدم لقيمة أخرى في نفس النوع',
  OPTION_IN_USE: 'لا يمكن الحذف: مستخدم في منتجات قائمة — احذف تلك المنتجات أولاً، أو أخفِه',
  OPTION_BUILT_IN: 'نوع القياس أساسي ولا يُحذف — يمكن إخفاؤه',
  INVALID_OPTION_GROUPS: 'نوع خيار غير معروف أو موقوف',
  OPTION_GROUP_IN_USE: 'لا يمكن إزالة هذا النوع: أصناف هذا المنتج تستخدمه',
  INVALID_SELECTION: 'اختر قيمة واحدة على الأقل لكل نوع، من القيم المفعّلة فقط',
  TOO_MANY_COMBINATIONS: 'عدد كبير جداً من الأصناف دفعة واحدة (الحد 500)',
  STOCKTAKE_INVALID_STATE: 'حالة الجرد لا تسمح بهذا الإجراء',
  STOCKTAKE_UNCOUNTED_LINES: 'بعض الأصناف لم تُعدّ بعد',
  STOCKTAKE_VARIANT_OUT_OF_SCOPE: 'هذا الصنف ليس ضمن هذا الجرد',
  STOCKTAKE_SECOND_APPROVER_REQUIRED: 'يجب أن يعتمد الجرد شخص غير الذي أنشأه',
  LOCKOUT_PREVENTED: 'لا يمكن تنفيذ هذا: سيُفقد الوصول إلى إدارة المستخدمين',
  EMAIL_TAKEN: 'يوجد حساب بهذا البريد الإلكتروني',
  IDEMPOTENCY_KEY_REQUIRED: 'خطأ داخلي في الطلب، أعد المحاولة',
  RECEIPT_NOT_OF_PARTY: 'هالاستلام مو على هالمورد — حدّث الصفحة وشوف',
  NETWORK: 'تعذّر الاتصال بالخادم',
  OFFLINE_NOT_KEPT: 'ما في نت، وهالقطعة مش بالنسخة يلي عالجهاز. بيعها لما يرجع النت',
  OFFLINE_CASH_ONLY: 'ما في نت: الدولار وشام كاش والدين والعضوية بدهن نت. كمّل كاش بالليرة',
  OFFLINE_RATE_OFF: 'سعر الصرف يلي انباعت فيه هالبيعة بعيد كتير عن سعر اليوم',
  PERIOD_CLOSED: 'هذا الشهر مُقفل: لا يمكن تسجيل شيء بتاريخ داخله',
  PERIOD_NOT_CLOSABLE: 'تُقفل الأشهر بالترتيب، وبعد انتهاء الشهر فقط',
  DATE_IN_FUTURE: 'لا يمكن أن يكون التاريخ بعد اليوم',
  RATE_NOT_SET: 'لم يُحدَّد سعر الصرف لهذه العملة — أدخله في «أسعار الصرف» أو في السند',
  ACCOUNT_NOT_USABLE: 'لا يمكن استخدام هذا الحساب هنا',
  CURRENCY_MISMATCH: 'عملتا الحسابين مختلفتان — استخدم «صرافة» لتبديل العملة',
  ENTRY_NOT_BALANCED: 'القيد غير متوازن: مجموع المدين يجب أن يساوي مجموع الدائن',
  AMOUNT_TOO_SMALL: 'المبلغ أصغر من سنت واحد',
  ENTRY_NOT_REVERSIBLE: 'لا يمكن عكس هذا القيد',
  ACCOUNT_IS_SYSTEM: 'هذا الحساب يستخدمه النظام ولا يُوقف',
  LOCATION_NOT_A_STORE: 'نقطة البيع تعمل في المتجر فقط',
  SHIFT_ALREADY_OPEN: 'يوجد وردية مفتوحة في هذا المتجر',
  SHIFT_NOT_OPEN: 'الوردية مغلقة — افتح وردية جديدة',
  NO_RETAIL_PRICE: 'هذه القطعة ليس لها سعر مفرق بالليرة السورية بعد — اطلب من المدير وضع السعر',
  PAYMENT_TOO_LOW: 'المبلغ المدفوع أقل من المطلوب',
  PRICE_BELOW_LIST: 'السعر أقل من سعر القطعة — التنزيل من «خصم» عند المدير',
  PRICE_TOO_HIGH: 'السعر أكتر بكتير من سعر القطعة — تأكد من الرقم',
  DRAWER_SHORT: 'أكتر من يلي المفروض بالدرج',
  WALLET_SHORT: 'أكتر من يلي بالمحفظة حسب السيستم',
  WALLET_OFF: 'شام كاش مو مفعّل — المالك بيشغّله من الإعدادات',
  REFUND_WAY_NOT_POSSIBLE: 'هالفاتورة بترجع ليرة من الدرج بس',
  ACCOUNT_AMOUNT_CHANGED: 'تغيّر سعر قطعة أو سعر الصرف من شوي. ارجع واختار الزبون مرة تانية',
  PARTY_NOT_USABLE: 'ما فينا نكتب على حساب هالزبون: موقوف، أو تغيّرت عملة حسابه',
  PAYMENT_NOT_UNDOABLE: 'هالدفعة انلغت من قبل، أو ما بتنلغى من هون',
  STATEMENT_CHANGED: 'تغيّر الرصيد من شوي. راجع الكشف وجرّب مرة تانية',
  SALE_NOT_CANCELLABLE:
    'هالفاتورة ما بتنلغى: انلغت من قبل، أو رجع منها قطعة، أو هي استبدال. استعمل «الزبون رجّع قطعة»',
  PAYMENT_TOO_HIGH: 'المبلغ المدفوع كبير كتير — الأغلب انمسح باركود بخانة المبلغ. حدّث الصفحة',
  REFUND_EXCEEDS_SALE: 'الكمية أكبر مما بقي في الفاتورة',
  NOT_REFUNDABLE: 'لا يمكن إرجاع هذه الفاتورة هنا',
  RECEIPT_NEEDS_SOURCE: 'اختر من وين إجت البضاعة قبل التأكيد',
  RECEIPT_CORRECTION_NOT_POSSIBLE:
    'هالكمية ما عادت موجودة لترجع بتكلفتها (انباعت أو انتقلت) — صحّحها بالجرد',
  LOCATION_OUT_OF_BRANCH: 'هالموقع بفرع تاني — ما بتقدر تشتغل عليه',
  SHIPMENT_REQUIRED: 'البضاعة لفرع تاني بتروح «شحنة»: من «نقل بضاعة» واختار مستودع الفرع التاني',
  SHIPMENT_EXCESS: 'في قطع ما انبعتت بهالشحنة، أو أكتر من يلي انبعت — شيلها قبل التأكيد',
  SHIPMENT_NOT_IN_TRANSIT: 'هالشحنة انستلمت قبل',
  GIFT_NEEDS_RECIPIENT: 'اكتب لمين الهدية وشو المناسبة قبل التأكيد',
  NOT_IN_GIFT: 'هالقطعة مو معه من هالهدية (أو تبدّلت قبل)',
  NOT_A_GIFT: 'هالجلسة مو هدية',
  MOVEMENT_UNDO_NOT_POSSIBLE: 'ما بينفع التراجع: القطع انباعت أو انتقلت بعدها — صحّحها بالجرد',
  MOVEMENT_NOT_UNDOABLE: 'هالحركة ما بينفع التراجع عنها (أو تراجعت عنها قبل)',
  ADJUSTMENT_NOT_PENDING: 'هالطلب انقرر قبل',
  COUNT_MISSING: 'عدّ كل عملة المفروض يكون منها بالدرج واكتبها. إذا ما في شي، اكتب 0',
  COUNT_UNEXPLAINED: 'المعدود بعيد عن المفروض — تأكد من العدّ، أو اكتب السبب',
  OPENING_UNEXPLAINED: 'المبلغ غير آخر معدود — صحّحه، أو اكتب السبب',
  SHIFT_NOT_CLOSED: 'الوردية لسا مفتوحة — المعدود بينكتب وقت الإغلاق',
  NOTHING_TO_CORRECT: 'هاد هو المبلغ المسجّل أصلاً',
  MISSING_PIECE_ANSWERED: 'حدا جاوب على هالطلب قبلك',
  EXCHANGE_PERIOD_OVER: 'مرّ أكتر من أسبوع على البيع — الاستبدال هلأ عند المدير',
  SELF_APPROVAL: 'ما فيك توافق على طلب إنت طلبته — شخص تاني لازم يوافق',
  STOCKTAKE_STALE: 'هذا الجرد أقدم من 3 أيام والمخزون تغيّر بعده — ألغه واعمل جرد جديد',
  BACKDATED_NEEDS_REASON: 'القيد بتاريخ أقدم من يومين بده سبب مكتوب بالبيان',
  NOT_FOUND: 'غير موجود',
  MEMBER_NOT_FOUND: 'ما في عضو بهالرقم',
  MEMBER_PHONE_TAKEN: 'هالرقم مسجّل لعضو تاني — دوّر عليه بدل ما تسجّله مرة تانية',
  MEMBER_STOPPED: 'هالعضو موقوف — رجّعه من صفحته أولاً',
  POINTS_DISABLED: 'النقاط موقفة من «العضوية والنقاط» بالإعدادات',
  NOT_ENOUGH_POINTS: 'ما عنده هالقد نقاط',
  POINTS_BELOW_MINIMUM: 'أقل من الحد الأدنى لصرف النقاط',
  POINTS_OVER_TOTAL: 'النقاط بتسوى أكتر من الفاتورة — اصرف أقل',
  ORDER_STATE_INVALID: 'حالة الطلب تغيّرت ولا تسمح بهذا الإجراء — حدّث الصفحة',
  NO_OPEN_SHIFT:
    'لا توجد وردية مفتوحة في المتجر. افتح وردية المتجر من «نقطة البيع» أولاً، ثم سجّل التسليم.',
};

/** How a payment came, in words: «دولار», «شام كاش»; pounds in the drawer have no name. */
export function payWayName(p: { method: string; currency: string }): string {
  const currency = p.currency === 'SYP' ? 'ليرة' : p.currency === 'USD' ? 'دولار' : 'ليرة تركية';
  return p.method === 'SHAM_CASH' ? `شام كاش ${currency}` : `كاش ${currency}`;
}

/** ADR-044: money that went back to the customer on a sale, not in from them. */
export const wentBack = (p: { amount: string }): boolean => p.amount.startsWith('-');

/** An error known only by its code (استخدام المنصة). */
export const errorCodeText = (code: string): string =>
  ERRORS[code] ?? (code.endsWith('_NOT_FOUND') ? ERRORS.NOT_FOUND! : `خطأ: ${code}`);

export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    // A type still chosen in categories: name them, so the owner knows where to remove it.
    const categories = error.details.categories;
    if (error.code === 'OPTION_IN_USE' && Array.isArray(categories)) {
      return `لا يمكن الحذف: هذا النوع مستخدم في التصنيفات: ${categories.join('، ')} — أزله من إعدادات التصنيف أولاً`;
    }
    return ERRORS[error.code] ?? `خطأ: ${error.code}`;
  }
  return ERRORS.NETWORK!;
}

/** An online order's state (ADR-024). */
export const ORDER_STATUS: Record<string, string> = {
  NEW: 'جديد',
  CONFIRMED: 'مؤكد',
  SHIPPED: 'مع الشحن',
  READY: 'جاهز للاستلام',
  DELIVERED: 'تم التسليم',
  CANCELLED: 'ملغى',
};

export const JOB_STATUS: Record<string, string> = {
  DRAFT: 'مسودة',
  OPEN: 'منشورة',
  CLOSED: 'مسكّرة',
};
export const WORK_TYPE: Record<string, string> = { FULL_TIME: 'دوام كامل', PART_TIME: 'دوام جزئي' };
export const APPLICATION_STATUS: Record<string, string> = {
  NEW: 'جديد',
  REVIEWING: 'قيد المراجعة',
  INTERVIEW: 'مقابلة',
  ACCEPTED: 'مقبول',
  REJECTED: 'مرفوض',
};
export const EDUCATION: Record<string, string> = {
  NONE: 'بدون شهادة',
  BASIC: 'إعدادي',
  SECONDARY: 'ثانوي',
  INSTITUTE: 'معهد',
  UNIVERSITY: 'جامعة',
};

export const STOCKTAKE_STATUS: Record<string, string> = {
  DRAFT: 'مسودة',
  COUNTING: 'قيد العد',
  REVIEW: 'بانتظار الاعتماد',
  APPLIED: 'معتمد',
  CANCELLED: 'ملغى',
};

export const MOVEMENT_TYPE: Record<string, string> = {
  OPENING: 'جرد افتتاحي',
  PURCHASE: 'إدخال',
  SALE: 'بيع / إخراج',
  RETURN: 'مرتجع',
  TRANSFER_OUT: 'نقل — خروج',
  TRANSFER_IN: 'نقل — دخول',
  ADJUSTMENT: 'تعديل',
  DAMAGE: 'تالف',
  STOCKTAKE: 'فرق جرد',
  RECEIPT_CORRECTION: 'تصحيح استلام',
  GIFT: 'هدية / إكرامية',
  SHIPPING_LOSS: 'فقد بالشحن',
  COST_ADJUSTMENT: 'تعديل كلفة',
};

/** Why stock was adjusted by hand (F-03), and where it goes in the books. */
export const ADJUSTMENT_REASON: Record<string, { label: string; account: string }> = {
  COUNT_DIFFERENCE: { label: 'فرق جرد', account: 'فروقات المخزون' },
  DAMAGE: { label: 'تالف', account: 'التالف' },
  SAMPLE: { label: 'عينة تسويق', account: 'الدعاية والتسويق' },
  INTERNAL_USE: { label: 'استهلاك داخلي', account: 'مصاريف متنوعة' },
  GIFT: { label: 'هدية / إكرامية', account: 'هدايا وإكراميات' },
};

/** سند قبض، سند صرف… — the name of each kind of journal entry (ADR-013). */
export const VOUCHER_TYPE: Record<string, string> = {
  RECEIPT: 'سند قبض',
  PAYMENT: 'سند صرف',
  TRANSFER: 'تحويل بين صناديق',
  EXCHANGE: 'صرافة',
  JOURNAL: 'قيد يومية',
  INVENTORY: 'قيد مخزون',
  REVALUATION: 'إعادة تقييم',
  REVERSAL: 'قيد عكسي',
  RETAIL: 'وردية المتجر',
  PAYROLL: 'كشف رواتب',
  INVOICE: 'فاتورة على الحساب',
};

export const FREQUENCY: Record<string, string> = { MONTHLY: 'شهري', WEEKLY: 'أسبوعي' };

export const BRANCH: Record<string, string> = { SY: 'سوريا', LY: 'ليبيا' };

/** "قبض 2026/0007": the number on the paper. */
export function voucherNumber(e: { voucherYear: number; voucherNo: number }): string {
  return `${e.voucherYear}/${String(e.voucherNo).padStart(4, '0')}`;
}

/** Today in Damascus as YYYY-MM-DD, the business date of the books. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' }).format(new Date());
}

export const ROLE: Record<string, string> = {
  owner: 'المالك',
  manager: 'مدير',
  inventory_manager: 'مدير مخزون',
  warehouse_keeper: 'أمين مستودع',
  store_staff: 'موظف متجر',
  accountant: 'محاسب',
};

export const LOCATION_KIND: Record<LocationKind, string> = {
  WAREHOUSE: 'مخزن',
  STORE: 'متجر',
  TRANSIT: 'بالطريق',
};

export const SESSION_KIND: Record<SessionKind, string> = {
  OPENING: 'جرد افتتاحي',
  RECEIVE: 'إدخال بضاعة',
  TRANSFER: 'نقل بضاعة',
  DAMAGE: 'تالف',
  // At a warehouse: goods going out (wholesale, until it has its own screens). The store sells
  // at the POS (ADR-014).
  SALE: 'إخراج بضاعة',
  RETURN: 'مرتجع',
  GIFT: 'هدية / إكرامية',
  SHIPMENT_IN: 'استلام شحنة',
};

export const RECIPIENT_KIND: Record<RecipientKind, string> = {
  SHIPPING: 'شركة شحن',
  CUSTOMER: 'زبون',
  WHOLESALE: 'تاجر جملة',
  INFLUENCER: 'مؤثر / إعلان',
  OFFICIAL: 'جهة رسمية',
  EMPLOYEE: 'موظف',
  OTHER: 'غير ذلك',
};

const numberFormat = new Intl.NumberFormat('ar-SY-u-nu-latn');

export function formatQuantity(n: number): string {
  return numberFormat.format(n);
}

/** ISO 4217 decimals: the Libyan dinar has 1000 dirhams (ADR-012). */
export const EXPONENT: Record<Currency, number> = { SYP: 2, USD: 2, LYD: 3, TRY: 2 };
export const CURRENCY_SYMBOL: Record<Currency, string> = {
  SYP: 'ل.س',
  USD: '$',
  LYD: 'د.ل',
  TRY: 'ل.ت',
};

export const CURRENCY_NAME: Record<Currency, string> = {
  SYP: 'ليرة سورية',
  USD: 'دولار',
  LYD: 'دينار ليبي',
  TRY: 'ليرة تركية',
};

/** Each price list: its currency and its names on screen (ADR-012). */
export const PRICE_META: Record<
  PriceKey,
  { currency: Currency; label: string; short: string; term: 'retail' | 'wholesale' }
> = {
  retailUsd: {
    currency: 'USD',
    label: 'المفرق — سوريا ($، بيتحوّل لليرة بالمحل)',
    short: 'مفرق $',
    term: 'retail',
  },
  retailSyp: {
    currency: 'SYP',
    label: 'المفرق بالليرة يدوي (بدل الدولار، اختياري)',
    short: 'ليرة يدوي',
    term: 'retail',
  },
  retailLyd: { currency: 'LYD', label: 'المفرق — ليبيا (د.ل)', short: 'مفرق د.ل', term: 'retail' },
  wholesale: { currency: 'USD', label: 'الجملة ($)', short: 'جملة $', term: 'wholesale' },
};

/** Minor units (string) → display. Without a currency it is USD, the reporting currency. */
export function formatMoney(minor: string | null, currency: Currency = 'USD'): string {
  if (minor === null) return '—';
  const value = BigInt(minor);
  // The sign is kept apart: -0.50 has a whole part of 0, which has no sign of its own.
  const magnitude = value < 0n ? -value : value;
  const scale = 10n ** BigInt(EXPONENT[currency]);
  const fraction = magnitude % scale;
  const text =
    numberFormat.format(magnitude / scale) +
    (fraction ? `.${fraction.toString().padStart(EXPONENT[currency], '0')}` : '');
  return `${value < 0n ? '-' : ''}${text} ${CURRENCY_SYMBOL[currency]}`;
}

/** Minor units of `currency` → USD cents at `rate` (units per 1 USD), exactly: no floats. */
export function toUsdCents(minor: string, currency: Currency, rate: string): string {
  const [whole = '0', fraction = ''] = rate.split('.');
  const micros = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0').slice(0, 6));
  if (micros === 0n) return '0';
  const n = BigInt(minor) * 100n * 1_000_000n;
  const d = 10n ** BigInt(EXPONENT[currency]) * micros;
  const magnitude = ((n < 0n ? -n : n) * 2n + d) / (2n * d);
  return (n < 0n ? -magnitude : magnitude).toString();
}

/** USD cents → minor units of `currency` at `rate` (units per 1 USD), exactly: no floats. */
export function fromUsdCents(cents: string, currency: Currency, rate: string): string {
  if (currency === 'USD') return cents;
  const [whole = '0', fraction = ''] = rate.split('.');
  const micros = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0').slice(0, 6));
  const n = BigInt(cents) * micros * 10n ** BigInt(EXPONENT[currency]);
  const d = 100n * 1_000_000n;
  const magnitude = ((n < 0n ? -n : n) * 2n + d) / (2n * d);
  return (n < 0n ? -magnitude : magnitude).toString();
}

/**
 * Minor units of a drawer currency → SYP minor units, through the dollar rates (units per
 * 1 USD). The same rule as the server (retail/pos-money.ts), so the screen shows what it will
 * charge.
 */
export function toSypMinor(
  amount: bigint,
  currency: Currency,
  rates: Partial<Record<Currency, string>>,
): bigint | null {
  if (currency === 'SYP') return amount;
  const micros = (rate: string | undefined) => {
    if (!rate) return null;
    const [whole = '0', fraction = ''] = rate.split('.');
    return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0').slice(0, 6));
  };
  const syp = micros(rates.SYP);
  const own = currency === 'USD' ? 1_000_000n : micros(rates[currency]);
  if (!syp || !own) return null;
  const n = amount * syp * 10n ** BigInt(EXPONENT.SYP);
  const d = own * 10n ** BigInt(EXPONENT[currency]);
  return (n * 2n + d) / (2n * d);
}

/**
 * A membership card, not a piece (ADR-021): product barcodes are digits only; a card is three
 * letters, a dash and its number (KSH-000127). A scanner on an Arabic layout types other letters.
 */
export function isMemberCode(code: string): boolean {
  return /^\s*[^\d\s-]{3}-?\d{1,9}\s*$/u.test(code);
}

/** A selling price, or a clear "no price yet". */
export function formatPrice(price: Money | null): string {
  return price ? formatMoney(price.amount, price.currency) : 'بدون سعر';
}

/** Both retail prices on one line: "350,000 ل.س · 125.5 د.ل". */
export function formatRetail(prices: Prices): string {
  const both = [prices.retailUsd, prices.retailSyp, prices.retailLyd].filter((p) => p !== null);
  return both.length ? both.map(formatPrice).join(' · ') : 'بدون سعر';
}

/**
 * Arabic-Indic (٠١٢) and Persian (۰۱۲) digits, and the Arabic decimal and thousands marks, as
 * the plain 0-9 . , that the rest of the app reads. A keyboard set to Arabic types them.
 */
export function normalizeDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, '.')
    .replace(/[\u066c\u060c]/g, ',');
}

/** "250000" or "1.5" as typed → minor units of `currency`, without ever using a float. */
export function toMinorUnits(text: string, currency: Currency = 'USD'): string | null {
  const digits = EXPONENT[currency];
  const clean = normalizeDigits(text).replace(/[,\s]/g, '');
  const match = new RegExp(`^(\\d{1,15})(?:\\.(\\d{1,${digits}}))?$`).exec(clean);
  if (!match) return null;
  const scale = 10n ** BigInt(digits);
  return (BigInt(match[1]!) * scale + BigInt((match[2] ?? '').padEnd(digits, '0'))).toString();
}

/** Minor units → the text a person would type ("25000000" → "250000", "150" → "1.50"). Exact. */
export function fromMinorUnits(minor: string, currency: Currency = 'USD'): string {
  const digits = EXPONENT[currency];
  const scale = 10n ** BigInt(digits);
  const value = BigInt(minor);
  const fraction = value % scale;
  return fraction === 0n
    ? (value / scale).toString()
    : `${value / scale}.${fraction.toString().padStart(digits, '0')}`;
}

/** "قطني، كتان , صوف" → ['قطني', 'كتان', 'صوف'] — Arabic and Latin commas both work. */
export const splitList = (text: string) =>
  text
    .split(/[,،]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** "ثوب عربي · سعودية · ملكي · 56" — the product name plus every chosen option. */
export function variantName(v: Pick<Variant, 'title' | 'product'>): string {
  return v.title ? `${v.product.nameAr} · ${v.title}` : v.product.nameAr;
}

/** "جوخ هندي مشخط": a value read with what it details. */
export function valueLabel(group: OptionGroup, value: OptionValue): string {
  const parts = [value.valueAr];
  for (let p = value.parentId; p;) {
    const parent = group.values.find((v) => v.id === p);
    if (!parent) break;
    parts.unshift(parent.valueAr);
    p = parent.parentId;
  }
  return parts.join(' ');
}

/**
 * What a piece can be made of: active values without active details (a value with details is a
 * heading), whose headings are active too. In list order, details right after their heading.
 */
export function choosableValues(group: OptionGroup): OptionValue[] {
  const active = (v: OptionValue): boolean =>
    v.isActive && (!v.parentId || active(group.values.find((p) => p.id === v.parentId)!));
  const out: OptionValue[] = [];
  const walk = (parentId: string | null) => {
    for (const v of group.values.filter((x) => x.parentId === parentId && active(x))) {
      const details = group.values.filter((d) => d.parentId === v.id && d.isActive);
      if (details.length) walk(v.id);
      else out.push(v);
    }
  };
  walk(null);
  return out;
}

/** What a sale put on the customer's account, in the currency it is kept in (ADR-038). */
export function owedOn(sale: { onAccount: string; onAccountUsd: string }): string {
  return sale.onAccountUsd === '0'
    ? formatMoney(sale.onAccount, 'SYP')
    : formatMoney(sale.onAccountUsd, 'USD');
}

/** wa.me wants the number in international form, digits only; a local 09… is Syrian. */
export function whatsappLink(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = `963${digits.slice(1)}`;
  // 933… and 9639… are written without a sign, too.
  else if (digits.length === 9 && digits.startsWith('9')) digits = `963${digits}`;
  return `https://wa.me/${digits}`;
}
