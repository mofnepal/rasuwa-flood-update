'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Icon, type IconName } from '@/components/Icon';
import { ScrollStory } from '@/components/ScrollStory';
import { CHART_COLORS } from '@/components/charts/chart-theme';
import { formatNumber, type Locale } from '@/lib/format';
import type { MeasureCategory, MeasureItem } from './MeasureBrowser';

/**
 * The relief measures read one by one: the Cabinet's wording of each, and beside it
 * who the measure is for, how long it runs and which office carries it out.
 */
export function MeasureStory({
  categories,
  measures,
  all,
  icons,
  onOpen,
}: {
  categories: MeasureCategory[];
  /** The measures to walk through — the browser's filters applied. */
  measures: MeasureItem[];
  /** Every measure of the decision, for the counts. */
  all: MeasureItem[];
  icons: Record<string, IconName>;
  onOpen: (no: number) => void;
}) {
  const locale = useLocale() as Locale;
  const t = useTranslations('initiatives');
  const ne = locale === 'ne';
  const tone = (measure: MeasureItem) =>
    CHART_COLORS[
      Math.max(
        0,
        categories.findIndex((entry) => entry.code === measure.category_code),
      ) % CHART_COLORS.length
    ]!;

  const panel = (measure: MeasureItem) => {
    const siblings = all.filter((entry) => entry.category_code === measure.category_code);
    return (
      <div className="pv">
        <div className="pv-head">
          <span className="pv-no">
            <b>{formatNumber(measure.no, locale)}</b>
            <i>/ {formatNumber(all.length, locale)}</i>
          </span>
          <span className="pv-theme">
            <Icon name={icons[measure.category_code] ?? 'measure'} />
            {measure.category_code}. {ne ? measure.category_ne : measure.category_en}
          </span>
        </div>
        <p className="pv-title">{ne ? measure.title_ne : measure.title_en}</p>

        <div className="pv-block">
          <div className="pv-label">
            <Icon name="rescuedPersons" /> {t('who')}
          </div>
          <p className="pv-text" lang="ne">
            {measure.who_ne}
          </p>
        </div>

        {measure.deadline_ne ? (
          <div className="pv-block">
            <div className="pv-label">
              <Icon name="calendar" /> {t('deadline')}
            </div>
            <div className="pv-figs n1">
              <div>
                <b lang="ne">{measure.deadline_ne}</b>
              </div>
            </div>
          </div>
        ) : null}

        <div className="pv-block">
          <div className="pv-label">
            <Icon name="organisation" /> {t('implementedBy')}
          </div>
          <ul className="pv-bodies">
            <li>
              <b>{ne ? measure.agency_ne : measure.agency_en}</b>
            </li>
          </ul>
        </div>

        <div className="pv-block pv-more">
          <div className="pv-label">
            {t('storyCategory', { count: formatNumber(siblings.length, locale) })}
          </div>
          <div className="nums">
            {siblings.map((entry) => (
              <a
                key={entry.no}
                href={`#measure-${entry.no}`}
                className={`num${entry.no === measure.no ? ' on' : ''}`}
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

  const step = (measure: MeasureItem) => (
    <article className="pstep">
      <header>
        <span className="no" aria-hidden="true">
          {formatNumber(measure.no, locale)}
        </span>
        <div>
          <h3>{ne ? measure.title_ne : measure.title_en}</h3>
          <div className="meta">
            <span className="chip n">
              {measure.category_code}. {ne ? measure.category_ne : measure.category_en}
            </span>
            <span className="chip">{ne ? measure.agency_ne : measure.agency_en}</span>
          </div>
        </div>
      </header>
      <div className="wording">
        <span className="pv-label">{t('cabinetWording')}</span>
        <p lang="ne">{measure.cabinet_text_ne ?? measure.benefit_ne}</p>
      </div>
      {ne ? null : <p className="who">{t('englishNote')}</p>}
      <p className="who">
        <button type="button" className="btn ghost sm" onClick={() => onOpen(measure.no)}>
          <Icon name="measure" /> {t('measure')} {formatNumber(measure.no, locale)}
        </button>
      </p>
    </article>
  );

  return (
    <ScrollStory
      items={measures}
      stepId={(measure) => `measure-${measure.no}`}
      dotLabel={(measure) => formatNumber(measure.no, locale)}
      dotTitle={(measure) => (ne ? measure.title_ne : measure.title_en)}
      tone={tone}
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
