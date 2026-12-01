'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Icon, type IconName } from '@/components/Icon';
import { Chip } from '@/components/ui';
import { Marked, ScrollStory } from '@/components/ScrollStory';
import { CHART_COLORS } from '@/components/charts/chart-theme';
import { bsDate, formatNumber, type Locale } from '@/lib/format';
import {
  actionsByDeadline,
  actionsByTheme,
  agencyName,
  deadlineDate,
  deadlineLabel,
  themeName,
  type ActionPlanData,
  type PlanAction,
} from '@/lib/action-plan';

const MS_PER_DAY = 86_400_000;

/** One icon per theme, from the portal's own vocabulary. */
const THEME_ICONS: Record<string, IconName> = {
  investment: 'security',
  flood: 'rescue',
  tax: 'tax',
  trade: 'customs',
  credit: 'loan',
  land: 'location',
  external: 'foreign',
  primary: 'fund',
  instruments: 'chart',
  intermediaries: 'organisation',
  law: 'decisions',
  exchange: 'chart',
  debt: 'cash',
  investors: 'rescuedPersons',
  banking: 'bank',
};

export interface PlanSpan {
  startMs: number;
  endMs: number;
  at: (ms: number) => number;
}

/**
 * The plan read point by point: each action as its document words it, and beside
 * it the same action drawn — the figures it states, where its deadline falls
 * between the day of issue and the plan's last date, and the body it names.
 */
export function PlanStory({
  plan,
  actions,
  issuedAt,
  span,
  nowMs,
}: {
  plan: ActionPlanData;
  actions: PlanAction[];
  issuedAt: string;
  span: PlanSpan;
  /** Today on Nepal's calendar, known only in the browser. */
  nowMs: number | null;
}) {
  const locale = useLocale() as Locale;
  const t = useTranslations('plans');
  const ne = locale === 'ne';

  // A theme keeps the colour it has in the "by theme" chart above.
  const tones = useMemo(() => {
    const map = new Map<string, string>();
    actionsByTheme(plan).forEach(({ theme }, index) =>
      map.set(theme.code, CHART_COLORS[index % CHART_COLORS.length]!),
    );
    return map;
  }, [plan]);

  // Every dated deadline of the plan, as a faint tick on each action's track.
  const ticks = useMemo(
    () => [
      ...new Set(
        actionsByDeadline(plan)
          .filter((entry) => entry.bucket.dated)
          .map((entry) => span.at(deadlineDate(entry.actions[0]!.deadline)!.getTime())),
      ),
    ],
    [plan, span],
  );

  const total = plan.actions.length;
  const today = nowMs != null && nowMs >= span.startMs && nowMs <= span.endMs ? nowMs : null;

  const countdown = (due: Date) => {
    if (nowMs == null) return null;
    const days = Math.round((due.getTime() - nowMs) / MS_PER_DAY);
    if (days > 0) return t('daysLeft', { count: formatNumber(days, locale) });
    if (days === 0) return t('dueToday');
    return t('daysSince', { count: formatNumber(-days, locale) });
  };

  const panel = (action: PlanAction) => {
    const due = deadlineDate(action.deadline);
    const kind = action.deadline.kind;
    const atOnce = kind === 'immediate' || kind === 'prompt';
    const left = due ? span.at(due.getTime()) : 0;
    const siblings = plan.actions.filter((entry) => entry.theme === action.theme);
    const note = ne ? action.deadline.note_ne : action.deadline.note_en;
    return (
      <div className="pv">
        <div className="pv-head">
          <span className="pv-no">
            <b>{formatNumber(action.no, locale)}</b>
            <i>/ {formatNumber(total, locale)}</i>
          </span>
          <span className="pv-theme">
            <Icon name={THEME_ICONS[action.theme] ?? 'measure'} />
            {themeName(plan, action.theme, locale)}
          </span>
        </div>
        <p className="pv-title">{ne ? action.title_ne : action.title_en}</p>

        {action.figures?.length ? (
          <div className="pv-block">
            <div className="pv-label">{t('storyFigures')}</div>
            <div className={`pv-figs n${action.figures.length}`}>
              {action.figures.map((figure) => (
                <div key={figure.value_ne}>
                  <b>{ne ? figure.value_ne : figure.value_en}</b>
                  <span>{ne ? figure.label_ne : figure.label_en}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="pv-block">
          <div className="pv-label">
            <Icon name="calendar" /> {t('deadline')}
          </div>
          <div className={`dtrack${due ? '' : atOnce ? ' now' : ' undated'}`}>
            <div className="when">
              <b>{deadlineLabel(action.deadline, locale)}</b>
              {due ? <span>{bsDate(due, null, locale)}</span> : null}
              {due && countdown(due) ? <em>{countdown(due)}</em> : null}
              {atOnce ? <span>{t('fromIssue')}</span> : null}
            </div>
            <div className="bar" aria-hidden="true">
              {due ? <i className="fill" style={{ width: `${left}%` }} /> : null}
              {ticks.map((tick) => (
                <i key={tick} className="tick" style={{ left: `${tick}%` }} />
              ))}
              {due || atOnce ? <i className="due" style={{ left: `${left}%` }} /> : null}
              {today != null ? (
                <i className="today" style={{ left: `${span.at(today)}%` }}>
                  <span>{t('today')}</span>
                </i>
              ) : null}
            </div>
            <div className="ends">
              <span>
                {t('issued')} · {bsDate(issuedAt, null, locale).split(' · ')[0]}
              </span>
              <span>
                {t('kpiLast')} · {bsDate(new Date(span.endMs), null, locale).split(' · ')[0]}
              </span>
            </div>
            {note ? <p className="pv-note">{note}</p> : null}
          </div>
        </div>

        <div className="pv-block pv-more">
          <div className="pv-label">
            <Icon name="organisation" /> {t('responsible')}
          </div>
          <ul className="pv-bodies">
            {action.agencies.map((code) => {
              const share = plan.actions.filter((entry) => entry.agencies.includes(code)).length;
              return (
                <li key={code}>
                  <b>{agencyName(plan, code, locale)}</b>
                  <span className="meter" aria-hidden="true">
                    <i style={{ width: `${(share / total) * 100}%` }} />
                  </span>
                  <span>
                    {t('storyShare', {
                      count: formatNumber(share, locale),
                      total: formatNumber(total, locale),
                    })}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="pv-block pv-more">
          <div className="pv-label">
            {t('storyTheme', { count: formatNumber(siblings.length, locale) })}
          </div>
          <div className="nums">
            {siblings.map((entry) => (
              <a
                key={entry.no}
                href={`#action-${entry.no}`}
                className={`num${entry.no === action.no ? ' on' : ''}`}
                title={ne ? entry.title_ne : entry.title_en}
              >
                {formatNumber(entry.no, locale)}
              </a>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const step = (action: PlanAction) => {
    const due = deadlineDate(action.deadline);
    // The Nepali figure is the document's own words; the English rendering may write
    // the same quantity mid-sentence or spell out its per cent sign.
    const marks = (action.figures ?? []).flatMap((figure) =>
      ne
        ? [figure.value_ne]
        : [
            figure.value_en,
            figure.value_en.charAt(0).toLowerCase() + figure.value_en.slice(1),
            figure.value_en.replace('%', ' per cent'),
            figure.value_en.replace('%', ' percent'),
          ],
    );
    return (
      <article className="pstep">
        <header>
          <span className="no" aria-hidden="true">
            {formatNumber(action.no, locale)}
          </span>
          <div>
            <h3>{ne ? action.title_ne : action.title_en}</h3>
            <div className="meta">
              <Chip tone="navy">{themeName(plan, action.theme, locale)}</Chip>
              <Chip tone={action.deadline.kind === 'immediate' ? 'red' : undefined}>
                <Icon name="calendar" /> {deadlineLabel(action.deadline, locale)}
                {due ? ` · ${bsDate(due, null, locale)}` : ''}
              </Chip>
            </div>
          </div>
        </header>
        <div className="wording">
          <span className="pv-label">{ne ? t('storyWording') : t('storyRendering')}</span>
          <p>
            <Marked text={ne ? action.detail_ne : action.detail_en} marks={marks} />
          </p>
          {action.sub_items?.length ? (
            <ol className="sub">
              {action.sub_items.map((item) => (
                <li key={item.label}>
                  <b>({item.label})</b>{' '}
                  <Marked text={ne ? item.text_ne : item.text_en} marks={marks} />
                  {item.deadline ? <i> — {deadlineLabel(item.deadline, locale)}</i> : null}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
        {ne ? null : (
          <details className="original">
            <summary>{t('storyOriginal')}</summary>
            <p lang="ne">{action.detail_ne}</p>
            {action.sub_items?.length ? (
              <ol className="sub" lang="ne">
                {action.sub_items.map((item) => (
                  <li key={item.label}>
                    <b>({item.label})</b> {item.text_ne}
                  </li>
                ))}
              </ol>
            ) : null}
          </details>
        )}
        <p className="who">
          <b>{t('responsible')}:</b>{' '}
          {action.agencies.map((code) => agencyName(plan, code, locale)).join(' · ')}
        </p>
      </article>
    );
  };

  return (
    <ScrollStory
      items={actions}
      stepId={(action) => `action-${action.no}`}
      dotLabel={(action) => formatNumber(action.no, locale)}
      dotTitle={(action) => (ne ? action.title_ne : action.title_en)}
      tone={(action) => tones.get(action.theme) ?? CHART_COLORS[0]}
      panel={panel}
      step={step}
      labels={{
        rail: t('storyRail'),
        previous: t('storyPrevious'),
        next: t('storyNext'),
      }}
    />
  );
}
