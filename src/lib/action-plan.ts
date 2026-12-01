import { z } from 'zod';
import { BS_MONTHS_EN, BS_MONTHS_NE, BS_MONTH_DAYS, bsToAd } from './bs';
import { toWesternDigits, toNepaliDigits, type Locale } from './format';

/**
 * A government action plan — a numbered list of actions, each with the body the
 * plan makes responsible and the deadline it sets. The first is the Ministry of
 * Finance's Capital Market Strengthening and Revival Action Plan, 2083; the same
 * shape takes any later plan, so the dashboard needs no change to show one.
 *
 * `ActionPlan.data` is validated against this schema before it is saved.
 */

const deadlineSchema = z.object({
  /// `immediate` is the document's "तत्काल", `prompt` its "यथाशीघ्र", `month_end`
  /// its "<month> मसान्तभित्र", `within_days` its "<n> दिनभित्र" counted from the day
  /// the plan was issued, `from_date` its "<month> <day> गतेदेखि"; `none` where the
  /// action carries no date.
  kind: z.enum(['immediate', 'prompt', 'month_end', 'within_days', 'from_date', 'none']),
  bs_year: z.number().int().optional(),
  /// 1–12
  bs_month: z.number().int().min(1).max(12).optional(),
  /// `from_date` only: the day of the month.
  bs_day: z.number().int().min(1).max(32).optional(),
  /// `within_days` only: the number of days, and the date they run out — the issue
  /// date plus that many days, checked when the plan is loaded.
  days: z.number().int().positive().optional(),
  due_ad: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  note_ne: z.string().optional(),
  note_en: z.string().optional(),
});

const subItemSchema = z.object({
  label: z.string(),
  text_ne: z.string(),
  text_en: z.string(),
  deadline: deadlineSchema.optional(),
});

/**
 * A quantity the action itself states — an amount, a rate, a period — lifted out so
 * the walk-through can draw it. `value_ne` is the document's own words and must be
 * found in the action's Nepali text; the label says what the quantity is.
 */
const figureSchema = z.object({
  value_ne: z.string().min(1),
  value_en: z.string().min(1),
  label_ne: z.string().min(1),
  label_en: z.string().min(1),
});

export const actionSchema = z.object({
  no: z.number().int().positive(),
  theme: z.string(),
  agencies: z.array(z.string()).min(1),
  title_ne: z.string(),
  title_en: z.string(),
  detail_ne: z.string(),
  detail_en: z.string(),
  deadline: deadlineSchema,
  sub_items: z.array(subItemSchema).optional(),
  figures: z.array(figureSchema).max(3).optional(),
  /// What the ministry reports about the action; every action starts `planned`.
  status: z.enum(['planned', 'in_progress', 'done']).optional(),
});

export const actionPlanSchema = z.object({
  short_ne: z.string(),
  short_en: z.string(),
  context_ne: z.string(),
  context_en: z.string(),
  themes: z.array(z.object({ code: z.string(), name_ne: z.string(), name_en: z.string() })),
  agencies: z.array(
    z.object({
      code: z.string(),
      name_ne: z.string(),
      name_en: z.string(),
      short_ne: z.string(),
      short_en: z.string(),
    }),
  ),
  actions: z.array(actionSchema).min(1),
  /// How the bodies, dates and themes were read from the document, where that needs
  /// saying; shown beneath the roadmap in place of the general note.
  note_ne: z.string().optional(),
  note_en: z.string().optional(),
});

export type PlanDeadline = z.infer<typeof deadlineSchema>;
export type PlanFigure = z.infer<typeof figureSchema>;
export type PlanAction = z.infer<typeof actionSchema>;
export type ActionPlanData = z.infer<typeof actionPlanSchema>;

/**
 * The order deadlines are laid out in: at once, then by the date each falls on,
 * then undated. Deadlines worded differently keep their own bucket even when they
 * fall on the same day — "within 15 days" and "by the end of Mangsir" stay apart.
 */
export interface DeadlineBucket {
  kind: PlanDeadline['kind'];
  key: string;
  order: number;
  /** True where the deadline falls on a date the roadmap can place. */
  dated: boolean;
}

const MS_PER_DAY = 86_400_000;
const KIND_RANK = { within_days: 0, month_end: 1, from_date: 2 } as const;

export function deadlineBucket(deadline: PlanDeadline): DeadlineBucket {
  switch (deadline.kind) {
    case 'immediate':
      return { kind: 'immediate', key: 'immediate', order: 0, dated: false };
    case 'prompt':
      return { kind: 'prompt', key: 'prompt', order: 1, dated: false };
    case 'month_end':
    case 'within_days':
    case 'from_date': {
      const day = Math.round(deadlineDate(deadline)!.getTime() / MS_PER_DAY);
      const key =
        deadline.kind === 'month_end'
          ? `${deadline.bs_year}-${String(deadline.bs_month).padStart(2, '0')}`
          : deadline.kind === 'within_days'
            ? `d${deadline.days}`
            : `from-${deadline.bs_year}-${deadline.bs_month}-${deadline.bs_day}`;
      // Sorted by date; on the same day, the day-count first, then the month end.
      return {
        kind: deadline.kind,
        key,
        order: 100 + day * 10 + KIND_RANK[deadline.kind],
        dated: true,
      };
    }
    default:
      return { kind: 'none', key: 'none', order: Number.MAX_SAFE_INTEGER, dated: false };
  }
}

/** The last day of a BS month, as an AD date at UTC midnight. */
export function bsMonthEnd(year: number, month: number): Date {
  const days = BS_MONTH_DAYS[year]?.[month - 1];
  if (!days) throw new RangeError(`BS ${year}/${month} is outside the calendar table`);
  return bsToAd({ year, month, day: days });
}

/** "असोज मसान्त" / "End of Asoj" — the deadline as the document words it. */
export function deadlineLabel(deadline: PlanDeadline, locale: Locale): string {
  const ne = locale === 'ne';
  switch (deadline.kind) {
    case 'immediate':
      return ne ? 'तत्काल' : 'Immediately';
    case 'prompt':
      return ne ? 'यथाशीघ्र' : 'Promptly';
    case 'month_end': {
      const month = deadline.bs_month!;
      const name = ne ? BS_MONTHS_NE[month - 1] : BS_MONTHS_EN[month - 1];
      return ne ? `${name} मसान्त` : `End of ${name}`;
    }
    case 'within_days':
      return ne
        ? `${toNepaliDigits(String(deadline.days))} दिनभित्र`
        : `Within ${deadline.days} days`;
    case 'from_date': {
      const month = deadline.bs_month!;
      const name = ne ? BS_MONTHS_NE[month - 1] : BS_MONTHS_EN[month - 1];
      return ne
        ? `${name} ${toNepaliDigits(String(deadline.bs_day))} देखि`
        : `From ${name} ${deadline.bs_day}`;
    }
    default:
      return ne ? 'मिति नतोकिएको' : 'No date set';
  }
}

/** The AD date a dated deadline falls on, at UTC midnight; null for the undated kinds. */
export function deadlineDate(deadline: PlanDeadline): Date | null {
  switch (deadline.kind) {
    case 'month_end':
      return bsMonthEnd(deadline.bs_year!, deadline.bs_month!);
    case 'within_days':
      return new Date(`${deadline.due_ad}T00:00:00.000Z`);
    case 'from_date':
      return bsToAd({ year: deadline.bs_year!, month: deadline.bs_month!, day: deadline.bs_day! });
    default:
      return null;
  }
}

/** The issue date plus `days`, as YYYY-MM-DD — what a `within_days` deadline must carry. */
export function dueAfterDays(issuedAd: string, days: number): string {
  return new Date(Date.parse(`${issuedAd}T00:00:00.000Z`) + days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

/** Every Nepali sentence of an action: its wording and that of its sub-items. */
export function actionTextNe(action: PlanAction): string {
  return [action.detail_ne, ...(action.sub_items ?? []).map((item) => item.text_ne)].join(' ');
}

const NUMBER_WORDS: Record<string, number> = { एक: 1, तीस: 30, one: 1, thirty: 30 };
const MULTIPLIERS: Record<string, number> = {
  लाख: 1e5,
  करोड: 1e7,
  अर्ब: 1e9,
  lakh: 1e5,
  crore: 1e7,
  million: 1e6,
  billion: 1e9,
};

/**
 * The numbers a figure's wording carries, smallest first — "रु. ८ लाख" and
 * "NPR 800,000" both give [800000] — so the two languages can be held to each other.
 */
export function figureNumbers(text: string): number[] {
  const tokens = toWesternDigits(text)
    .toLowerCase()
    .replace(/(\d),(?=\d)/g, '$1')
    .split(/[^\p{L}\p{M}\d.]+/u)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  const numbers: number[] = [];
  tokens.forEach((token, index) => {
    const leading = /^\d+(\.\d+)?/.exec(token)?.[0];
    const value = leading != null ? Number(leading) : NUMBER_WORDS[token];
    if (value == null) return;
    numbers.push(value * (MULTIPLIERS[tokens[index + 1] ?? ''] ?? 1));
  });
  return numbers.sort((a, b) => a - b);
}

export function themeName(plan: ActionPlanData, code: string, locale: Locale): string {
  const theme = plan.themes.find((entry) => entry.code === code);
  return theme ? (locale === 'ne' ? theme.name_ne : theme.name_en) : code;
}

export function agencyName(
  plan: ActionPlanData,
  code: string,
  locale: Locale,
  short = false,
): string {
  const agency = plan.agencies.find((entry) => entry.code === code);
  if (!agency) return code;
  if (short) return locale === 'ne' ? agency.short_ne : agency.short_en;
  return locale === 'ne' ? agency.name_ne : agency.name_en;
}

/** Actions per deadline bucket, in deadline order; every bucket carries its actions. */
export function actionsByDeadline(plan: ActionPlanData) {
  const buckets = new Map<string, { bucket: DeadlineBucket; actions: PlanAction[] }>();
  for (const action of plan.actions) {
    const bucket = deadlineBucket(action.deadline);
    const entry = buckets.get(bucket.key) ?? { bucket, actions: [] };
    entry.actions.push(action);
    buckets.set(bucket.key, entry);
  }
  return [...buckets.values()].sort((a, b) => a.bucket.order - b.bucket.order);
}

/** Actions per responsible body — an action with two bodies counts once for each. */
export function actionsByAgency(plan: ActionPlanData) {
  return plan.agencies
    .map((agency) => ({
      agency,
      actions: plan.actions.filter((action) => action.agencies.includes(agency.code)),
    }))
    .filter((entry) => entry.actions.length > 0)
    .sort((a, b) => b.actions.length - a.actions.length);
}

export function actionsByTheme(plan: ActionPlanData) {
  return plan.themes
    .map((theme) => ({
      theme,
      actions: plan.actions.filter((action) => action.theme === theme.code),
    }))
    .filter((entry) => entry.actions.length > 0)
    .sort((a, b) => b.actions.length - a.actions.length);
}

/** The nearest dated deadline still ahead of `now`, or the last one if all have passed. */
export function nextDeadline(plan: ActionPlanData, now = new Date()) {
  const dated = actionsByDeadline(plan).filter((entry) => entry.bucket.dated);
  if (dated.length === 0) return null;
  const upcoming = dated.find(
    (entry) => deadlineDate(entry.actions[0]!.deadline)!.getTime() >= now.getTime(),
  );
  return upcoming ?? dated[dated.length - 1]!;
}
