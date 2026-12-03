import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/routing';
import { bsDate, formatNumber, type Locale } from '@/lib/format';
import type { DeathDeclaration } from '@/lib/rescue';
import { pick } from '@/lib/i18n-helpers';
import { Note, SourceChip } from '@/components/ui';

/** The latest daily report's figures the notice is read beside, where there is one. */
interface Beside {
  missing: number;
  casualties: number;
  report_at: Date;
  report_at_bs: string;
}

/**
 * NDRRMA's notice that the persons missing since the flood have been declared dead.
 * `full` carries the notice whole, for the rescue page; otherwise it is the figures
 * and a link, for the home page.
 */
export async function DeathDeclarationCard({
  declaration,
  locale,
  beside,
  full = false,
}: {
  declaration: DeathDeclaration;
  locale: Locale;
  beside?: Beside | null;
  full?: boolean;
}) {
  const t = await getTranslations('rescue');
  const count = (value: number) => formatNumber(value, locale);
  const decided = bsDate(
    `${declaration.decision_date_ad}T00:00:00+05:45`,
    declaration.decision_date_bs,
    locale,
  );

  return (
    <section className="decl" id="declared-dead" aria-labelledby="declared-dead-title">
      <header>
        <div>
          <p className="issuer">{pick(locale, declaration.issuer_ne, declaration.issuer_en)}</p>
          <h2 id="declared-dead-title">
            {pick(locale, declaration.title_ne, declaration.title_en)}
          </h2>
        </div>
        <SourceChip>{`NDRRMA · ${t('declaredDecision', { date: decided })}`}</SourceChip>
      </header>

      <p className="statement">
        {pick(locale, declaration.statement_ne, declaration.statement_en)}
      </p>

      <div className="figures">
        <div className="dtotal">
          <b>{count(declaration.declared_dead)}</b>
          <span>{t('declaredDead')}</span>
        </div>
        <div className="dpart">
          <span>{t('declaredNepali')}</span>
          <b>{count(declaration.nepali_nationals)}</b>
          <i>{t('declaredDistricts', { count: count(declaration.nepali_districts) })}</i>
        </div>
        <div className="dpart">
          <span>{t('declaredForeign')}</span>
          <b>{count(declaration.foreign_nationals)}</b>
          <i>{t('declaredCountries', { count: count(declaration.foreign_countries) })}</i>
        </div>
      </div>

      {full ? (
        <>
          <div className="registration">
            <b>{t('declaredRegistration')}</b>
            <p>{pick(locale, declaration.registration_ne, declaration.registration_en)}</p>
          </div>
          <p className="condolence">
            {pick(locale, declaration.condolence_ne, declaration.condolence_en)}
          </p>
        </>
      ) : (
        <p className="more">
          <Link className="btn ghost sm" href="/rescue#declared-dead">
            {t('declaredMore')}
          </Link>
        </p>
      )}

      {beside ? (
        <Note>
          {t('declaredBesideNote', {
            declared: count(declaration.declared_dead),
            missing: count(beside.missing),
            casualties: count(beside.casualties),
            date: bsDate(beside.report_at, beside.report_at_bs, locale),
          })}
        </Note>
      ) : null}
    </section>
  );
}
