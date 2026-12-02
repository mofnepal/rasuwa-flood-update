'use client';

import { useEffect, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Icon } from '@/components/Icon';
import { Chip } from '@/components/ui';
import {
  bsDate,
  formatAD,
  formatNumber,
  kathmanduDay,
  toNepaliDigits,
  type Locale,
} from '@/lib/format';
import { adToBs, BS_MONTHS_EN, BS_MONTHS_NE } from '@/lib/bs';
import {
  actionsByDeadline,
  agencyName,
  deadlineBucket,
  deadlineDate,
  deadlineLabel,
  themeName,
  type ActionPlanData,
  type PlanAction,
} from '@/lib/action-plan';
import { PlanStory } from './PlanStory';

/** Marks closer than this share of the axis are drawn as one, a row for each deadline. */
const CLUSTER_GAP = 6;

/**
 * The roadmap and the actions of one plan, with the filters that join them:
 * choosing a deadline column, a theme or a body narrows what is shown beneath.
 * The actions open as a walk-through — each one's wording beside a panel that
 * draws it — and can be read as a list of cards or a table instead.
 * Deep link: `?a=<no>` opens that action.
 */
export function PlanDashboard({ plan, issuedAt }: { plan: ActionPlanData; issuedAt: string }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('plans');
  const [theme, setTheme] = useState('');
  const [agency, setAgency] = useState('');
  const [deadline, setDeadline] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [view, setView] = useState<'cards' | 'story' | 'table'>('cards');

  // Read in the browser, so it works on the static edition too.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    // The cards open first; `?v=story` links straight into the walk-through.
    if (search.get('v') === 'story') setView('story');
    const linked = Number(search.get('a'));
    if (!linked) return;
    setOpen(linked);
    // Once now, and once after the charts above have taken their height — unless the
    // reader has already moved on by then.
    const jump = () =>
      document
        .getElementById(`action-${linked}`)
        ?.scrollIntoView({ block: 'start', behavior: 'instant' });
    jump();
    const settled = window.setTimeout(jump, 600);
    const cancel = () => window.clearTimeout(settled);
    const moves = ['pointerdown', 'wheel', 'keydown', 'touchstart'] as const;
    moves.forEach((type) => window.addEventListener(type, cancel, { once: true, passive: true }));
    return () => {
      cancel();
      moves.forEach((type) => window.removeEventListener(type, cancel));
    };
  }, []);

  const columns = useMemo(() => actionsByDeadline(plan), [plan]);

  // The axis runs from the day the plan was issued to its last dated deadline.
  // "Immediately" and "promptly" sit at the start; undated actions stand apart.
  // Deadlines that fall within a few days of each other share one mark, each kept
  // under its own wording, so their labels never sit on top of one another.
  const { timeline, undated, span } = useMemo(() => {
    const startMs = kathmanduDay(new Date(issuedAt)).getTime();
    const dated = columns.filter((entry) => entry.bucket.dated);
    const dateOf = (entry: (typeof dated)[number]) =>
      deadlineDate(entry.actions[0]!.deadline)!.getTime();
    const endMs = dated.length ? Math.max(...dated.map(dateOf)) : startMs + 86_400_000;
    const at = (ms: number) =>
      Math.min(100, Math.max(0, ((ms - startMs) / (endMs - startMs)) * 100));
    const timeline: { left: number; entries: typeof dated }[] = [];
    for (const entry of dated) {
      const left = at(dateOf(entry));
      const last = timeline[timeline.length - 1];
      if (last && left - last.left < CLUSTER_GAP) last.entries.push(entry);
      else timeline.push({ left, entries: [entry] });
    }
    return {
      timeline,
      undated: columns.find((entry) => entry.bucket.kind === 'none') ?? null,
      span: { startMs, endMs, at },
    };
  }, [columns, issuedAt]);
  const dense = timeline.some((mark) => mark.entries.length > 2);

  // "मंसिर २९ – पुष १" over "15 Dec – 16 Dec 2026": the days a shared mark covers.
  const dayRange = (from: Date, to: Date) => {
    const bs = (date: Date) => {
      const { month, day } = adToBs(date);
      return locale === 'ne'
        ? `${BS_MONTHS_NE[month - 1]} ${toNepaliDigits(day)}`
        : `${BS_MONTHS_EN[month - 1]} ${day}`;
    };
    if (from.getTime() === to.getTime()) return bsDate(from, null, locale, { separator: '\n' });
    return `${bs(from)} – ${bs(to)}\n${formatAD(from).replace(/ \d{4}$/, '')} – ${formatAD(to)}`;
  };

  const atOnce = columns.filter(
    (entry) => entry.bucket.kind === 'immediate' || entry.bucket.kind === 'prompt',
  );

  const renderNums = (actions: PlanAction[]) => (
    <div className="nums">
      {actions.map((action) => (
        <a
          key={action.no}
          href={`#action-${action.no}`}
          className={`num${open === action.no ? ' on' : ''}`}
          title={locale === 'ne' ? action.title_ne : action.title_en}
          onClick={() => setOpen(action.no)}
        >
          {formatNumber(action.no, locale)}
        </a>
      ))}
    </div>
  );

  // The boxes either side of the axis: what is due at once, and what carries no date.
  const renderBox = (entry: { bucket: { key: string }; actions: PlanAction[] }, tone: string) => {
    const on = deadline === entry.bucket.key;
    const sample = entry.actions[0]!.deadline;
    return (
      <div key={entry.bucket.key} className={`col boxed ${tone}${on ? ' on' : ''}`}>
        <button
          type="button"
          className="head"
          aria-pressed={on}
          onClick={() => setDeadline(on ? '' : entry.bucket.key)}
          title={t('roadmapPick')}
        >
          <em>{formatNumber(entry.actions.length, locale)}</em>
          <b>{deadlineLabel(sample, locale)}</b>
          <span>{tone === 'undated' ? t('undatedSub') : t('fromIssue')}</span>
        </button>
        {renderNums(entry.actions)}
      </div>
    );
  };

  // Today's mark is placed in the browser, on Nepal's calendar day.
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => setNowMs(kathmanduDay(new Date()).getTime()), []);
  const today =
    nowMs != null && nowMs >= span.startMs && nowMs <= span.endMs ? span.at(nowMs) : null;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return plan.actions.filter((action) => {
      if (theme && action.theme !== theme) return false;
      if (agency && !action.agencies.includes(agency)) return false;
      if (deadline && deadlineBucket(action.deadline).key !== deadline) return false;
      if (!needle) return true;
      const haystack = [
        action.no,
        action.title_ne,
        action.title_en,
        action.detail_ne,
        action.detail_en,
        ...action.agencies.map((code) => agencyName(plan, code, locale)),
        themeName(plan, action.theme, locale),
        ...(action.sub_items ?? []).flatMap((item) => [item.text_ne, item.text_en]),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [plan, theme, agency, deadline, query, locale]);

  const filtering = Boolean(theme || agency || deadline || query);
  const clear = () => {
    setTheme('');
    setAgency('');
    setDeadline('');
    setQuery('');
  };

  const dueLine = (action: PlanAction) => {
    const date = deadlineDate(action.deadline);
    const label = deadlineLabel(action.deadline, locale);
    return date ? `${label} · ${bsDate(date, null, locale)}` : label;
  };

  return (
    <>
      {/* ── roadmap: "at once" boxes, a time axis of dated deadlines, an undated box ── */}
      <div
        className={`roadmap${atOnce.length ? ' has-lead' : ''}${undated ? ' has-undated' : ''}${
          dense ? ' dense' : ''
        }`}
      >
        {atOnce.length ? (
          <div className="side lead">{atOnce.map((entry) => renderBox(entry, 'now'))}</div>
        ) : null}
        <div className="axis" role="list">
          <div className="line" aria-hidden="true" />
          <div className="issued" aria-hidden="true">
            <i />
          </div>
          <div className="issuedlabel">
            {t('issued')} · {bsDate(issuedAt, null, locale)}
          </div>
          {today != null ? (
            <div className="today" style={{ left: `${today}%` }} aria-hidden="true">
              <span>{t('today')}</span>
            </div>
          ) : null}
          {timeline.map(({ left, entries }, index) => {
            const side = index % 2 ? ' below' : '';
            if (entries.length > 1) {
              // Several deadlines within days of each other: one mark, a row for each.
              const from = deadlineDate(entries[0]!.actions[0]!.deadline)!;
              const to = deadlineDate(entries[entries.length - 1]!.actions[0]!.deadline)!;
              const count = entries.reduce((sum, entry) => sum + entry.actions.length, 0);
              const anyOn = entries.some((entry) => deadline === entry.bucket.key);
              return (
                <div
                  key={entries[0]!.bucket.key}
                  role="listitem"
                  className={`col cluster${anyOn ? ' on' : ''}${side}`}
                  style={{ left: `${left}%` }}
                >
                  <div className="head">
                    <em>{formatNumber(count, locale)}</em>
                    <span>{dayRange(from, to)}</span>
                  </div>
                  <div className="stack">
                    {entries.map(({ bucket, actions }) => {
                      const on = deadline === bucket.key;
                      return (
                        <div className="row" key={bucket.key}>
                          <button
                            type="button"
                            className={`pill${on ? ' on' : ''}`}
                            aria-pressed={on}
                            onClick={() => setDeadline(on ? '' : bucket.key)}
                            title={t('roadmapPick')}
                          >
                            {deadlineLabel(actions[0]!.deadline, locale)}
                          </button>
                          {renderNums(actions)}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            }
            const { bucket, actions } = entries[0]!;
            const sample = actions[0]!.deadline;
            const date = deadlineDate(sample);
            const on = deadline === bucket.key;
            return (
              <div
                key={bucket.key}
                role="listitem"
                className={`col${on ? ' on' : ''}${side}`}
                style={{ left: `${left}%` }}
              >
                <button
                  type="button"
                  className="head"
                  aria-pressed={on}
                  onClick={() => setDeadline(on ? '' : bucket.key)}
                  title={t('roadmapPick')}
                >
                  <em>{formatNumber(actions.length, locale)}</em>
                  <b>{deadlineLabel(sample, locale)}</b>
                  <span>{date ? bsDate(date, null, locale, { separator: '\n' }) : ''}</span>
                </button>
                {renderNums(actions)}
              </div>
            );
          })}
        </div>
        {undated ? <div className="side">{renderBox(undated, 'undated')}</div> : null}
      </div>

      {/* ── filters ─────────────────────────────────────────────────────── */}
      <div className="filters planfilters">
        <label className="srch">
          <Icon name="search" />
          <input
            type="search"
            value={query}
            placeholder={t('search')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <select
          value={theme}
          onChange={(event) => setTheme(event.target.value)}
          aria-label={t('allThemes')}
        >
          <option value="">{t('allThemes')}</option>
          {plan.themes.map((entry) => (
            <option key={entry.code} value={entry.code}>
              {locale === 'ne' ? entry.name_ne : entry.name_en}
            </option>
          ))}
        </select>
        <select
          value={agency}
          onChange={(event) => setAgency(event.target.value)}
          aria-label={t('allAgencies')}
        >
          <option value="">{t('allAgencies')}</option>
          {plan.agencies.map((entry) => (
            <option key={entry.code} value={entry.code}>
              {locale === 'ne' ? entry.name_ne : entry.name_en}
            </option>
          ))}
        </select>
        <select
          value={deadline}
          onChange={(event) => setDeadline(event.target.value)}
          aria-label={t('allDeadlines')}
        >
          <option value="">{t('allDeadlines')}</option>
          {columns.map(({ bucket, actions }) => (
            <option key={bucket.key} value={bucket.key}>
              {deadlineLabel(actions[0]!.deadline, locale)}
            </option>
          ))}
        </select>
        <span className="count">
          {t('showing', {
            shown: formatNumber(filtered.length, locale),
            total: formatNumber(plan.actions.length, locale),
          })}
        </span>
        <div className="tabs view" role="group" aria-label={t('view')}>
          <button
            type="button"
            className={view === 'cards' ? 'on' : ''}
            onClick={() => setView('cards')}
          >
            {t('viewCards')}
          </button>
          <button
            type="button"
            className={view === 'story' ? 'on' : ''}
            onClick={() => setView('story')}
          >
            {t('viewStory')}
          </button>
          <button
            type="button"
            className={view === 'table' ? 'on' : ''}
            onClick={() => setView('table')}
          >
            {t('viewTable')}
          </button>
        </div>
        {filtering ? (
          <button type="button" className="btn ghost sm" onClick={clear}>
            <Icon name="close" /> {t('clear')}
          </button>
        ) : null}
      </div>

      {/* ── the actions ─────────────────────────────────────────────────── */}
      {filtered.length === 0 ? (
        <div className="empty">{t('noMatch')}</div>
      ) : view === 'story' ? (
        <PlanStory plan={plan} actions={filtered} issuedAt={issuedAt} span={span} nowMs={nowMs} />
      ) : view === 'table' ? (
        <div className="tscroll">
          <table className="tbl plan-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t('actions')}</th>
                <th>{t('responsible')}</th>
                <th>{t('deadline')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((action) => (
                <tr key={action.no} id={`row-${action.no}`}>
                  <td className="amt">{formatNumber(action.no, locale)}</td>
                  <td>
                    <b>{locale === 'ne' ? action.title_ne : action.title_en}</b>
                    <br />
                    <small>{themeName(plan, action.theme, locale)}</small>
                  </td>
                  <td>
                    {action.agencies
                      .map((code) => agencyName(plan, code, locale, true))
                      .join(' · ')}
                  </td>
                  <td>{dueLine(action)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ol className="plan-actions">
          {filtered.map((action) => {
            const expanded = open === action.no;
            return (
              <li key={action.no} id={`action-${action.no}`} className={expanded ? 'open' : ''}>
                <span className="no" aria-hidden="true">
                  {formatNumber(action.no, locale)}
                </span>
                <div className="body">
                  <button
                    type="button"
                    className="ttl"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : action.no)}
                  >
                    {locale === 'ne' ? action.title_ne : action.title_en}
                  </button>
                  <div className="meta">
                    <Chip tone="navy">{themeName(plan, action.theme, locale)}</Chip>
                    {action.agencies.map((code) => (
                      <Chip key={code}>{agencyName(plan, code, locale, true)}</Chip>
                    ))}
                    <Chip tone={action.deadline.kind === 'immediate' ? 'red' : undefined}>
                      <Icon name="calendar" /> {dueLine(action)}
                    </Chip>
                  </div>
                  {expanded ? (
                    <div className="detail">
                      <p>{locale === 'ne' ? action.detail_ne : action.detail_en}</p>
                      {action.sub_items?.length ? (
                        <ol className="sub">
                          {action.sub_items.map((item) => (
                            <li key={item.label}>
                              <b>({item.label})</b> {locale === 'ne' ? item.text_ne : item.text_en}
                              {item.deadline ? (
                                <i> — {deadlineLabel(item.deadline, locale)}</i>
                              ) : null}
                            </li>
                          ))}
                        </ol>
                      ) : null}
                      {action.deadline.note_ne || action.deadline.note_en ? (
                        <p className="dl">
                          <Icon name="clock" />{' '}
                          {locale === 'ne' ? action.deadline.note_ne : action.deadline.note_en}
                        </p>
                      ) : null}
                      <p className="who">
                        <b>{t('responsible')}:</b>{' '}
                        {action.agencies.map((code) => agencyName(plan, code, locale)).join(' · ')}
                      </p>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
