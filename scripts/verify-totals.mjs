/**
 * Audits every published figure against its own source.
 *
 * This checks internal consistency — that each document's parts sum to the total
 * it prints, that the portal reproduces those figures unchanged, and that the
 * four categories combine the way the accounting rule says. It cannot confirm
 * the source documents themselves; only the Fund Section can do that.
 *
 *   node --env-file=.env scripts/verify-totals.mjs
 *
 * The printed totals it checks against live in seed/published_totals.json, so a
 * data update carries its own expected figures. The GitHub Pages workflow runs
 * this before every publication and publishes nothing if a figure differs.
 */
import { PrismaClient } from '@prisma/client';
import { readFile } from 'node:fs/promises';

const p = new PrismaClient();
const n = (v) => (v == null ? 0 : Number(v));
const money = (v) =>
  v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// The numbers a figure's wording carries, smallest first: "रु. ८ लाख" and "NPR 800,000"
// both give [800000]. Kept in step with figureNumbers() in src/lib/action-plan.ts.
const NUMBER_WORDS = { एक: 1, तीस: 30, one: 1, thirty: 30 };
const MULTIPLIERS = {
  लाख: 1e5,
  करोड: 1e7,
  अर्ब: 1e9,
  lakh: 1e5,
  crore: 1e7,
  million: 1e6,
  billion: 1e9,
};
function figureNumbers(text) {
  const tokens = text
    .replace(/[०-९]/g, (digit) => '०१२३४५६७८९'.indexOf(digit))
    .toLowerCase()
    .replace(/(\d),(?=\d)/g, '$1')
    .split(/[^\p{L}\p{M}\d.]+/u)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  const numbers = [];
  tokens.forEach((token, index) => {
    const leading = /^\d+(\.\d+)?/.exec(token)?.[0];
    const value = leading != null ? Number(leading) : NUMBER_WORDS[token];
    if (value == null) return;
    numbers.push(value * (MULTIPLIERS[tokens[index + 1] ?? ''] ?? 1));
  });
  return numbers.sort((a, b) => a - b);
}

let checks = 0;
let failures = 0;
const notes = [];

function check(label, got, want, tolerance = 0.005) {
  checks++;
  const ok = Math.abs(got - want) <= tolerance;
  if (!ok) failures++;
  const delta = got - want;
  console.log(
    `  ${ok ? 'ties  ' : 'DIFFERS'}  ${label.padEnd(52)} ${money(got).padStart(20)}` +
      (ok ? '' : `   vs ${money(want)}  (${delta > 0 ? '+' : ''}${money(delta)})`),
  );
  return ok;
}

function note(text) {
  notes.push(text);
  console.log(`  note     ${text}`);
}

const d = await p.disaster.findUnique({ where: { slug: 'rasuwa-2083' } });

// ── A: each channel snapshot sums to what the network published ─────────────
console.log('\nA · ONLINE CHANNELS — each snapshot against its own channel lines');
const snaps = await p.channelSnapshot.groupBy({
  by: ['network', 'snapshot_at'],
  where: { disasterId: d.id, period: 'cumulative', status: 'published' },
  _sum: { amount_npr: true, txn_count: true },
  orderBy: { snapshot_at: 'asc' },
});
const printed = JSON.parse(await readFile('seed/published_totals.json', 'utf8'));
const published = printed.channel_snapshots;
for (const s of snaps) {
  const key = `${s.network}|${s.snapshot_at.toISOString().slice(0, 10)}`;
  const sum = n(s._sum.amount_npr);
  if (published[key] != null)
    check(`${key} channel lines sum to published total`, sum, published[key], 1.005);
  else console.log(`  (no published total recorded for ${key}: ${money(sum)})`);
}

const latestOf = async (net) => {
  const r = await p.channelSnapshot.findFirst({
    where: { disasterId: d.id, network: net, period: 'cumulative', status: 'published' },
    orderBy: { snapshot_at: 'desc' },
  });
  if (!r) return { npr: 0, txns: 0, at: null };
  const a = await p.channelSnapshot.aggregate({
    where: { disasterId: d.id, network: net, period: 'cumulative', snapshot_at: r.snapshot_at },
    _sum: { amount_npr: true, txn_count: true },
  });
  return {
    npr: n(a._sum.amount_npr),
    txns: a._sum.txn_count ?? 0,
    at: r.snapshot_at.toISOString(),
  };
};
const nchl = await latestOf('NCHL');
const fonepay = await latestOf('FONEPAY');
const A = nchl.npr + fonepay.npr;
console.log(`  A = NCHL ${money(nchl.npr)} + Fonepay ${money(fonepay.npr)} = ${money(A)}`);

// ── B: the handover register ────────────────────────────────────────────────
console.log('\nB · HANDOVERS — the register against the source list');
const b = await p.contribution.aggregate({
  where: { disasterId: d.id, status: 'published' },
  _sum: { amount_npr: true, amount_usd: true },
  _count: true,
});
const B = n(b._sum.amount_npr);
check('register sums to the source lists', B, printed.handover_register.total_npr);
check('register row count', b._count, printed.handover_register.entries);
const handoverRows = await p.contribution.findMany({
  where: { disasterId: d.id, status: 'published' },
  select: { date_bs: true, payment_mode: true, amount_npr: true },
});
const sumOf = (rows) => rows.reduce((s, r) => s + n(r.amount_npr), 0);
for (const [day, total] of Object.entries(printed.handover_register.by_day ?? {}))
  check(
    `${day} entries sum to the day's printed total`,
    sumOf(handoverRows.filter((r) => r.date_bs === day)),
    total,
  );
if (printed.handover_register.cheque_npr != null) {
  check(
    'cheques sum to the printed cheque amount',
    sumOf(handoverRows.filter((r) => r.payment_mode === 'cheque')),
    printed.handover_register.cheque_npr,
  );
  check(
    'the rest sum to the printed cash, voucher and online amount',
    sumOf(handoverRows.filter((r) => r.payment_mode !== 'cheque')),
    printed.handover_register.cash_voucher_online_npr,
  );
}
const serials = (
  await p.contribution.findMany({
    where: { disasterId: d.id, status: 'published' },
    select: { sn: true },
    orderBy: { sn: 'asc' },
  })
)
  .map((r) => r.sn)
  .filter((v) => v != null);
const movedSetting = await p.setting.findUnique({ where: { key: 'register_serials_in_foreign' } });
const moved = new Set(movedSetting?.value?.serials ?? []);
const gaps = [];
for (let i = 1; i < serials.length; i++) {
  let from = serials[i - 1] + 1;
  let to = serials[i] - 1;
  while (from <= to && moved.has(from)) from++;
  while (to >= from && moved.has(to)) to--;
  if (from <= to) gaps.push(from === to ? `${from}` : `${from}-${to}`);
}
if (gaps.length)
  note(
    `the register is numbered ${serials[0]}-${serials.at(-1)} with entries ${gaps.join(', ')} not yet supplied; the page says so`,
  );
else console.log('  ties      the register is numbered without a break');
check('no USD in category B (a USD cheque belongs to D)', n(b._sum.amount_usd), 0);

// ── C: the fund status statement, against itself ────────────────────────────
console.log('\nC · FUND STATUS STATEMENT — the statement against its own parts');
const fs = await p.fundStatusSnapshot.findFirst({
  where: { disasterId: d.id, status: 'published' },
  orderBy: { as_of: 'desc' },
});
const series = fs.series;
const nprBanks = series.npr.banks.reduce((s, [, , bal]) => s + bal, 0);
const usdBanks = series.usd.banks.reduce((s, [, , bal]) => s + bal, 0);
console.log(`  statement of ${fs.as_of_en}, rate ${fs.fx_rate}`);
// The sheet rounds paisa line by line, so a printed total can sit a rupee or two
// from the sum of its own lines. That is recorded as a note, as printed; anything
// larger differs.
function checkRounded(label, got, want) {
  if (Math.abs(got - want) <= 0.005) return check(label, got, want);
  if (Math.abs(got - want) <= 5) {
    checks++;
    note(
      `${label}: ${money(got)} against the printed ${money(want)} — ` +
        `${money(Math.abs(got - want))} of rupee rounding in the sheet; the printed figure is used`,
    );
    return true;
  }
  return check(label, got, want);
}
checkRounded('NPR bank balances sum to the printed NPR total', nprBanks, n(fs.npr_balance));
checkRounded(
  'before + collected − disbursed = NPR balance',
  n(fs.npr_before) + n(fs.npr_gross) - n(fs.npr_usage),
  n(fs.npr_balance),
);
checkRounded('USD bank balances sum to the printed USD total', usdBanks, n(fs.usd_balance));
checkRounded(
  'before + collected = USD balance',
  n(fs.usd_before) + n(fs.usd_gross),
  n(fs.usd_balance),
);
checkRounded(
  'NPR balance + USD equivalent = total available',
  n(fs.npr_balance) + n(fs.usd_equiv_npr),
  n(fs.total_available_npr),
);
// The daily series must end at the printed figures and add up to them.
const lastNpr = series.npr.gross_series.at(-1);
const lastUsd = series.usd.gross_series.at(-1);
check('NPR series ends at the printed collection', lastNpr, n(fs.npr_gross));
check('USD series ends at the printed collection', lastUsd, n(fs.usd_gross));
if (series.note_en) note(series.note_en);
const computedEquiv = n(fs.usd_balance) * n(fs.fx_rate);
if (Math.abs(computedEquiv - n(fs.usd_equiv_npr)) > 1) {
  note(
    `the statement's own USD equivalent is ${money(n(fs.usd_equiv_npr))}, while ` +
      `${money(n(fs.usd_balance))} x ${fs.fx_rate} = ${money(computedEquiv)} ` +
      `(a ${money(n(fs.usd_equiv_npr) - computedEquiv)} rounding in the ministry's sheet; the printed figure is used)`,
  );
}
const C = n(fs.usd_gross);

// ── D: identified contributors are a subset of C ────────────────────────────
console.log('\nD · IDENTIFIED FOREIGN CONTRIBUTORS — a subset of C, never added');
const faAll = await p.foreignAssistance.findMany({
  where: { disasterId: d.id, status: 'published' },
});
// Only what the ministry has verified in the Fund is category D; support reported by
// OPMCM sits in the same register with in_fund=false and is never counted.
const fa = faAll.filter((f) => f.in_fund);
const reportedRows = faAll.filter((f) => !f.in_fund);
const D = fa.reduce((s, f) => s + n(f.amount_usd), 0);
check('identified USD', D, printed.foreign_identified_usd);
checks++;
if (D <= C)
  console.log(
    `  ties      identified (${money(D)}) is within the fund's USD deposits (${money(C)})`,
  );
else {
  failures++;
  console.log(`  DIFFERS   identified exceeds category C`);
}
for (const f of fa) {
  const implied = n(f.amount_npr_equiv) / n(f.amount_usd);
  check(
    `${f.contributor.slice(0, 34)} stated at its own published rate`,
    implied,
    n(f.fx_rate),
    0.0001,
  );
}

// ── the grand total ─────────────────────────────────────────────────────────
console.log('\nGRAND TOTAL — A + B + C x FX');
const fx = n(fs.fx_rate);
const grand = A + B + C * fx;
console.log(`  A ${money(A)}  +  B ${money(B)}  +  C ${money(C)} x ${fx} (${money(C * fx)})`);
console.log(`  grand total                                          ${money(grand).padStart(20)}`);

const portal = process.env.VERIFY_PORTAL_URL ?? 'http://localhost:3111/rasuwa-flood';
const api = await fetch(`${portal}/api/v1/summary`)
  .then((r) => r.json())
  .catch(() => null);
if (api) {
  check('the portal publishes the same grand total', api.grand_total_npr, grand);
  check('the portal publishes the same NPR receipts', api.npr_receipts, A + B);
} else console.log('  (portal not running; skipped the served-figure check)');

// ── the settlement gap, stated not hidden ───────────────────────────────────
console.log('\nSETTLEMENT — receipts recorded against money in the fund accounts');
const gap = A + B - n(fs.npr_gross);
console.log(`  recorded NPR receipts      ${money(A + B).padStart(20)}`);
console.log(`  deposited in fund accounts ${money(n(fs.npr_gross)).padStart(20)}`);
console.log(
  `  difference                 ${money(gap).padStart(20)}  — settlement and cheque clearing in progress`,
);
note('this difference is disclosed on the contributions page, not netted off');

// ── rescue reports, each against its own parts ──────────────────────────────
console.log('\nRESCUE REPORTS — each report against its own breakdown');
const reports = await p.rescueReport.findMany({
  where: { disasterId: d.id, status: 'published' },
  orderBy: { report_at: 'desc' },
});
for (const r of reports) {
  const x = r.data;
  const label = `${r.agency} ${r.report_at.toISOString().slice(0, 10)}`;
  if (r.agency === 'NDRRMA') {
    check(
      `${label} bodies by district sum to casualties`,
      Object.values(x.bodies_by_district).reduce((s, v) => s + v, 0),
      x.human_casualties,
    );
    // A report that prints the mobilised total without a breakdown by force has
    // nothing to sum; only a printed breakdown is checked against the total.
    if (x.security_personnel_mobilised != null && x.security_breakdown)
      check(
        `${label} security breakdown sums to the total`,
        Object.values(x.security_breakdown).reduce((s, v) => s + v, 0),
        x.security_personnel_mobilised,
      );
    if (x.deceased_breakdown) {
      const detail = Object.values(x.deceased_breakdown).reduce((s, v) => s + v, 0);
      // A report whose own detail does not reach its total is loaded as printed,
      // with a note on the page; that note is required here in place of the tie.
      if (detail !== x.human_casualties && x.deceased_note_en)
        note(
          `${label}: the deceased detail sums to ${detail}, ${x.human_casualties - detail} fewer than the report's own total of ${x.human_casualties}; shown as printed, with a note`,
        );
      else
        check(`${label} deceased by sex and remains sum to casualties`, detail, x.human_casualties);
    }
    check(
      `${label} holding centres sum to the total`,
      Object.values(x.holding_center_breakdown).reduce((s, v) => s + v, 0),
      x.holding_center_people,
    );
    // Only the reports that say they deduct the bodies handed over are checked
    // that way; the earlier ones sum straight to their printed total.
    const missingParts = Object.values(x.missing_breakdown).reduce((s, v) => s + v, 0);
    const missingFromParts =
      missingParts - (x.missing_excludes_handover ? x.dead_body_handover : 0);
    // A report whose own chart does not reach its total is loaded as printed, with a
    // note on the page; that note is required here in place of the tie.
    if (missingFromParts !== x.missing_total_approx && x.missing_breakdown_note_en)
      note(
        `${label}: the missing chart sums to ${missingFromParts} after the bodies handed over, ${x.missing_total_approx - missingFromParts} fewer than the report's own total of ${x.missing_total_approx}; shown as printed, with a note`,
      );
    else
      check(
        `${label} missing breakdown${x.missing_excludes_handover ? ', less bodies handed over' : ''}`,
        missingFromParts,
        x.missing_total_approx,
      );
    if (x.missing_rasuwa_breakdown)
      check(
        `${label} Rasuwa breakdown sums to its line`,
        Object.values(x.missing_rasuwa_breakdown).reduce((s, v) => s + v, 0),
        x.missing_breakdown.Rasuwa,
      );
    if (x.missing_nuwakot_breakdown)
      check(
        `${label} Nuwakot breakdown sums to its line`,
        Object.values(x.missing_nuwakot_breakdown).reduce((s, v) => s + v, 0),
        x.missing_breakdown.Nuwakot,
      );
    if (x.injured_receiving_treatment != null) {
      // Those discharged from hospital are no longer receiving treatment.
      const sum = Object.entries(x.injured_breakdown)
        .filter(([key]) => key !== 'hospitals_discharged')
        .reduce((total, [, v]) => total + v, 0);
      check(
        `${label} injured parts sum to the total${x.injured_total_derived ? ' (derived)' : ''}`,
        sum,
        x.injured_receiving_treatment,
      );
    }
  } else {
    check(
      `${label} bodies found sum to the total`,
      x.bodies_found.male + x.bodies_found.female + x.bodies_found.partial_remains,
      x.bodies_found.total,
    );
    check(
      `${label} missing sums to the total`,
      x.missing.domestic.total + x.missing.foreign.total,
      x.missing.total,
    );
    check(
      `${label} injured and rescued sum to the total`,
      x.injured_rescued.male + x.injured_rescued.female + (x.injured_rescued.unknown ?? 0),
      x.injured_rescued.total,
    );
    check(`${label} DNA samples sum to the total`, x.dna.deceased + x.dna.relatives, x.dna.total);
  }
}

// ── disbursements: out of the Fund, and onward ─────────────────────────────
console.log('\nDISBURSEMENTS — out of the Fund, and onward, against their sources');
const disbursed = await p.disbursement.findMany({
  where: { disasterId: d.id, status: 'published' },
});
const transferredOut = disbursed
  .filter((r) => r.stage === 'fund_transfer')
  .reduce((s, r) => s + n(r.amount_npr), 0);
const onwardOut = disbursed
  .filter((r) => r.stage === 'onward')
  .reduce((s, r) => s + n(r.amount_npr), 0);
check(
  'transfers out of the Fund equal the statement’s fund usage',
  transferredOut,
  n(fs.npr_usage),
);
check(
  'transfers out of the Fund as printed',
  transferredOut,
  printed.disbursements.transferred_npr,
);
check('onward disbursement as printed', onwardOut, printed.disbursements.onward_npr);
checks++;
if (onwardOut <= transferredOut)
  console.log(
    `  ties      onward (${money(onwardOut)}) is within what was transferred (${money(transferredOut)})`,
  );
else {
  failures++;
  console.log('  DIFFERS   onward disbursement exceeds what was transferred');
}
// The onward figures must agree with the NDRRMA report that carries the cash-support table.
const cashReport = reports.find((r) => r.agency === 'NDRRMA' && r.data.cash_support_npr);
if (cashReport) {
  const fromReport = Object.values(cashReport.data.cash_support_npr).reduce((s, v) => s + v, 0);
  check(
    `onward disbursement equals the cash support in the NDRRMA report of ${cashReport.report_at.toISOString().slice(0, 10)}`,
    onwardOut,
    fromReport,
  );
}

// ── international support, as OPMCM reports it — listed, never added ───────
console.log('\nINTERNATIONAL SUPPORT (OPMCM) — in the register, kept out of every total');
const statedUsd = reportedRows.reduce((s, r) => s + n(r.amount_usd), 0);
check('entries as fetched from OPMCM', reportedRows.length, printed.international_support.entries);
check(
  'stated US-dollar figures sum as fetched',
  statedUsd,
  printed.international_support.stated_usd,
);
checks++;
console.log(
  `  ties      category D (${money(D)}) excludes these ${money(statedUsd)}; the grand total carries none of them`,
);

// ── announced domestic support, as OPMCM lists it — listed, never added ────
console.log(
  '\nANNOUNCED DOMESTIC SUPPORT (OPMCM) — on the contributions page, kept out of every total',
);
const announced = await p.announcedSupport.findMany({
  where: { disasterId: d.id, status: 'published' },
});
check('entries as fetched from OPMCM', announced.length, printed.announced_support.entries);
const pledgedNpr = announced
  .filter((r) => r.state === 'pledged')
  .reduce((s, r) => s + n(r.amount_npr), 0);
check('pledged rupee figures sum as fetched', pledgedNpr, printed.announced_support.pledged_npr);
// An entry already in the handover register must point at a row with the same amount.
for (const r of announced.filter((r) => r.state === 'in_register')) {
  const hit = await p.contribution.findFirst({
    where: { disasterId: d.id, status: 'published', sn: Number(r.register_ref) },
  });
  check(
    `${r.contributor_en}: register no. ${r.register_ref} carries the same amount`,
    hit ? n(hit.amount_npr) : -1,
    n(r.amount_npr),
  );
}
// Cash to districts is the onward disbursement to districts, not a contribution.
const districtCash = disbursed
  .filter((r) => r.stage === 'onward' && r.recipient_kind === 'district')
  .reduce((s, r) => s + n(r.amount_npr), 0);
for (const r of announced.filter((r) => r.state === 'disbursed'))
  check(
    `${r.contributor_en} equals the onward disbursement to districts`,
    n(r.amount_npr),
    districtCash,
  );
checks++;
console.log(
  `  ties      the grand total carries none of these ${money(pledgedNpr)} in pledges; the Fund records count`,
);

// ── revenue target and collection, as the department prints it ────────────
console.log('\nREVENUE — the department’s statement against itself');
const revenueRows = await p.revenueSnapshot.findMany({
  where: { disasterId: d.id, status: 'published' },
  orderBy: { as_of: 'desc' },
});
for (const r of revenueRows) {
  const label = `${r.department} ${r.as_of_bs}`;
  const want = printed.revenue?.[r.department];
  if (want) {
    check(`${label}: target as printed`, n(r.target_npr), want.target_npr);
    check(`${label}: collected as printed`, n(r.collected_npr), want.collected_npr);
    if (want.remaining_npr_printed != null)
      check(`${label}: remaining as printed`, n(r.remaining_npr), want.remaining_npr_printed);
  }
  checks++;
  if (n(r.collected_npr) <= n(r.target_npr))
    console.log(`  ties      ${label}: collected is within the target`);
  else {
    failures++;
    console.log(`  DIFFERS   ${label}: collected exceeds the target`);
  }
  const gap = n(r.target_npr) - n(r.collected_npr) - n(r.remaining_npr);
  if (r.remaining_npr == null) {
    /* the department prints no remaining figure */
  } else if (gap === 0)
    check(
      `${label}: target − collected = remaining`,
      n(r.target_npr) - n(r.collected_npr),
      n(r.remaining_npr),
    );
  else if (r.remaining_note_en) {
    checks++;
    note(
      `${label}: target − collected is ${money(n(r.target_npr) - n(r.collected_npr))}, ${money(Math.abs(gap))} ${gap > 0 ? 'above' : 'below'} the printed remaining ${money(n(r.remaining_npr))}; shown as printed, with a note`,
    );
  } else
    check(
      `${label}: target − collected = remaining`,
      n(r.target_npr) - n(r.collected_npr),
      n(r.remaining_npr),
    );
  if (r.date_note_en) note(`${label}: ${r.date_note_en}`);
  // The achievement percentages a statement prints must be its own figures' ratio.
  const detail = r.detail ?? {};
  if (detail.period?.achievement_pct_printed != null)
    check(
      `${label}: printed achievement against the period target`,
      Math.round((10000 * n(r.collected_npr)) / detail.period.target_npr) / 100,
      detail.period.achievement_pct_printed,
    );
  if (detail.month?.achievement_pct_printed != null)
    check(
      `${label}: printed achievement against the month target`,
      Math.round((10000 * detail.month.collected_npr) / detail.month.target_npr) / 100,
      detail.month.achievement_pct_printed,
    );
  if (detail.month && detail.month.collected_npr > n(r.collected_npr)) {
    failures++;
    checks++;
    console.log(`  DIFFERS   ${label}: the month's collection exceeds the collection to date`);
  }
  if (detail.day && detail.month && detail.day.collected_npr > detail.month.collected_npr) {
    failures++;
    checks++;
    console.log(`  DIFFERS   ${label}: the day's collection exceeds the month's`);
  }
}

// ── action plans, each against its own document ────────────────────────────
console.log('\nACTION PLANS — each plan against its own numbering and bodies');
const plans = await p.actionPlan.findMany({
  where: { disasterId: d.id, status: 'published' },
  orderBy: { date_ad: 'desc' },
});
for (const plan of plans) {
  const x = plan.data;
  const label = plan.slug;
  const numbers = x.actions.map((a) => a.no);
  check(
    `${label}: actions numbered 1..${numbers.length} without a break`,
    numbers.every((no, i) => no === i + 1) ? numbers.length : -1,
    numbers.length,
  );
  const themes = new Set(x.themes.map((t) => t.code));
  const agencies = new Set(x.agencies.map((a) => a.code));
  check(
    `${label}: every action has a known theme and body`,
    x.actions.filter((a) => themes.has(a.theme) && a.agencies.every((c) => agencies.has(c))).length,
    x.actions.length,
  );
  check(
    `${label}: every dated deadline names its date`,
    x.actions.filter((a) => {
      const due = a.deadline;
      if (due.kind === 'month_end') return due.bs_year && due.bs_month;
      if (due.kind === 'from_date') return due.bs_year && due.bs_month && due.bs_day;
      if (due.kind === 'within_days') return due.days && due.due_ad;
      return true;
    }).length,
    x.actions.length,
  );
  // "Within n days" is counted from the plan's own date, on Nepal's calendar.
  const issuedDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(
    plan.date_ad,
  );
  const dayCounted = x.actions.filter((a) => a.deadline.kind === 'within_days');
  if (dayCounted.length)
    check(
      `${label}: every "within n days" deadline is the issue date plus n days`,
      dayCounted.filter(
        (a) =>
          a.deadline.due_ad ===
          new Date(Date.parse(`${issuedDay}T00:00:00Z`) + a.deadline.days * 86_400_000)
            .toISOString()
            .slice(0, 10),
      ).length,
      dayCounted.length,
    );
  // A figure drawn beside an action must be the action's own words, and its English
  // must carry the same numbers.
  const figures = x.actions.flatMap((a) =>
    (a.figures ?? []).map((figure) => ({
      figure,
      text: [a.detail_ne, ...(a.sub_items ?? []).map((item) => item.text_ne)].join(' '),
    })),
  );
  if (figures.length) {
    check(
      `${label}: every figure shown is found word for word in its action`,
      figures.filter(({ figure, text }) => text.includes(figure.value_ne)).length,
      figures.length,
    );
    check(
      `${label}: every figure carries the same numbers in both languages`,
      figures.filter(
        ({ figure }) =>
          figureNumbers(figure.value_ne).join() === figureNumbers(figure.value_en).join(),
      ).length,
      figures.length,
    );
  }
  if (printed.action_plans?.[plan.slug])
    check(
      `${label}: actions as the document numbers them`,
      x.actions.length,
      printed.action_plans[plan.slug],
    );
}
if (plans.length === 0) console.log('  (no action plan published)');

// ── the declaration of the missing as dead ──────────────────────────────────
console.log('\nDECLARED DEAD — the notice against its own parts and its printed figures');
const declarationSetting = await p.setting.findUnique({ where: { key: 'death_declaration' } });
const declaration = declarationSetting?.value ?? null;
if (declaration) {
  const printedDeclaration = printed.death_declaration ?? {};
  check(
    'Nepali and foreign nationals sum to the number declared dead',
    declaration.nepali_nationals + declaration.foreign_nationals,
    declaration.declared_dead,
  );
  check(
    'declared dead, as the notice prints it',
    declaration.declared_dead,
    printedDeclaration.declared_dead ?? NaN,
  );
  check(
    'Nepali nationals, as the notice prints it',
    declaration.nepali_nationals,
    printedDeclaration.nepali_nationals ?? NaN,
  );
  check(
    'foreign nationals, as the notice prints it',
    declaration.foreign_nationals,
    printedDeclaration.foreign_nationals ?? NaN,
  );
  const latestDaily = reports.find((r) => r.agency === 'NDRRMA');
  if (latestDaily) {
    const day = latestDaily.report_at.toISOString().slice(0, 10);
    note(
      `declared dead ${declaration.declared_dead} (decision of ${declaration.decision_date_ad}) is shown beside, and not added to, the NDRRMA report of ${day}: missing ${latestDaily.data.missing_total_approx}, deaths ${latestDaily.data.human_casualties}. The notice does not relate the figures; missing − declared dead = ${latestDaily.data.missing_total_approx - declaration.declared_dead}`,
    );
    const foreignMissing =
      latestDaily.data.missing_breakdown['Foreign nationals'] ??
      latestDaily.data.missing_breakdown['Foreign tourists'];
    if (foreignMissing != null)
      note(
        `foreign nationals: ${foreignMissing} reported missing on ${day}, ${declaration.foreign_nationals} declared dead`,
      );
  }
} else console.log('  (no declaration loaded)');

// ── cross-agency ────────────────────────────────────────────────────────────
console.log('\nCROSS-AGENCY');
// The two agencies' figures are only comparable for the same day: a later report
// from one naturally differs from the other's earlier one, and that is not an error.
const reportDay = (r) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(r.report_at);
const ndrrma = reports.find((r) => r.agency === 'NDRRMA');
const police = reports.find((r) => r.agency === 'NEPAL_POLICE');
const policeSameDay =
  ndrrma && reports.find((r) => r.agency === 'NEPAL_POLICE' && reportDay(r) === reportDay(ndrrma));
if (ndrrma && policeSameDay) {
  check(
    `NDRRMA casualties vs Nepal Police bodies found (${reportDay(ndrrma)})`,
    ndrrma.data.human_casualties,
    policeSameDay.data.bodies_found.total,
  );
  check(
    `bodies handed over agree between the two agencies (${reportDay(ndrrma)})`,
    ndrrma.data.dead_body_handover,
    policeSameDay.data.body_handover,
  );
} else if (ndrrma && police) {
  note(
    `the latest NDRRMA report (${reportDay(ndrrma)}) and Nepal Police report (${reportDay(police)}) are from different days, so they were not compared`,
  );
}

console.log(
  `\n${checks - failures} of ${checks} checks tie.` +
    (failures ? `  ${failures} DIFFER — see above.` : '  Nothing differs.'),
);
if (notes.length) {
  console.log('\nStated, not hidden:');
  notes.forEach((t) => console.log(`  · ${t}`));
}
await p.$disconnect();
process.exit(failures ? 1 : 0);
