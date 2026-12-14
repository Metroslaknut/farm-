import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type {
  DashboardSection,
  FarmAnimalSummaryDTO,
  FarmDashboardDTO,
  FarmDashboardSection,
  OrderStatus,
  SeriesPoint,
} from '@farmplus/shared-types';
import { thaiToday } from '@farmplus/validation';
import { api } from '../../api';
import { formatBaht, formatMetric } from '../../components/analytics/format';
import { Icon, type IconName } from '../../components/layout/Icon';
import { TipCards } from '../../components/assistant/TipCards';
import { Alert, Badge, EmptyState, StatCard } from '../../components/ui';
import { useLocale } from '../../i18n';
import { formatDate } from '../../lib/format';
import { shared } from '../../lib/shared';
import { useAsync } from '../../lib/useAsync';
import { useMarketT } from '../market/common';
import { ORDER_TONE, orderStatusLabel } from '../market/orderCommon';
import { typeName, useFarmsT, type FarmsKey } from './labels';
import { LineChart, Sparkline, type ChartSeries } from './shell/charts';
import { useFarm } from './useFarmAccess';

const RANGES = [7, 30, 90, 365] as const;
type ChartPeriod = 'week' | 'month' | 'year';
const PERIODS: ChartPeriod[] = ['week', 'month', 'year'];
const DAY = 86_400_000;

/** Today in Thailand time (the API's calendar), as `YYYY-MM-DD`, shifted by `offset` days (shared `thaiToday`). */
const bangkokDay = (offset = 0) => thaiToday(Date.now() + offset * DAY);

/** The last `days` days ending today, and the same number of days just before them. */
function ranges(days: number) {
  return {
    current: { from: bangkokDay(-(days - 1)), to: bangkokDay() },
    previous: { from: bangkokDay(-(2 * days - 1)), to: bangkokDay(-days) },
  };
}
const chartRange = (p: ChartPeriod) =>
  p === 'week'
    ? { from: bangkokDay(-6), to: bangkokDay(), granularity: 'day' }
    : p === 'month'
      ? { from: bangkokDay(-29), to: bangkokDay(), granularity: 'day' }
      : { from: bangkokDay(-364), to: bangkokDay(), granularity: 'month' };

function useDashboard(
  farmId: string | undefined,
  query: Record<string, string>,
  sections: FarmDashboardSection[],
) {
  const q = { ...query, sections: sections.join(',') };
  // Cards asking for the same figures at once (both charts on their default period) share one request.
  return useAsync(
    () =>
      shared(`/farms/${farmId}/dashboard?${new URLSearchParams(q)}`, () =>
        api.request<FarmDashboardDTO>('GET', `/farms/${farmId}/dashboard`, { query: q }),
      ),
    [farmId],
    { keepDataOn: [JSON.stringify(q)] },
  );
}

const live = (s: DashboardSection | undefined) => (s?.available ? s : undefined);
const metric = (s: DashboardSection | undefined, k: string) => {
  const v = live(s)?.metrics[k];
  return typeof v === 'number' ? v : null;
};
const series = (s: DashboardSection | undefined, k: string): SeriesPoint[] =>
  live(s)?.series[k] ?? [];
const money = (v: number) => formatBaht(v);
const count = (v: number) => formatMetric(v, 'count');

/** Money on a KPI card: Thai baht, whole baht without ".00" (฿0, ฿1,250, ฿1,250.50). */
const kpiMoney = (minor: number) =>
  new Intl.NumberFormat('th-TH', {
    style: 'currency',
    currency: 'THB',
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);

interface Kpi {
  key: string;
  label: FarmsKey;
  icon: IconName;
  value: number | null;
  previous: number | null;
  format: (v: number) => string;
  spark: number[];
  slot: 1 | 2;
}

function KpiCard({ kpi }: { kpi: Kpi }) {
  const t = useFarmsT();
  const change =
    kpi.previous !== null && kpi.previous > 0 && kpi.value !== null
      ? Math.round(((kpi.value - kpi.previous) / kpi.previous) * 1000) / 10
      : null;
  return (
    <StatCard
      label={t(kpi.label)}
      value={kpi.value === null ? '—' : kpi.format(kpi.value)}
      icon={<Icon name={kpi.icon} size={22} />}
      change={
        change === null ? null : { percent: change, label: t('home.change', { value: change }) }
      }
      footer={<Sparkline values={kpi.spark} slot={kpi.slot} />}
    />
  );
}

function PeriodTabs({
  value,
  onChange,
}: {
  value: ChartPeriod;
  onChange: (p: ChartPeriod) => void;
}) {
  const t = useFarmsT();
  return (
    <div className="fd-tabs" role="group" aria-label={t('home.chartPeriod')}>
      {PERIODS.map((p) => (
        <button key={p} type="button" aria-pressed={value === p} onClick={() => onChange(p)}>
          {t(`home.period.${p}`)}
        </button>
      ))}
    </div>
  );
}

/** Sale statistics (or, for people who cannot see sales, farm activity): two series on one axis. */
function StatsCard({ farmId, canSell }: { farmId: string; canSell: boolean }) {
  const t = useFarmsT();
  const [period, setPeriod] = useState<ChartPeriod>('month');
  const { data, error } = useDashboard(
    farmId,
    chartRange(period),
    canSell ? ['sales'] : ['growth', 'health'],
  );
  const sales = live(data?.sections.sales);
  const lines: ChartSeries[] = sales
    ? [
        {
          key: 'gross',
          label: t('home.series.gross'),
          slot: 1,
          points: series(sales, 'grossSales'),
        },
        {
          key: 'net',
          label: t('home.series.net'),
          slot: 2,
          dashed: true,
          points: series(sales, 'netProceeds'),
        },
      ]
    : [
        {
          key: 'weighings',
          label: t('home.series.weighings'),
          slot: 1,
          points: series(data?.sections.growth, 'weighings'),
        },
        {
          key: 'health',
          label: t('home.series.health'),
          slot: 2,
          dashed: true,
          points: series(data?.sections.health, 'healthRecords'),
        },
      ];
  const title = canSell ? t('home.salesStats') : t('home.activityStats');
  return (
    <section className="fd-card" aria-labelledby="fd-stats">
      <div className="fd-card__head">
        <div>
          <h2 id="fd-stats">{title}</h2>
          <p>{canSell ? t('home.salesStatsHint') : t('home.activityStatsHint')}</p>
        </div>
        <PeriodTabs value={period} onChange={setPeriod} />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!data ? (
        !error && <p role="status">{t('common.loading')}</p>
      ) : lines.every((l) => l.points.every((p) => p.value === 0)) ? (
        // Nothing in the period: a short empty state with a way to start, not an empty axis.
        <EmptyState
          icon={<Icon name={sales ? 'trendUp' : 'clipboard'} size={22} />}
          title={canSell ? t('home.noSales') : t('home.noActivity')}
          action={
            canSell ? (
              <span className="fd-empty-actions">
                <Link to="/market/sell">{t('home.startListing')}</Link>
                <Link to={`/shop/sell/${farmId}/new`}>{t('home.addProduct')}</Link>
              </span>
            ) : (
              <Link to={`/farms/${farmId}/weights`}>{t('home.recordWeight')}</Link>
            )
          }
        />
      ) : (
        <LineChart title={title} series={lines} format={sales ? money : count} />
      )}
    </section>
  );
}

function TopProducts({ section, farmId }: { section: DashboardSection; farmId: string }) {
  const t = useFarmsT();
  const rows = section.tables['topProducts']?.rows ?? [];
  const total = rows.reduce((a, r) => a + Number(r[2] ?? 0), 0);
  if (rows.length === 0) return null; // nothing sold yet: see "getting started"
  return (
    <section className="fd-card" aria-labelledby="fd-products">
      <div className="fd-card__head">
        <div>
          <h2 id="fd-products">{t('home.topProducts')}</h2>
          <p>{t('home.topProductsHint')}</p>
        </div>
      </div>
      <ul className="fd-list fd-list--products">
        {rows.slice(0, 5).map((r, i) => {
          const gross = Number(r[2] ?? 0);
          const share = total ? Math.round((gross / total) * 1000) / 10 : 0;
          return (
            <li key={`${String(r[0])}-${i}`}>
              <span className="fd-thumb" aria-hidden="true">
                <Icon name="box" size={26} />
              </span>
              <span className="fd-name">
                <strong>{String(r[0])}</strong>
                <small>{t('home.units', { n: count(Number(r[1] ?? 0)) })}</small>
              </span>
              <span className="fd-name fd-hide-sm">
                <small>{t('home.share')}</small>
                <span className="fd-meter" aria-hidden="true">
                  <span style={{ width: `${share}%` }} />
                </span>
              </span>
              <span className="fd-num">
                {share}%<span className="fd-sub">{money(gross)}</span>
              </span>
              <span className="fd-trend fd-hide-sm" aria-hidden="true">
                <Icon name="trendUp" size={18} />
              </span>
            </li>
          );
        })}
      </ul>
      <p className="fd-card__foot">
        <Link to={`/farms/${farmId}/listings`}>{t('home.viewAll')}</Link>
      </p>
    </section>
  );
}

function AnimalTypes({ farmId, data }: { farmId: string; data: FarmAnimalSummaryDTO | undefined }) {
  const t = useFarmsT();
  const [locale] = useLocale();
  return (
    <section className="fd-card" aria-labelledby="fd-types" data-tour="farm-animal-types-card">
      <div className="fd-card__head">
        <div>
          <h2 id="fd-types">{t('myFarm.byType')}</h2>
          <p>{t('home.byTypeHint')}</p>
        </div>
      </div>
      {!data ? (
        <p role="status">{t('myFarm.summaryLoading')}</p>
      ) : data.byType.length === 0 ? (
        <p className="fd-empty">{t('myFarm.noTypes')}</p>
      ) : (
        <ul className="fd-list fd-list--types">
          {data.byType.map((c) => (
            <li key={c.animalTypeId}>
              <span className="fd-thumb fd-thumb--round" aria-hidden="true">
                <Icon name="cow" size={20} />
              </span>
              <span className="fd-name">
                <Link to={`/farms/${farmId}/animals?animalTypeId=${c.animalTypeId}`}>
                  {typeName(c, locale)}
                </Link>
                <small>
                  {t('myFarm.forSale')}: {c.forSale} · {t('myFarm.sold')}: {c.sold}
                </small>
                {c.needsGrowthCheck || c.outsideStandard ? (
                  <span className="ds-row">
                    {c.needsGrowthCheck ? (
                      <Badge tone="danger">
                        {t('myFarm.needsGrowthCheck')}: {c.needsGrowthCheck}
                      </Badge>
                    ) : null}
                    {c.outsideStandard ? (
                      <Badge tone="danger">
                        {t('myFarm.outsideStandard')}: {c.outsideStandard}
                      </Badge>
                    ) : null}
                  </span>
                ) : null}
              </span>
              <span className="fd-trend" aria-hidden="true">
                <Icon name="trendUp" size={18} />
              </span>
              <span className="fd-num">
                {count(c.onFarm)}
                <span className="fd-sub">{t('myFarm.onFarm')}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Orders({ section, farmId }: { section: DashboardSection; farmId: string }) {
  const t = useFarmsT();
  const mt = useMarketT();
  const [kind, setKind] = useState('');
  const all = section.tables['recentOrders']?.rows ?? [];
  const rows = all.filter((r) => !kind || r[2] === kind);
  if (all.length === 0) return null; // no orders yet: the card would be empty
  return (
    <section className="fd-card" aria-labelledby="fd-orders">
      <div className="fd-card__head">
        <h2 id="fd-orders">{t('home.orders')}</h2>
        <select
          className="fd-select"
          aria-label={t('home.ordersFilter')}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">{t('dashboard.orders.all')}</option>
          <option value="animal">{t('dashboard.orders.animal')}</option>
          <option value="product">{t('dashboard.orders.product')}</option>
        </select>
      </div>
      <ul className="fd-list fd-list--orders">
        {rows.slice(0, 6).map((r) => {
          const status = String(r[3]) as OrderStatus;
          return (
            <li key={String(r[0])}>
              <span className="fd-thumb" aria-hidden="true">
                <Icon name={r[2] === 'animal' ? 'cow' : 'box'} size={26} />
              </span>
              <span className="fd-name">
                <strong>{String(r[0])}</strong>
                <small>{t('home.items', { n: Number(r[4] ?? 0) })}</small>
              </span>
              <span className="fd-hide-sm">
                <Badge tone={ORDER_TONE[status] ?? 'neutral'}>
                  {ORDER_TONE[status] ? orderStatusLabel(mt, status) : status}
                </Badge>
              </span>
              <span className="fd-num">
                {money(Number(r[7] ?? 0))}
                <span className="fd-sub">{formatDate(String(r[1]))}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="fd-card__foot">
        <Link to={`/farms/${farmId}/trades`}>{t('home.viewAll')}</Link>
      </p>
    </section>
  );
}

function BestGrowers({ section, farmId }: { section: DashboardSection; farmId: string }) {
  const t = useFarmsT();
  const [sort, setSort] = useState<'adg' | 'weight'>('adg');
  const rows = [...(section.tables['gainByAnimal']?.rows ?? [])].sort((a, b) =>
    sort === 'adg' ? Number(b[4]) - Number(a[4]) : Number(b[2]) - Number(a[2]),
  );
  const top = rows.slice(0, 7);
  const max = Math.max(1, ...top.map((r) => Number(r[4] ?? 0)));
  if (top.length === 0) return null; // no gain estimate yet: the card would be empty
  return (
    <section className="fd-card" aria-labelledby="fd-growers">
      <div className="fd-card__head">
        <h2 id="fd-growers">{t('home.bestGrowth')}</h2>
        <select
          className="fd-select"
          aria-label={t('home.sortBy')}
          value={sort}
          onChange={(e) => setSort(e.target.value as 'adg' | 'weight')}
        >
          <option value="adg">{t('home.sort.adg')}</option>
          <option value="weight">{t('home.sort.weight')}</option>
        </select>
      </div>
      <ul className="fd-list fd-list--growers">
        {top.map((r) => {
          const code = String(r[0]);
          const adg = Number(r[4] ?? 0);
          // Columns 5–6 (first / latest weighing day) explain the rate: gain ÷ days between them.
          const period =
            r[5] && r[6]
              ? t('home.weighedBetween', {
                  from: formatDate(String(r[5])),
                  to: formatDate(String(r[6])),
                  days: count(Number(r[3])),
                })
              : undefined;
          return (
            <li key={code} title={period}>
              <span className="fd-thumb fd-thumb--round fd-thumb--avatar" aria-hidden="true">
                <Icon name="cow" size={22} />
              </span>
              <span className="fd-name">
                <Link to={`/farms/${farmId}/animals?q=${encodeURIComponent(code)}`}>{code}</Link>
                <small>
                  {t('home.kgRange', { from: count(Number(r[1])), to: count(Number(r[2])) })}
                </small>
              </span>
              <span className="fd-num">{t('home.gPerDay', { value: count(adg) })}</span>
              <span className="fd-meter" aria-hidden="true">
                <span style={{ width: `${Math.max(4, (adg / max) * 100)}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
      <p className="fd-card__foot">
        <Link to={`/farms/${farmId}/weights`}>{t('home.viewAll')}</Link>
      </p>
    </section>
  );
}

/**
 * "Getting started" checklist: the first steps of a new farm in one card, instead of several empty cards. Only the
 * steps this person may take are listed; the card disappears once they are all done.
 */
function GettingStarted({
  farmId,
  steps,
}: {
  farmId: string;
  steps: { key: 'animal' | 'weigh' | 'listing' | 'product'; done: boolean; to: string }[];
}) {
  const t = useFarmsT();
  if (steps.length === 0 || steps.every((x) => x.done)) return null;
  const done = steps.filter((x) => x.done).length;
  return (
    <section className="fd-card fd-start" aria-labelledby={`fd-start-${farmId}`}>
      <div className="fd-card__head">
        <div>
          <h2 id={`fd-start-${farmId}`}>{t('home.start.title')}</h2>
          <p>{t('home.start.progress', { done, total: steps.length })}</p>
        </div>
      </div>
      <ol className="fd-start__list">
        {steps.map((step) => (
          <li key={step.key} data-done={step.done}>
            <span className="fd-start__mark" aria-hidden="true">
              {step.done && <Icon name="check" size={16} />}
            </span>
            <span className="fd-start__label">
              {t(`home.start.${step.key}`)}
              <span className="ds-sr-only">
                {' '}
                — {step.done ? t('home.start.done') : t('home.start.todo')}
              </span>
            </span>
            {!step.done && <Link to={step.to}>{t('home.start.go')}</Link>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * "My farm" overview (dashboard home): KPI cards with change vs the previous period, sales/activity charts,
 * top products, animals by type, recent orders and best growers. What is shown follows the caller's permissions
 * on this farm; the API returns only the sections they may see.
 */
export default function FarmHomePage() {
  const t = useFarmsT();
  const { farmId } = useParams();
  const [search, setSearch] = useSearchParams();
  const { farm, error: farmError, reload: reloadFarm, can } = useFarm(farmId);
  const days = RANGES.find((d) => String(d) === search.get('days')) ?? 30;
  const { current, previous } = ranges(days);
  const canSell = can('listings.manage');
  const main = useDashboard(farmId, current, [
    'animals',
    'growth',
    'health',
    'feeding',
    'sales',
    'products',
  ]);
  const prev = useDashboard(farmId, previous, ['growth', 'health', 'feeding', 'sales']);
  const summary = useAsync(
    (signal) =>
      can('animals.read')
        ? api.request<FarmAnimalSummaryDTO>('GET', `/farms/${farmId}/summary`, { signal })
        : Promise.resolve(undefined),
    [farmId, can('animals.read')],
  );
  // Whether the shop has any product yet (the "getting started" step), for people who sell for this farm.
  const productCount = useAsync(
    (signal) =>
      can('listings.manage')
        ? api
            .request<{ total: number }>('GET', `/farms/${farmId}/products`, {
              signal,
              query: { pageSize: 1 },
            })
            .then((r) => r.total)
        : Promise.resolve(undefined),
    [farmId, can('listings.manage')],
  );

  if (farmError)
    return (
      <Alert tone="danger">
        {farmError}{' '}
        <button type="button" onClick={reloadFarm}>
          {t('common.tryAgain')}
        </button>
      </Alert>
    );
  if (!farm) return <p role="status">{t('overview.loading')}</p>;

  const s = main.data?.sections;
  const p = prev.data?.sections;
  const candidates: Kpi[] = [
    {
      key: 'gross',
      label: 'home.kpi.gross',
      icon: 'wallet',
      value: metric(s?.sales, 'grossSalesMinor'),
      previous: metric(p?.sales, 'grossSalesMinor'),
      format: kpiMoney,
      spark: series(s?.sales, 'grossSales').map((x) => x.value),
      slot: 1,
    },
    {
      key: 'net',
      label: 'home.kpi.net',
      icon: 'trendUp',
      value: metric(s?.sales, 'estimatedNetProceedsMinor'),
      previous: metric(p?.sales, 'estimatedNetProceedsMinor'),
      format: kpiMoney,
      spark: series(s?.sales, 'netProceeds').map((x) => x.value),
      slot: 2,
    },
    {
      key: 'orders',
      label: 'home.kpi.orders',
      icon: 'cart',
      value: metric(s?.sales, 'ordersPaid'),
      previous: metric(p?.sales, 'ordersPaid'),
      format: count,
      spark: [],
      slot: 1,
    },
    {
      key: 'onFarm',
      label: 'home.kpi.onFarm',
      icon: 'cow',
      value: summary.data?.totals.onFarm ?? metric(s?.animals, 'animalsOnFarm'),
      previous: null,
      format: count,
      spark: [],
      slot: 1,
    },
    {
      key: 'weighings',
      label: 'home.kpi.weighings',
      icon: 'clipboard',
      value: metric(s?.growth, 'weighingsInRange'),
      previous: metric(p?.growth, 'weighingsInRange'),
      format: count,
      spark: series(s?.growth, 'weighings').map((x) => x.value),
      slot: 1,
    },
    {
      key: 'health',
      label: 'home.kpi.health',
      icon: 'shield',
      value: metric(s?.health, 'healthRecordsInRange'),
      previous: metric(p?.health, 'healthRecordsInRange'),
      format: count,
      spark: series(s?.health, 'healthRecords').map((x) => x.value),
      slot: 2,
    },
    {
      key: 'feeding',
      label: 'home.kpi.feeding',
      icon: 'wheat',
      value: metric(s?.feeding, 'feedingLogsInRange'),
      previous: metric(p?.feeding, 'feedingLogsInRange'),
      format: count,
      spark: series(s?.feeding, 'feedingLogs').map((x) => x.value),
      slot: 1,
    },
  ];
  const kpis = candidates.filter((k) => k.value !== null).slice(0, 4);
  const products = live(s?.products);
  const sales = live(s?.sales);
  const growth = live(s?.growth);
  const totals = summary.data?.totals;
  const base = `/farms/${farm.id}`;
  // Steps of "getting started", each only for people who may take it; unknown yet → not listed.
  const steps = [
    can('animals.write') && totals
      ? { key: 'animal' as const, done: totals.total > 0, to: `${base}/animals/new` }
      : null,
    can('records.read') && growth
      ? {
          key: 'weigh' as const,
          done: (metric(growth, 'weighingsInRange') ?? 0) > 0,
          to: `${base}/weights`,
        }
      : null,
    canSell && summary.data
      ? {
          key: 'listing' as const,
          done: Object.values(summary.data.trade?.listingsByStatus ?? {}).some((n) => n > 0),
          to: '/market/sell',
        }
      : null,
    canSell && productCount.data !== undefined
      ? { key: 'product' as const, done: productCount.data > 0, to: `/shop/sell/${farm.id}/new` }
      : null,
  ].filter((x) => x !== null);

  return (
    <div className="fd-overview-page">
      <div className="fd-page-head">
        <div className="fd-page-head__title">
          <h1 data-tour="farm-home-title">{t('home.title')}</h1>
          <p className="fd-sub">{farm.name}</p>
        </div>
        <select
          className="fd-select"
          aria-label={t('home.range')}
          value={days}
          onChange={(e) =>
            setSearch(
              (prevParams) => {
                const next = new URLSearchParams(prevParams);
                next.set('days', e.target.value);
                return next;
              },
              { replace: true },
            )
          }
        >
          {RANGES.map((d) => (
            <option key={d} value={d}>
              {t('home.days', { n: d })}
            </option>
          ))}
        </select>
      </div>
      <TipCards farmId={farmId} compact brand />
      {farm.status === 'archived' && (
        <Alert tone="warning">
          {t('common.farmArchived')}
          {/* The owner restores it from the farm settings page (hidden from the menu while archived). */}
          {can('farm.archive') && (
            <>
              {' '}
              <Link to={`/farms/${farm.id}/edit`}>{t('form.restore')}</Link>
            </>
          )}
        </Alert>
      )}
      {main.error && (
        <Alert tone="danger">
          {main.error}{' '}
          <button type="button" onClick={main.reload}>
            {t('common.tryAgain')}
          </button>
        </Alert>
      )}
      {main.loading && !main.data && <p role="status">{t('home.loading')}</p>}
      {totals && (totals.needsGrowthCheck || totals.outsideStandard) ? (
        <Alert tone="warning" data-tour="farm-growth-alert">
          {totals.needsGrowthCheck ? (
            <span className="fd-alert-line">
              <strong>
                {t('myFarm.needsGrowthCheck')}: {totals.needsGrowthCheck}
              </strong>{' '}
              — {t('myFarm.needsGrowthCheckHint', { days: summary.data!.growthCheckDays })}{' '}
              <Link to={`/farms/${farm.id}/weights`}>{t('home.viewAll')}</Link>
            </span>
          ) : null}
          {totals.outsideStandard ? (
            <span className="fd-alert-line">
              <strong>
                {t('myFarm.outsideStandard')}: {totals.outsideStandard}
              </strong>{' '}
              — {t('myFarm.outsideStandardHint')}
            </span>
          ) : null}
        </Alert>
      ) : null}
      {kpis.length > 0 && (
        <dl className="fd-kpis" data-tour="farm-kpis">
          {kpis.map((k) => (
            <KpiCard key={k.key} kpi={k} />
          ))}
        </dl>
      )}
      {/* Wide screens: the chart and lists with data take 2/3, animals and next steps 1/3. Empty lists are left out;
          what a new farm should do next is the "getting started" card. */}
      <div className="fd-overview">
        <div className="fd-overview__main">
          <StatsCard farmId={farm.id} canSell={canSell} />
          {sales && <Orders section={sales} farmId={farm.id} />}
          {products && <TopProducts section={products} farmId={farm.id} />}
        </div>
        <div className="fd-overview__side">
          <GettingStarted farmId={farm.id} steps={steps} />
          {can('animals.read') && <AnimalTypes farmId={farm.id} data={summary.data} />}
          {growth && <BestGrowers section={growth} farmId={farm.id} />}
        </div>
      </div>
    </div>
  );
}
