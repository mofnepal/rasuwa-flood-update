/**
 * Seeds the portal from `seed/` — the ministry's own source documents.
 *
 * Everything loaded here is already verified by the Fund Section, so it is
 * created with status `published` and attributed to the seed publisher account.
 * Re-running is safe: records are upserted on their natural keys.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { hash } from '@node-rs/argon2';
import {
  PrismaClient,
  type AssistanceKind,
  type ContributorType,
  type DecisionKind,
  type Network,
  type PaymentMode,
  type Prisma,
  type Role,
} from '@prisma/client';
import { attachmentKindOf, putLocalFile } from '../src/lib/storage';
import { suggestSector } from '../src/lib/sectors';
import { parseBsLabel, bsToAd } from '../src/lib/bs';
import {
  actionPlanSchema,
  actionTextNe,
  dueAfterDays,
  figureNumbers,
} from '../src/lib/action-plan';
import { DISASTER_SLUG, SETTING_KEYS } from '../src/lib/constants';
import { deathDeclarationSchema } from '../src/lib/rescue';

const prisma = new PrismaClient();
const ROOT = process.cwd();
const SEED = path.join(ROOT, 'seed');

/** Nepal Time, so a "17:00" in a source document stays 17:00 in the database. */
function npt(date: string, time = '00:00:00'): Date {
  return new Date(`${date}T${time}+05:45`);
}

async function readCsv(file: string): Promise<Record<string, string>[]> {
  const text = await readFile(path.join(SEED, file), 'utf8');
  const lines = text.replace(/\r/g, '').split('\n').filter(Boolean);
  const header = splitCsvLine(lines[0]!);
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])) as Record<string, string>;
  });
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

async function readJson<T>(file: string, base = SEED): Promise<T> {
  return JSON.parse(await readFile(path.join(base, file), 'utf8')) as T;
}

/** Stores a reference document and returns its Attachment id (deduped by sha256). */
const attachmentCache = new Map<string, string>();
async function attach(relativePath: string, uploadedById: string): Promise<string | null> {
  const cached = attachmentCache.get(relativePath);
  if (cached) return cached;
  const absolute = path.isAbsolute(relativePath)
    ? relativePath
    : path.join(ROOT, relativePath.replace(/^reference\//, 'reference/'));
  let stored;
  try {
    stored = await putLocalFile(absolute);
  } catch {
    console.warn(`  ! reference file missing, skipped: ${relativePath}`);
    return null;
  }
  const existing = await prisma.attachment.findFirst({ where: { sha256: stored.sha256 } });
  const record =
    existing ??
    (await prisma.attachment.create({
      data: {
        kind: attachmentKindOf(stored.filename),
        filename: stored.filename,
        url: stored.url,
        sha256: stored.sha256,
        size: stored.size,
        uploadedById,
      },
    }));
  attachmentCache.set(relativePath, record.id);
  return record.id;
}

async function main() {
  console.log('Seeding रसुवा–भोटेकोशी बाढी अपडेट …');

  /* ---------- users ---------- */
  // No default. The seeded accounts include admin@mof.gov.np and those addresses
  // are in the repository; a known fallback password would let anyone sign in
  // to a deployment that forgot to set one.
  const seedPassword = process.env.SEED_PASSWORD;
  if (!seedPassword || seedPassword.length < 12 || seedPassword === 'ChangeMe#2083') {
    console.error(
      'SEED_PASSWORD must be set to a password of at least 12 characters before seeding.\n' +
        'Generate one with:  openssl rand -base64 24',
    );
    process.exit(1);
  }
  const accounts: { email: string; name: string; role: Role }[] = [
    { email: 'admin@mof.gov.np', name: 'Portal Administrator', role: 'admin' },
    { email: 'publisher@mof.gov.np', name: 'Fund Section — Publisher', role: 'publisher' },
    { email: 'verifier@mof.gov.np', name: 'Fund Section — Verifier', role: 'verifier' },
    { email: 'entry@mof.gov.np', name: 'Fund Section — Data Entry', role: 'entry' },
  ];
  const passwordHash = await hash(seedPassword);
  const users: Record<string, string> = {};
  for (const account of accounts) {
    const user = await prisma.user.upsert({
      where: { email: account.email },
      update: { name: account.name, role: account.role, active: true },
      create: { ...account, passwordHash },
    });
    users[account.role] = user.id;
  }
  const publisherId = users.publisher!;
  console.log(`  users: ${accounts.length}`);

  /* ---------- disaster ---------- */
  const disaster = await prisma.disaster.upsert({
    where: { slug: DISASTER_SLUG },
    update: { active: true },
    create: {
      slug: DISASTER_SLUG,
      name_ne: 'रसुवा–भोटेकोशी बाढी, २०८३',
      name_en: 'Rasuwa–Bhotekoshi flood, 2083',
      event_date_ad: npt('2026-08-26'),
      event_date_bs: '२०८३ भदौ १०',
      active: true,
    },
  });
  const disasterId = disaster.id;

  /* ---------- published status metadata shared by every seeded record ---------- */
  const published = {
    status: 'published' as const,
    verifiedById: users.verifier!,
    verifiedAt: npt('2026-09-07', '09:00:00'),
    publishedById: publisherId,
    publishedAt: npt('2026-09-07', '17:00:00'),
    createdById: users.entry!,
  };

  /* ---------- category B — handovers to the Hon. Finance Minister ---------- */
  // B is NPR only. A row marked category D in the source list is a foreign-currency
  // contribution — such as the Embassy of China's USD 200,000 cheque — and belongs to
  // foreign assistance alone. Counting it here as well would double-count it.
  // A row marked N carries no amount: the Fund Section re-listed that contribution
  // under a later serial, where it is counted.
  const contributionRows = await readCsv('inperson_contributions.csv');
  const handoverRows = contributionRows.filter(
    (row) => !row.category?.startsWith('D') && !row.category?.startsWith('N'),
  );
  const movedToForeign = contributionRows.filter((row) => row.category?.startsWith('D')).length;
  const relisted = contributionRows.filter((row) => row.category?.startsWith('N')).length;
  // Their serials are recorded so the register does not report them as a gap in
  // its numbering — they are not missing, they are counted elsewhere.
  const serialsInForeign = contributionRows
    .filter((row) => row.category?.startsWith('D') || row.category?.startsWith('N'))
    .map((row) => Number(row.sn))
    .filter((sn) => Number.isFinite(sn));

  await prisma.contribution.deleteMany({ where: { disasterId } });
  const contributions: Prisma.ContributionCreateManyInput[] = handoverRows.map((row) => {
    const contributorType = row.contributor_type as ContributorType;
    return {
      disasterId,
      sn: row.sn ? Number(row.sn) : null,
      date_ad: npt(row.date_ad!),
      date_bs: row.date_bs!,
      contributor_name: row.contributor_name!,
      contributor_type: contributorType,
      payment_mode: row.payment_mode as PaymentMode,
      amount_npr: row.amount_npr ? row.amount_npr : null,
      amount_usd: null,
      sector: suggestSector(row.contributor_name!, contributorType),
      sector_auto: suggestSector(row.contributor_name!, contributorType),
      receiving_office: 'माननीय अर्थमन्त्रीज्यूको सचिवालय / कोष शाखा',
      source: row.source!,
      as_of: npt(row.date_ad!, '17:00:00'),
      ...published,
    };
  });
  await prisma.contribution.createMany({ data: contributions });
  console.log(
    `  contributions (category B): ${contributions.length}` +
      (movedToForeign
        ? ` · ${movedToForeign} USD contribution(s) listed under foreign assistance instead`
        : '') +
      (relisted ? ` · ${relisted} serial(s) without an amount, re-listed later` : ''),
  );

  /* ---------- category A — NCHL / Fonepay channel snapshots ---------- */
  const channelRows = await readCsv('digital_channel_snapshots.csv');
  await prisma.channelSnapshot.deleteMany({ where: { disasterId } });
  const channels: Prisma.ChannelSnapshotCreateManyInput[] = channelRows.map((row) => {
    const isDaily = row.period === 'daily';
    const snapshotAt = isDaily ? npt(row.snapshot_at!) : new Date(row.snapshot_at!);
    return {
      disasterId,
      network: row.network!.toUpperCase() as Network,
      period: row.period as 'daily' | 'cumulative',
      snapshot_at: snapshotAt,
      period_date: isDaily ? snapshotAt : null,
      channel_code: row.channel_code!,
      channel_label_en: row.channel_label_en!,
      channel_label_ne: row.channel_label_ne!,
      txn_count: Number(row.txn_count),
      amount_npr: row.amount_npr!,
      source: row.source!,
      ...published,
    };
  });
  await prisma.channelSnapshot.createMany({ data: channels });
  console.log(`  channel snapshots (category A): ${channels.length}`);

  /* ---------- category C — Fund status statement ---------- */
  interface FundStatusSeed {
    source_ne: string;
    source_en: string;
    as_of_bs: string;
    as_of_en: string;
    as_of_ad: string;
    /** The column the statement compares against, e.g. the previous day. */
    compare_bs: string;
    compare_en: string;
    /** Why a point in the daily series is derived rather than printed, if any. */
    series_note_ne?: string;
    series_note_en?: string;
    original_file: string | null;
    fx: number;
    dates_bs: string[];
    dates_ad: string[];
    npr: {
      before: number;
      balance: number;
      gross: number;
      usage: number;
      usage_note_ne: string;
      usage_note_en: string;
      balance_series: number[];
      gross_series: number[];
      daily_series: number[];
      banks: [string, number, number][];
    };
    usd: {
      before: number;
      balance: number;
      gross: number;
      equiv_npr: number;
      balance_series: number[];
      gross_series: number[];
      daily_series: number[];
      banks: [string, number, number][];
    };
    total_available_npr: number;
  }
  const { statements } = await readJson<{ statements: FundStatusSeed[] }>('fund_status.json');
  const statementsByDate = [...statements].sort(
    (a, b) => new Date(a.as_of_ad).getTime() - new Date(b.as_of_ad).getTime(),
  );
  const fundStatus = statementsByDate.at(-1)!;
  const fundStatusAsOf = new Date(fundStatus.as_of_ad);

  for (const statement of statementsByDate) {
    const asOf = new Date(statement.as_of_ad);
    // Only a statement whose scanned original the ministry has supplied gets one
    // attached; the rest are uploaded by the Fund Section from admin.
    const originalId = statement.original_file
      ? await attach(statement.original_file, publisherId)
      : null;

    await prisma.fundStatusSnapshot.upsert({
      where: { disasterId_as_of: { disasterId, as_of: asOf } },
      update: {},
      create: {
        disasterId,
        as_of: asOf,
        as_of_bs: statement.as_of_bs,
        as_of_en: statement.as_of_en,
        source_ne: statement.source_ne,
        source_en: statement.source_en,
        fx_rate: String(statement.fx),
        npr_before: String(statement.npr.before),
        npr_balance: String(statement.npr.balance),
        npr_gross: String(statement.npr.gross),
        npr_usage: String(statement.npr.usage),
        npr_usage_note_ne: statement.npr.usage_note_ne,
        npr_usage_note_en: statement.npr.usage_note_en,
        usd_before: String(statement.usd.before),
        usd_balance: String(statement.usd.balance),
        usd_gross: String(statement.usd.gross),
        usd_equiv_npr: String(statement.usd.equiv_npr),
        total_available_npr: String(statement.total_available_npr),
        series: {
          dates_bs: statement.dates_bs,
          dates_ad: statement.dates_ad,
          compare_bs: statement.compare_bs,
          compare_en: statement.compare_en,
          note_ne: statement.series_note_ne ?? null,
          note_en: statement.series_note_en ?? null,
          npr: {
            balance_series: statement.npr.balance_series,
            gross_series: statement.npr.gross_series,
            daily_series: statement.npr.daily_series,
            banks: statement.npr.banks,
          },
          usd: {
            balance_series: statement.usd.balance_series,
            gross_series: statement.usd.gross_series,
            daily_series: statement.usd.daily_series,
            banks: statement.usd.banks,
          },
        },
        originalId,
        ...published,
      },
    });
  }
  console.log(
    `  fund status statements (category C): ${statementsByDate.length} · latest ${fundStatus.as_of_en}`,
  );

  /* ---------- category D — identified foreign contributors ---------- */
  const foreignRows = await readCsv('foreign_assistance.csv');
  await prisma.foreignAssistance.deleteMany({ where: { disasterId } });
  const countryNe: Record<string, string> = {
    USA: 'संयुक्त राज्य अमेरिका',
    China: 'चीन',
    'Sri Lanka': 'श्रीलङ्का',
  };
  const countryIso: Record<string, string> = { USA: 'US', China: 'CN', 'Sri Lanka': 'LK' };
  const nvidiaPhoto = await attach('reference/nvidia-usd-10m-contribution.jpeg', publisherId);
  for (const row of foreignRows) {
    const featured = row.contributor!.startsWith('NVIDIA');
    // The column is named for the rate it was computed at, e.g.
    // `amount_npr_equiv_at_150.88`; the rate is recovered from the figures
    // themselves so the two can never drift apart.
    const nprEquivalent =
      row.amount_npr_equiv_at_150_88 ?? row['amount_npr_equiv_at_150.88'] ?? null;
    const usdAmount = Number(row.amount_usd ?? 0);
    const recordFxRate =
      nprEquivalent && usdAmount ? Number((Number(nprEquivalent) / usdAmount).toFixed(4)) : null;
    await prisma.foreignAssistance.create({
      data: {
        disasterId,
        date_ad: npt(row.date_ad!),
        date_bs: row.date_bs!,
        contributor: row.contributor!,
        // A contributor whose country the source list does not state is left blank.
        country_en: row.country || null,
        country_ne: row.country ? (countryNe[row.country] ?? row.country) : null,
        country_iso2: row.country ? (countryIso[row.country] ?? null) : null,
        contributor_type: row.contributor_type as ContributorType,
        kind: row.assistance_kind as AssistanceKind,
        channel: row.channel!,
        channel_ne:
          row.channel_ne ||
          (row.assistance_kind === 'cash_cheque'
            ? 'माननीय अर्थमन्त्रीज्यूलाई हस्तान्तरण (अमेरिकी डलर चेक)'
            : 'प्रधानमन्त्री दैवी प्रकोप उद्धार कोष (बैंक जम्मा)'),
        amount_usd: row.amount_usd!,
        amount_npr_equiv: nprEquivalent,
        // A record is stated at the rate its own published rupee equivalent was
        // computed with, not today's — restating a past contribution at a later
        // rate would change a figure the ministry has already published. The
        // fund's USD *balance* is a different matter: the statement itself
        // restates that at the current rate.
        fx_rate: recordFxRate ? String(recordFxRate) : String(fundStatus.fx),
        purpose_en: row.purpose!,
        purpose_ne:
          row.contributor === 'NVIDIA Corporation'
            ? 'रसुवा बाढी राहत तथा पुनर्निर्माण'
            : 'रसुवा बाढी राहत',
        featured,
        photoId: featured ? nvidiaPhoto : null,
        source: 'Ministry of Finance — Fund Section',
        as_of: fundStatusAsOf,
        ...published,
      },
    });
  }
  console.log(`  foreign assistance (category D): ${foreignRows.length}`);

  /* ---------- rescue: NDRRMA and Nepal Police daily reports ---------- */
  // Every report the ministry has supplied is loaded, so the date tabs and the
  // archive on the rescue page carry the full history rather than only the latest.
  const { reports: rescueReports } = await readJson<{
    reports: {
      agency: 'NDRRMA' | 'NEPAL_POLICE';
      original_file: string | null;
      data: Record<string, unknown> & { as_of: string; as_of_bs: string; source: string };
    }[];
  }>('rescue_snapshot.json');

  for (const report of rescueReports) {
    const originalId = report.original_file
      ? await attach(report.original_file, publisherId)
      : null;
    const reportAt = new Date(report.data.as_of);
    await prisma.rescueReport.upsert({
      where: {
        disasterId_agency_report_at: { disasterId, agency: report.agency, report_at: reportAt },
      },
      update: { data: report.data as Prisma.InputJsonValue, ...(originalId ? { originalId } : {}) },
      create: {
        disasterId,
        agency: report.agency,
        report_at: reportAt,
        report_at_bs: report.data.as_of_bs,
        source: report.data.source,
        data: report.data as Prisma.InputJsonValue,
        originalId,
        ...published,
      },
    });
  }
  const latestRescue = [...rescueReports].sort(
    (a, b) => new Date(b.data.as_of).getTime() - new Date(a.data.as_of).getTime(),
  )[0];
  console.log(
    `  rescue reports: ${rescueReports.length} · latest ${latestRescue?.agency} ${latestRescue?.data.as_of_bs}`,
  );

  /* ---------- rescue: the declaration of the missing as dead ---------- */
  // A notice, not a daily report: it is kept whole and beside the reports. The schema
  // refuses it unless its two parts sum to the total it prints.
  const { declaration: declarationSeed } = await readJson<{ declaration: unknown }>(
    'death_declaration.json',
  );
  const deathDeclaration = deathDeclarationSchema.parse(declarationSeed);
  console.log(
    `  declared dead: ${deathDeclaration.declared_dead} · ${deathDeclaration.decision_date_bs}`,
  );

  /* ---------- government initiatives ---------- */
  interface DecisionSeed {
    id: string;
    date_bs: string;
    date_ad: string;
    issuer: string;
    issuer_ne: string;
    kind: string;
    title_ne: string;
    title_en: string;
    summary_ne: string;
    summary_en: string;
    original_file?: string;
    explainer_file?: string;
    categories?: {
      code: string;
      name_ne: string;
      name_en: string;
      agency_ne: string;
      agency_en: string;
      count: number;
    }[];
    measures?: {
      no: number;
      category: string;
      title_ne: string;
      title_en: string;
      who_ne: string;
      benefit_ne: string;
      deadline_ne?: string;
      agency_ne: string;
    }[];
  }
  const decisionsSeed = await readJson<{
    decisions: DecisionSeed[];
    contacts: {
      group_ne: string;
      group_en: string;
      title_ne: string;
      title_en: string;
      name_ne: string;
      name_en: string;
      phone: string;
    }[];
  }>('decisions.json');

  const decisionKindMap: Record<string, DecisionKind> = {
    notice: 'mof_notice',
    cabinet_decision: 'cabinet_decision',
    mof_decision: 'mof_decision',
    cash_support: 'cash_support',
  };

  await prisma.decision.deleteMany({ where: { disasterId } });
  for (const decision of decisionsSeed.decisions) {
    const originalId = decision.original_file
      ? await attach(decision.original_file, publisherId)
      : null;
    const explainerId = decision.explainer_file
      ? await attach(decision.explainer_file, publisherId)
      : null;
    const parsedBs = parseBsLabel(decision.date_bs, 2083);
    const dateAd = decision.date_ad ? npt(decision.date_ad) : parsedBs ? bsToAd(parsedBs) : null;

    const created = await prisma.decision.create({
      data: {
        disasterId,
        slug: decision.id,
        kind: decisionKindMap[decision.kind] ?? 'other',
        date_ad: dateAd,
        date_bs: decision.date_bs,
        issuer_ne: decision.issuer_ne,
        issuer_en: decision.issuer,
        title_ne: decision.title_ne,
        title_en: decision.title_en,
        summary_ne: decision.summary_ne,
        summary_en: decision.summary_en,
        categories: (decision.categories ?? null) as Prisma.InputJsonValue,
        originalId,
        explainerId,
        ...published,
      },
    });

    if (decision.measures?.length) {
      const categoryOf = (code: string) =>
        decision.categories?.find((c) => c.code === code) ?? {
          name_ne: code,
          name_en: code,
          agency_ne: '',
          agency_en: '',
        };
      await prisma.measure.createMany({
        data: decision.measures.map((measure) => {
          const category = categoryOf(measure.category);
          return {
            decisionId: created.id,
            no: measure.no,
            category_code: measure.category,
            category_ne: category.name_ne,
            category_en: category.name_en,
            agency_ne: measure.agency_ne,
            agency_en: category.agency_en,
            title_ne: measure.title_ne,
            title_en: measure.title_en,
            who_ne: measure.who_ne,
            benefit_ne: measure.benefit_ne,
            deadline_ne: measure.deadline_ne ?? null,
            cabinet_text_ne: measure.benefit_ne,
            status: 'published' as const,
          };
        }),
      });
    }
  }
  const measureCount = await prisma.measure.count();
  console.log(`  decisions: ${decisionsSeed.decisions.length} · measures: ${measureCount}`);

  /* ---------- government action plans ---------- */
  // Each plan is transcribed from the ministry's published document, with the body
  // and deadline the document names for every action. The list is validated before
  // it is saved, so a malformed plan can never reach the public page.
  const plansSeed = await readJson<{
    plans: {
      slug: string;
      kind?: string;
      issuer_ne: string;
      issuer_en: string;
      date_bs: string;
      date_ad: string;
      title_ne: string;
      title_en: string;
      summary_ne: string;
      summary_en: string;
      original_file: string | null;
      [key: string]: unknown;
    }[];
  }>('action_plans.json');
  await prisma.actionPlan.deleteMany({ where: { disasterId } });
  for (const plan of plansSeed.plans) {
    const parsed = actionPlanSchema.safeParse(plan);
    if (!parsed.success) {
      throw new Error(`action plan ${plan.slug} is malformed: ${parsed.error.message}`);
    }
    const numbers = parsed.data.actions.map((action) => action.no);
    numbers.forEach((no, index) => {
      if (no !== index + 1)
        throw new Error(`action plan ${plan.slug}: actions are not numbered 1..n`);
    });
    for (const action of parsed.data.actions) {
      const due = action.deadline;
      if (due.kind === 'month_end' && !(due.bs_year && due.bs_month))
        throw new Error(`action plan ${plan.slug}: action ${action.no} names no month`);
      if (due.kind === 'from_date' && !(due.bs_year && due.bs_month && due.bs_day))
        throw new Error(`action plan ${plan.slug}: action ${action.no} names no date`);
      // "Within n days" runs from the plan's own date; the date it carries must agree.
      if (
        due.kind === 'within_days' &&
        (!due.days || due.due_ad !== dueAfterDays(plan.date_ad, due.days))
      )
        throw new Error(
          `action plan ${plan.slug}: action ${action.no} is due ${due.due_ad}, not ${plan.date_ad} + ${due.days} days`,
        );
      if (!parsed.data.themes.some((theme) => theme.code === action.theme))
        throw new Error(
          `action plan ${plan.slug}: action ${action.no} has unknown theme ${action.theme}`,
        );
      for (const code of action.agencies)
        if (!parsed.data.agencies.some((agency) => agency.code === code))
          throw new Error(
            `action plan ${plan.slug}: action ${action.no} has unknown agency ${code}`,
          );
      // A figure is the document's own words, and says the same in both languages.
      for (const figure of action.figures ?? []) {
        if (!actionTextNe(action).includes(figure.value_ne))
          throw new Error(
            `action plan ${plan.slug}: action ${action.no} does not state "${figure.value_ne}"`,
          );
        if (figureNumbers(figure.value_ne).join() !== figureNumbers(figure.value_en).join())
          throw new Error(
            `action plan ${plan.slug}: action ${action.no}: "${figure.value_en}" is not "${figure.value_ne}"`,
          );
      }
    }
    const originalId = plan.original_file ? await attach(plan.original_file, publisherId) : null;
    await prisma.actionPlan.create({
      data: {
        disasterId,
        slug: plan.slug,
        kind: plan.kind ?? 'action_plan',
        date_ad: npt(plan.date_ad),
        date_bs: plan.date_bs,
        issuer_ne: plan.issuer_ne,
        issuer_en: plan.issuer_en,
        title_ne: plan.title_ne,
        title_en: plan.title_en,
        summary_ne: plan.summary_ne,
        summary_en: plan.summary_en,
        data: parsed.data as unknown as Prisma.InputJsonValue,
        originalId,
        ...published,
      },
    });
  }
  console.log(
    `  action plans: ${plansSeed.plans.length} · ${plansSeed.plans.map((p) => p.slug).join(', ')}`,
  );

  /* ---------- disbursements: money out of the Fund, and onward ---------- */
  const disbursementsSeed = await readJson<{
    disbursements: {
      id: string;
      stage: 'fund_transfer' | 'onward';
      date_bs: string;
      date_ad: string;
      payer_ne: string;
      payer_en: string;
      recipient_ne: string;
      recipient_en: string;
      recipient_kind: string;
      recipient_count?: number;
      amount_npr: number;
      purpose_ne: string;
      purpose_en: string;
      source_ne: string;
      source_en: string;
      as_of: string;
    }[];
  }>('disbursements.json');
  await prisma.disbursement.deleteMany({ where: { disasterId } });
  await prisma.disbursement.createMany({
    data: disbursementsSeed.disbursements.map((row) => ({
      disasterId,
      slug: row.id,
      stage: row.stage,
      date_ad: npt(row.date_ad),
      date_bs: row.date_bs,
      payer_ne: row.payer_ne,
      payer_en: row.payer_en,
      recipient_ne: row.recipient_ne,
      recipient_en: row.recipient_en,
      recipient_kind: row.recipient_kind,
      recipient_count: row.recipient_count ?? null,
      amount_npr: String(row.amount_npr),
      purpose_ne: row.purpose_ne,
      purpose_en: row.purpose_en,
      source_ne: row.source_ne,
      source_en: row.source_en,
      as_of: new Date(row.as_of),
      ...published,
    })),
  });
  // The transfers out of the Fund must be what the latest statement's fund-usage
  // line says; the onward disbursements cannot exceed what was transferred.
  const transferred = disbursementsSeed.disbursements
    .filter((row) => row.stage === 'fund_transfer')
    .reduce((sum, row) => sum + row.amount_npr, 0);
  const onward = disbursementsSeed.disbursements
    .filter((row) => row.stage === 'onward')
    .reduce((sum, row) => sum + row.amount_npr, 0);
  if (transferred !== fundStatus.npr.usage)
    throw new Error(
      `disbursements: transfers ${transferred} differ from fund usage ${fundStatus.npr.usage}`,
    );
  if (onward > transferred) throw new Error('disbursements: onward exceeds what was transferred');
  console.log(
    `  disbursements: ${disbursementsSeed.disbursements.length} · transferred NPR ${transferred} · onward NPR ${onward}`,
  );

  /* ---------- international and government support, as OPMCM reports it ---------- */
  // Listed in the same register as the verified contributors, flagged in_fund=false so
  // they are shown with their own label and never counted in category D.
  const supportSeed = await readJson<{
    fetched_at: string;
    entries: {
      slug: string;
      donor_en: string;
      donor_ne: string;
      country_en: string | null;
      donor_kind: string;
      aid_kind: string;
      amount_text: string | null;
      amount_usd: number | null;
      amount_npr: number | null;
      status: string;
      stated_to_fund: boolean;
      fund_register_ref?: string;
      detail_en: string;
      detail_ne: string;
      aid_list_note: unknown;
      source_en: string;
      source_ne: string;
      source_url: string | null;
      source_short_en?: string;
      source_short_ne?: string;
      reported_at: string | null;
    }[];
  }>('international_support.json');
  const supportType: Record<string, ContributorType> = {
    government: 'government_embassy',
    multilateral: 'multilateral',
    company: 'corporation',
  };
  const supportKind: Record<string, AssistanceKind> = {
    cash: 'cash',
    pledge: 'pledge',
    in_kind: 'in_kind',
  };
  for (const row of supportSeed.entries) {
    // A short channel, not a sentence: through partners, relief goods and teams, or none.
    const viaPartners = /via|through|channelled/i.test(row.detail_en);
    const channelEn =
      row.aid_kind === 'in_kind'
        ? 'Relief goods and teams'
        : viaPartners
          ? 'Through partners'
          : '—';
    const channelNe =
      row.aid_kind === 'in_kind' ? 'राहत सामग्री तथा टोली' : viaPartners ? 'साझेदारमार्फत' : '—';
    await prisma.foreignAssistance.create({
      data: {
        disasterId,
        date_ad: row.reported_at ? new Date(row.reported_at) : new Date(supportSeed.fetched_at),
        date_bs: '',
        contributor: row.donor_en,
        contributor_ne: row.donor_ne,
        country_en: row.country_en,
        country_ne: row.donor_kind === 'government' ? row.donor_ne : null,
        contributor_type: supportType[row.donor_kind] ?? 'ingo_foundation',
        kind: supportKind[row.aid_kind] ?? 'pledge',
        channel: channelEn,
        channel_ne: channelNe,
        amount_usd: row.amount_usd == null ? null : String(row.amount_usd),
        amount_npr_equiv: row.amount_npr == null ? null : String(row.amount_npr),
        fx_rate: null,
        in_kind_description: row.aid_kind === 'in_kind' ? row.amount_text : null,
        in_fund: false,
        amount_text: row.amount_text,
        report_status: row.status,
        stated_to_fund: row.stated_to_fund,
        fund_register_ref: row.fund_register_ref ?? null,
        detail_en: row.detail_en,
        detail_ne: row.detail_ne || null,
        aid_list_note: (row.aid_list_note ?? null) as Prisma.InputJsonValue,
        source_url: row.source_url,
        source_short_en: row.source_short_en ?? null,
        source_short_ne: row.source_short_ne ?? null,
        purpose_en: 'Rasuwa flood relief',
        purpose_ne: 'रसुवा बाढी राहत',
        source: row.source_en,
        as_of: new Date(supportSeed.fetched_at),
        ...published,
      },
    });
  }
  console.log(
    `  international support (OPMCM, listed, not counted): ${supportSeed.entries.length}`,
  );

  /* ---------- announced domestic support, as OPMCM lists it ---------- */
  // Listed on the contributions page beside the handover register and never counted:
  // a pledge counts only once the Fund's own records carry it. An entry already in
  // the register cites its serial number there and must carry the same amount.
  const announcedSeed = await readJson<{
    fetched_at: string;
    source_url: string;
    source_ne: string;
    source_en: string;
    entries: {
      slug: string;
      contributor_ne: string;
      contributor_en: string;
      contributor_kind: string;
      amount_npr: number | null;
      amount_text_ne: string;
      amount_text_en: string;
      approximate: boolean;
      announced_on: string | null;
      announced_bs: string | null;
      state: 'pledged' | 'in_register' | 'disbursed';
      register_ref?: string;
      note_ne: string | null;
      note_en: string | null;
    }[];
  }>('announced_support.json');
  await prisma.announcedSupport.deleteMany({ where: { disasterId } });
  await prisma.announcedSupport.createMany({
    data: announcedSeed.entries.map((row) => ({
      disasterId,
      slug: row.slug,
      contributor_ne: row.contributor_ne,
      contributor_en: row.contributor_en,
      contributor_kind: row.contributor_kind,
      amount_npr: row.amount_npr == null ? null : String(row.amount_npr),
      amount_text_ne: row.amount_text_ne,
      amount_text_en: row.amount_text_en,
      approximate: row.approximate,
      announced_on: row.announced_on ? npt(row.announced_on) : null,
      announced_bs: row.announced_bs,
      state: row.state,
      register_ref: row.register_ref ?? null,
      note_ne: row.note_ne,
      note_en: row.note_en,
      source_ne: announcedSeed.source_ne,
      source_en: announcedSeed.source_en,
      source_url: announcedSeed.source_url,
      as_of: new Date(announcedSeed.fetched_at),
      ...published,
    })),
  });
  for (const row of announcedSeed.entries) {
    if (row.state !== 'in_register') continue;
    const hit = await prisma.contribution.findFirst({
      where: { disasterId, status: 'published', sn: Number(row.register_ref) },
    });
    if (!hit || Number(hit.amount_npr) !== row.amount_npr)
      throw new Error(
        `announced support: ${row.slug} cites register no. ${row.register_ref}, which does not carry NPR ${row.amount_npr}`,
      );
  }
  console.log(
    `  announced domestic support (OPMCM, listed, not counted): ${announcedSeed.entries.length}`,
  );

  /* ---------- revenue target and collection, as the department publishes it ---------- */
  const revenueSeed = await readJson<{
    snapshots: {
      department: string;
      fiscal_year_bs: string;
      fiscal_year_en: string;
      as_of_bs: string;
      as_of_ad: string;
      as_of_en: string;
      target_npr: number;
      collected_npr: number;
      remaining_npr: number | null;
      remaining_note_ne?: string | null;
      remaining_note_en?: string | null;
      date_note_ne?: string | null;
      date_note_en?: string | null;
      offices?: unknown[];
      detail?: unknown;
      narrative_ne?: string | null;
      narrative_en?: string | null;
      source_ne: string;
      source_en: string;
      original_file: string | null;
    }[];
  }>('revenue.json');
  await prisma.revenueSnapshot.deleteMany({ where: { disasterId } });
  for (const snap of revenueSeed.snapshots) {
    if (snap.collected_npr > snap.target_npr)
      throw new Error(
        `revenue: ${snap.department} ${snap.as_of_bs} collected more than the target`,
      );
    // The printed remaining figure is kept as printed; where it is not target − collected
    // the entry must say so.
    if (
      snap.remaining_npr != null &&
      snap.target_npr - snap.collected_npr !== snap.remaining_npr &&
      !snap.remaining_note_en
    )
      throw new Error(
        `revenue: ${snap.department} ${snap.as_of_bs} remaining ${snap.remaining_npr} is not target − collected and carries no note`,
      );
    const originalId = snap.original_file ? await attach(snap.original_file, publisherId) : null;
    await prisma.revenueSnapshot.create({
      data: {
        disasterId,
        department: snap.department,
        fiscal_year_bs: snap.fiscal_year_bs,
        fiscal_year_en: snap.fiscal_year_en,
        as_of: npt(snap.as_of_ad),
        as_of_bs: snap.as_of_bs,
        as_of_en: snap.as_of_en,
        target_npr: String(snap.target_npr),
        collected_npr: String(snap.collected_npr),
        remaining_npr: snap.remaining_npr == null ? null : String(snap.remaining_npr),
        remaining_note_ne: snap.remaining_note_ne ?? null,
        remaining_note_en: snap.remaining_note_en ?? null,
        date_note_ne: snap.date_note_ne ?? null,
        date_note_en: snap.date_note_en ?? null,
        offices: (snap.offices ?? []) as Prisma.InputJsonValue,
        detail: (snap.detail ?? null) as Prisma.InputJsonValue,
        narrative_ne: snap.narrative_ne ?? null,
        narrative_en: snap.narrative_en ?? null,
        source_ne: snap.source_ne,
        source_en: snap.source_en,
        originalId,
        ...published,
      },
    });
  }
  console.log(
    `  revenue snapshots: ${revenueSeed.snapshots.length} · ${revenueSeed.snapshots.map((s) => `${s.department} ${s.as_of_bs}`).join(', ')}`,
  );

  /* ---------- single-window contacts ---------- */
  await prisma.contact.deleteMany({ where: { disasterId } });
  await prisma.contact.createMany({
    data: decisionsSeed.contacts.map((contact, index) => ({
      disasterId,
      group_ne: contact.group_ne,
      group_en: contact.group_en,
      title_ne: contact.title_ne,
      title_en: contact.title_en,
      name_ne: contact.name_ne,
      name_en: contact.name_en,
      phone: contact.phone,
      order: index,
      visible: true,
    })),
  });
  console.log(`  contacts: ${decisionsSeed.contacts.length}`);

  /* ---------- settings ---------- */
  const settings: [string, Prisma.InputJsonValue][] = [
    [
      SETTING_KEYS.fxUsdNpr,
      { rate: fundStatus.fx, source_ne: fundStatus.source_ne, source_en: fundStatus.source_en },
    ],
    // The newest published source, so the ticker never claims to be fresher
    // than the most recent thing the ministry has actually released.
    // The declaration carries the date of the decision and no time, so where it is the
    // newest source the stamp shows that date alone.
    [
      SETTING_KEYS.lastPublicUpdate,
      (() => {
        const newest = [
          ...channels.map((c) => ({ at: c.snapshot_at as Date, date_only: false })),
          ...statementsByDate.map((st) => ({ at: new Date(st.as_of_ad), date_only: false })),
          ...rescueReports.map((r) => ({ at: new Date(r.data.as_of), date_only: false })),
          { at: npt(deathDeclaration.decision_date_ad), date_only: true },
        ].sort(
          (a, b) => b.at.getTime() - a.at.getTime() || Number(a.date_only) - Number(b.date_only),
        )[0]!;
        return { at: newest.at.toISOString(), date_only: newest.date_only };
      })(),
    ],
    [SETTING_KEYS.eventDate, { bs: '२०८३ भदौ १०', ad: '2026-08-26' }],
    [SETTING_KEYS.registerSerialsInForeign, { serials: serialsInForeign }],
    [SETTING_KEYS.deathDeclaration, deathDeclaration as Prisma.InputJsonValue],
  ];
  for (const [key, value] of settings) {
    await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }

  console.log('Seed complete.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
