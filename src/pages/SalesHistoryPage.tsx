import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/Button';
import { FeedbackBanner } from '@/components/FeedbackBanner';
import { GlassHeader } from '@/components/GlassHeader';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { showToast } from '@/components/toast';
import { useAuth } from '@/context/AuthContext';
import { productRepository } from '@/db/productRepository';
import { getSaleWithItems, searchSales } from '@/db/saleRepository';
import { db, type Sale, type SaleItem } from '@/db/schema';
import {
  customRangeBounds,
  dateBounds,
  utcDayKey,
  type DateRangePreset,
  type IsoBounds,
} from '@/lib/dateBounds';
import { ONE_OFF_LABEL } from '@/lib/oneOffLabel';
import { formatQty } from '@/lib/quantity';
import { getPeriodSummary, type PeriodSummary } from '@/services/analyticsService';
import { printSaleReceipt, printSaleWithBrowser } from '@/services/printerService';
import { text } from '@/theme';

type HistoryLineView = {
  id: string;
  name: string;
  quantity: number;
  totalPrice: number;
  isOneOff: boolean;
};

function toHistoryLineView(item: SaleItem, name: string): HistoryLineView {
  return {
    id: item.id,
    name,
    quantity: item.quantity,
    totalPrice: item.total_price,
    isOneOff: item.is_temporary_product === 1,
  };
}

type Range = Extract<DateRangePreset, 'today' | 'week' | 'month' | 'all' | 'custom'>;

function parseRangeParam(value: string | null): Exclude<Range, 'custom'> | null {
  if (value === 'today' || value === 'week' || value === 'month' || value === 'all') return value;
  return null;
}

function dayKeyFromParam(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  return raw.slice(0, 10);
}

export function SalesHistoryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { adminUnlocked } = useAuth();

  const urlFrom = dayKeyFromParam(searchParams.get('from'));
  const urlTo = dayKeyFromParam(searchParams.get('to'));
  const rawRange = searchParams.get('range');
  const urlRange = parseRangeParam(rawRange);
  const initialCustom = rawRange === 'custom' || (!urlRange && (!!urlFrom || !!urlTo));
  const initialFrom = urlFrom || utcDayKey();
  const initialTo = urlTo || urlFrom || utcDayKey();

  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>(initialCustom ? 'custom' : (urlRange ?? 'week'));
  const [customFrom, setCustomFrom] = useState(initialFrom);
  const [customTo, setCustomTo] = useState(initialTo);
  const [payment, setPayment] = useState('');
  const [receiptQuery, setReceiptQuery] = useState('');
  const [minAmountStr, setMinAmountStr] = useState('');
  const [maxAmountStr, setMaxAmountStr] = useState('');
  const [rows, setRows] = useState<Sale[]>([]);
  const [oneOffSaleIds, setOneOffSaleIds] = useState<Set<string>>(() => new Set());
  const [expandedSaleId, setExpandedSaleId] = useState<string | null>(null);
  const [expandedLines, setExpandedLines] = useState<HistoryLineView[] | null>(null);
  const [expandLoading, setExpandLoading] = useState(false);
  const [summary, setSummary] = useState<PeriodSummary | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [printingSaleId, setPrintingSaleId] = useState<string | null>(null);
  const [offer, setOffer] = useState<{ saleId: string; message: string } | null>(null);

  const load = useCallback(
    async (next?: {
      range?: Range;
      bounds?: IsoBounds | null;
      customFrom?: string;
      customTo?: string;
      receiptQuery?: string;
      minAmountStr?: string;
      maxAmountStr?: string;
      payment?: string;
    }) => {
      const activeRange = next?.range ?? range;
      const fromKey = next?.customFrom ?? customFrom;
      const toKey = next?.customTo ?? customTo;
      const bounds =
        next?.bounds !== undefined
          ? next.bounds ??
            (activeRange === 'custom' ? customRangeBounds(fromKey, toKey) : dateBounds(activeRange))
          : activeRange === 'custom'
            ? customRangeBounds(fromKey, toKey)
            : dateBounds(activeRange);
      const activeReceipt = next?.receiptQuery ?? receiptQuery;
      const activeMin = next?.minAmountStr ?? minAmountStr;
      const activeMax = next?.maxAmountStr ?? maxAmountStr;
      const activePayment = next?.payment ?? payment;
      const trimmedMin = activeMin.trim();
      const trimmedMax = activeMax.trim();
      const minAmount = trimmedMin === '' ? undefined : Number(trimmedMin);
      const maxAmount = trimmedMax === '' ? undefined : Number(trimmedMax);
      const minInvalid = trimmedMin !== '' && !Number.isFinite(minAmount);
      const maxInvalid = trimmedMax !== '' && !Number.isFinite(maxAmount);
      const rangeInvalid =
        minAmount != null &&
        maxAmount != null &&
        Number.isFinite(minAmount) &&
        Number.isFinite(maxAmount) &&
        minAmount > maxAmount;

      if (minInvalid || maxInvalid || rangeInvalid) {
        setFeedbackMessage(
          minInvalid || maxInvalid
            ? 'Enter valid totals before applying filters.'
            : 'Minimum total cannot be greater than maximum total.',
        );
        return;
      }

      setFeedbackMessage(null);
      setLoading(true);
      try {
        let list = await searchSales(
          {
            dateFrom: bounds.dateFrom,
            dateTo: bounds.dateTo,
            receiptQuery: activeReceipt.trim() || undefined,
            minAmount: minAmount != null && !Number.isNaN(minAmount) ? minAmount : undefined,
            maxAmount: maxAmount != null && !Number.isNaN(maxAmount) ? maxAmount : undefined,
          },
          200,
        );
        const method = activePayment.trim().toUpperCase();
        if (method) {
          list = list.filter((sale) => (sale.payment_method ?? '').toUpperCase().includes(method));
        }
        setRows(list);
        setExpandedSaleId(null);
        setExpandedLines(null);
        const saleIds = list.map((sale) => sale.id);
        if (saleIds.length === 0) {
          setOneOffSaleIds(new Set());
        } else {
          const items = await db.sale_items.where('sale_id').anyOf(saleIds).toArray();
          const flagged = new Set<string>();
          for (const item of items) {
            if (item.is_temporary_product === 1) flagged.add(item.sale_id);
          }
          setOneOffSaleIds(flagged);
        }
        const period = await getPeriodSummary(bounds);
        setSummary(period);
      } finally {
        setLoading(false);
      }
    },
    [range, customFrom, customTo, receiptQuery, minAmountStr, maxAmountStr, payment],
  );

  const toggleSaleDetails = (saleId: string) => {
    if (expandedSaleId === saleId) {
      setExpandedSaleId(null);
      setExpandedLines(null);
      return;
    }
    setExpandedSaleId(saleId);
    setExpandLoading(true);
    setExpandedLines(null);
    void (async () => {
      try {
        const bundle = await getSaleWithItems(saleId);
        if (!bundle) {
          setExpandedLines([]);
          return;
        }
        const views: HistoryLineView[] = [];
        for (const item of bundle.items) {
          const product = await productRepository.findById(item.product_id);
          views.push(toHistoryLineView(item, product?.name ?? item.product_id.slice(0, 8)));
        }
        setExpandedLines(views);
      } finally {
        setExpandLoading(false);
      }
    })();
  };

  useEffect(() => {
    void load();
    // Initial load only (respects URL params via initial state).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearFilters = () => {
    const today = utcDayKey();
    setRange('week');
    setCustomFrom(today);
    setCustomTo(today);
    setPayment('');
    setReceiptQuery('');
    setMinAmountStr('');
    setMaxAmountStr('');
    setFeedbackMessage(null);
    void load({
      range: 'week',
      bounds: null,
      receiptQuery: '',
      minAmountStr: '',
      maxAmountStr: '',
      payment: '',
    });
  };

  const selectRange = (item: Range) => {
    setRange(item);
    if (feedbackMessage) setFeedbackMessage(null);
    if (item === 'custom') {
      const from = customFrom || utcDayKey();
      const to = customTo || from;
      setCustomFrom(from);
      setCustomTo(to);
      void load({ range: 'custom', customFrom: from, customTo: to });
      return;
    }
    void load({ range: item, bounds: null });
  };

  const applyCustomRange = (from: string, to: string) => {
    setRange('custom');
    setCustomFrom(from);
    setCustomTo(to);
    if (feedbackMessage) setFeedbackMessage(null);
    void load({ range: 'custom', customFrom: from, customTo: to });
  };

  const hasActiveFilters =
    range !== 'week' ||
    receiptQuery.trim().length > 0 ||
    minAmountStr.trim().length > 0 ||
    maxAmountStr.trim().length > 0 ||
    payment.trim().length > 0;

  const printSale = (saleId: string) => {
    if (printingSaleId) return;
    setPrintingSaleId(saleId);
    setOffer(null);
    void (async () => {
      try {
        const result = await printSaleReceipt(saleId);
        if (result.ok) {
          showToast(result.printedVia === 'browser' ? 'Print sheet opened' : 'Receipt printed', result.message);
        } else {
          setOffer({ saleId, message: result.message });
          showToast('Print failed', result.message);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Print failed';
        setOffer({ saleId, message });
        showToast('Print failed', message);
      } finally {
        setPrintingSaleId(null);
      }
    })();
  };

  const printBrowser = (saleId: string) => {
    if (printingSaleId) return;
    setPrintingSaleId(saleId);
    void (async () => {
      try {
        await printSaleWithBrowser(saleId);
        setOffer(null);
        showToast('Print sheet opened', 'Receipt opened in the browser print sheet.');
      } catch (error) {
        showToast('Print failed', error instanceof Error ? error.message : 'Print failed');
      } finally {
        setPrintingSaleId(null);
      }
    })();
  };

  const reportsLink = useMemo(() => {
    const q = new URLSearchParams();
    if (range === 'today') q.set('range', 'today');
    else if (range === 'week') q.set('range', 'week');
    else if (range === 'month') q.set('range', 'month');
    else if (range === 'custom') {
      q.set('range', 'custom');
      q.set('from', customFrom);
      q.set('to', customTo);
    } else q.set('range', 'today');
    return `/admin/reports?${q.toString()}`;
  }, [range, customFrom, customTo]);

  return (
    <Screen header={<GlassHeader title="Sales history" backTo="/pos" />}>
      <div className="stack">
        {summary ? (
          <div className="report-summary-strip" aria-label="Period summary">
            <div>
              <p style={text.caption}>Net sales</p>
              <p style={text.headline}>GHS {summary.netSales.toFixed(2)}</p>
            </div>
            <div>
              <p style={text.caption}>Transactions</p>
              <p style={text.headline}>{summary.transactionCount}</p>
            </div>
            <div>
              <p style={text.caption}>Returns</p>
              <p style={text.headline}>GHS {summary.returnsAmount.toFixed(2)}</p>
            </div>
            {adminUnlocked ? (
              <div>
                <p style={text.caption}>Gross profit</p>
                <p style={text.headline}>GHS {summary.grossProfit.toFixed(2)}</p>
              </div>
            ) : null}
            {adminUnlocked ? (
              <Link to={reportsLink} style={{ ...text.footnote, gridColumn: '1 / -1' }}>
                Open full reports
              </Link>
            ) : null}
            {summary.oneOffLineCount > 0 ? (
              <p style={{ ...text.caption, gridColumn: '1 / -1' }}>
                {ONE_OFF_LABEL} GHS {summary.oneOffRevenue.toFixed(2)} · {summary.oneOffLineCount} line
                {summary.oneOffLineCount === 1 ? '' : 's'}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="filter-chips" role="group" aria-label="Date range">
          {(['today', 'week', 'month', 'all', 'custom'] as const).map((item) => (
            <button
              key={item}
              type="button"
              className={`filter-chip${range === item ? ' filter-chip-on' : ''}`}
              aria-pressed={range === item}
              onClick={() => selectRange(item)}
            >
              {item}
            </button>
          ))}
        </div>
        {range === 'custom' ? (
          <div className="filter-pair" role="group" aria-label="Custom date range">
            <TextField
              label="From"
              type="date"
              value={customFrom}
              onChange={(event) => {
                const next = event.target.value || utcDayKey();
                applyCustomRange(next, customTo || next);
              }}
            />
            <TextField
              label="To"
              type="date"
              value={customTo}
              onChange={(event) => {
                const next = event.target.value || utcDayKey();
                applyCustomRange(customFrom || next, next);
              }}
            />
          </div>
        ) : null}
        <TextField
          label="Receipt contains"
          value={receiptQuery}
          onChange={(event) => {
            setReceiptQuery(event.target.value);
            if (feedbackMessage) setFeedbackMessage(null);
          }}
          placeholder="Receipt # or id contains..."
          autoCapitalize="none"
        />
        <div className="filter-pair">
          <TextField
            label="Min total"
            value={minAmountStr}
            onChange={(event) => {
              setMinAmountStr(event.target.value);
              if (feedbackMessage) setFeedbackMessage(null);
            }}
            inputMode="decimal"
            placeholder="0.00"
          />
          <TextField
            label="Max total"
            value={maxAmountStr}
            onChange={(event) => {
              setMaxAmountStr(event.target.value);
              if (feedbackMessage) setFeedbackMessage(null);
            }}
            inputMode="decimal"
            placeholder="0.00"
          />
        </div>
        <TextField
          label="Payment method"
          value={payment}
          onChange={(event) => {
            setPayment(event.target.value);
            if (feedbackMessage) setFeedbackMessage(null);
          }}
          placeholder="Filter payment method (e.g. CASH)"
          autoCapitalize="characters"
          onKeyDown={(event) => {
            if (event.key === 'Enter') void load();
          }}
        />
        <FeedbackBanner message={feedbackMessage} />
        <Button title="Apply" onClick={() => void load()} />
        {hasActiveFilters ? <Button title="Clear filters" variant="ghost" onClick={clearFilters} /> : null}

        {loading ? (
          <p style={text.callout}>Loading sales…</p>
        ) : rows.length === 0 ? (
          hasActiveFilters ? (
            <div className="history-empty">
              <p style={text.headline}>No sales match these filters</p>
              <p style={text.callout}>Try another date range, or clear the filters.</p>
            </div>
          ) : (
            <div className="history-empty">
              <p style={text.headline}>No sales yet</p>
              <p style={text.callout}>Completed checkouts appear here for this device.</p>
              <Button title="Open new sale" onClick={() => navigate('/pos')} />
            </div>
          )
        ) : (
          <div className="stack">
            {rows.map((sale) => {
              const label = sale.receipt_number ?? sale.id.slice(0, 8).toUpperCase();
              const printing = printingSaleId === sale.id;
              const hasOneOff = oneOffSaleIds.has(sale.id);
              const expanded = expandedSaleId === sale.id;
              return (
                <article key={sale.id} className="history-card">
                  <div className="history-main">
                    <button
                      type="button"
                      className="history-expand"
                      aria-expanded={expanded}
                      onClick={() => toggleSaleDetails(sale.id)}
                    >
                      <div className="history-top">
                        <p style={text.headline}>{label}</p>
                        <div className="history-top-badges">
                          {hasOneOff ? <span className="badge badge-one-off">{ONE_OFF_LABEL}</span> : null}
                          {sale.synced_at ? <span className="badge">Synced</span> : null}
                        </div>
                      </div>
                      <p className="history-meta" style={text.footnote}>
                        {sale.sold_at.slice(0, 16)} · GHS {Number(sale.total_amount).toFixed(2)} ·{' '}
                        {sale.payment_method ?? ''}
                        {expanded ? '' : ' · Tap for items'}
                      </p>
                    </button>
                    {expanded ? (
                      <div className="history-lines" role="region" aria-label={`Items for ${label}`}>
                        {expandLoading ? (
                          <p style={text.caption}>Loading items…</p>
                        ) : expandedLines && expandedLines.length === 0 ? (
                          <p style={text.caption}>No line items</p>
                        ) : (
                          expandedLines?.map((line) => (
                            <div key={line.id} className="history-line">
                              <div className="history-line-name">
                                <span style={text.callout}>{line.name}</span>
                                {line.isOneOff ? (
                                  <span className="badge badge-one-off">{ONE_OFF_LABEL}</span>
                                ) : null}
                              </div>
                              <span style={text.footnote}>
                                {formatQty(line.quantity)} · GHS {Number(line.totalPrice).toFixed(2)}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="print-mini"
                    disabled={printingSaleId !== null}
                    aria-busy={printing}
                    aria-label={`Print receipt ${label}`}
                    onClick={() => printSale(sale.id)}
                  >
                    {printing ? '…' : 'Print'}
                  </button>
                  {offer?.saleId === sale.id ? (
                    <div className="history-offer">
                      <p className="banner-error" role="alert" style={text.footnote}>
                        {offer.message}
                      </p>
                      <Button
                        title="Print with browser"
                        variant="secondary"
                        disabled={printingSaleId !== null}
                        onClick={() => printBrowser(sale.id)}
                      />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </Screen>
  );
}
