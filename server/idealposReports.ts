import type { Request, Response } from 'express';
import {
  getActivePool,
  getTableColumns,
  pickColumn,
  sql,
  sqlLocalDateTimeToDate,
} from './idealposDb.ts';

const DEFAULT_TZ = 'Australia/Brisbane';

export function formatSqlDateOnly(d: Date, timeZone = DEFAULT_TZ): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (y && m && day) return `${y}-${m}-${day}`;
  } catch {
    // fallback below
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDateTimeAU(val: unknown, timeZone = DEFAULT_TZ): string {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(String(val));
  if (isNaN(d.getTime())) return String(val);
  try {
    return new Intl.DateTimeFormat('en-AU', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function formatDateOnlyAU(val: unknown, timeZone = DEFAULT_TZ): string {
  if (!val) return '';
  const str = String(val);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-');
    return `${d}/${m}/${y}`;
  }
  const d = val instanceof Date ? val : new Date(str);
  if (isNaN(d.getTime())) return str;
  try {
    return new Intl.DateTimeFormat('en-AU', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d);
  } catch {
    return formatSqlDateOnly(d, timeZone);
  }
}

export function formatDurationMinutes(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return '—';
  const hrs = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  return `${hrs}h ${mins}m`;
}

export interface WallClockDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ymd: string;
  wallClock: string;
}

/**
 * Parses a SQL Server naive local DATETIME (or Date returned with useUTC: true)
 * directly into wall-clock components without applying browser/UTC offsets.
 */
export function parseWallClockDateParts(val: unknown): WallClockDateParts | null {
  if (!val) return null;
  const pad = (n: number) => String(n).padStart(2, '0');

  if (val instanceof Date) {
    if (isNaN(val.getTime())) return null;
    const year = val.getUTCFullYear();
    const month = val.getUTCMonth() + 1;
    const day = val.getUTCDate();
    const hour = val.getUTCHours();
    const minute = val.getUTCMinutes();
    const second = val.getUTCSeconds();
    const ymd = `${year}-${pad(month)}-${pad(day)}`;
    return {
      year,
      month,
      day,
      hour,
      minute,
      second,
      ymd,
      wallClock: `${ymd} ${pad(hour)}:${pad(minute)}:${pad(second)}`,
    };
  }

  const str = String(val).trim();
  const match = str.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] || 0);
  const minute = Number(match[5] || 0);
  const second = Number(match[6] || 0);
  const ymd = `${match[1]}-${match[2]}-${match[3]}`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    ymd,
    wallClock: `${ymd} ${pad(hour)}:${pad(minute)}:${pad(second)}`,
  };
}

export function wallClockToMs(val: unknown): number | null {
  const p = parseWallClockDateParts(val);
  if (!p) return null;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

export function formatWallClockAU(val: unknown): string {
  const p = parseWallClockDateParts(val);
  if (!p) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const period = p.hour >= 12 ? 'pm' : 'am';
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${pad(p.day)}/${pad(p.month)}/${p.year}, ${pad(h12)}:${pad(p.minute)} ${period}`;
}

export function formatWallClockDateOnlyAU(val: unknown): string {
  const p = parseWallClockDateParts(val);
  if (!p) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(p.day)}/${pad(p.month)}/${p.year}`;
}

export function resolveReportPeriodRange(
  periodRaw: unknown,
  startDateRaw: unknown,
  endDateRaw: unknown,
  timeZone = DEFAULT_TZ
): { startDate: string; endDate: string; period: string } {
  const period = String(periodRaw || '').trim().toLowerCase();
  const todayStr = formatSqlDateOnly(new Date(), timeZone);
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const todayUtc = new Date(Date.UTC(ty, tm - 1, td));

  const addDays = (base: Date, days: number): string => {
    const next = new Date(base.getTime());
    next.setUTCDate(next.getUTCDate() + days);
    return next.toISOString().slice(0, 10);
  };

  const validStart =
    typeof startDateRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDateRaw)
      ? startDateRaw
      : '';
  const validEnd =
    typeof endDateRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDateRaw)
      ? endDateRaw
      : '';

  if (period === 'custom' && validStart && validEnd) {
    return {
      period,
      startDate: validStart <= validEnd ? validStart : validEnd,
      endDate: validStart <= validEnd ? validEnd : validStart,
    };
  }

  switch (period) {
    case 'today':
      return { period, startDate: todayStr, endDate: todayStr };
    case 'yesterday': {
      const yest = addDays(todayUtc, -1);
      return { period, startDate: yest, endDate: yest };
    }
    case 'this_week': {
      const dow = todayUtc.getUTCDay();
      const diffToMon = dow === 0 ? 6 : dow - 1;
      return { period, startDate: addDays(todayUtc, -diffToMon), endDate: todayStr };
    }
    case 'last_week': {
      const dow = todayUtc.getUTCDay();
      const diffToMon = dow === 0 ? 6 : dow - 1;
      const thisMon = new Date(todayUtc.getTime());
      thisMon.setUTCDate(thisMon.getUTCDate() - diffToMon);
      return {
        period,
        startDate: addDays(thisMon, -7),
        endDate: addDays(thisMon, -1),
      };
    }
    case 'this_month': {
      return { period, startDate: `${todayStr.slice(0, 8)}01`, endDate: todayStr };
    }
    case 'last_month': {
      const firstThisMonth = new Date(Date.UTC(ty, tm - 1, 1));
      const lastPrevMonth = new Date(firstThisMonth.getTime());
      lastPrevMonth.setUTCDate(0);
      const firstPrevMonth = new Date(
        Date.UTC(lastPrevMonth.getUTCFullYear(), lastPrevMonth.getUTCMonth(), 1)
      );
      return {
        period,
        startDate: firstPrevMonth.toISOString().slice(0, 10),
        endDate: lastPrevMonth.toISOString().slice(0, 10),
      };
    }
    case 'current_fy': {
      const fyStartYear = tm >= 7 ? ty : ty - 1;
      return { period, startDate: `${fyStartYear}-07-01`, endDate: todayStr };
    }
    case 'last_fy': {
      const fyEndYear = tm >= 7 ? ty : ty - 1;
      return {
        period,
        startDate: `${fyEndYear - 1}-07-01`,
        endDate: `${fyEndYear}-06-30`,
      };
    }
    default: {
      if (validStart && validEnd) {
        return { period: period || 'custom', startDate: validStart, endDate: validEnd };
      }
      const dow = todayUtc.getUTCDay();
      const diffToMon = dow === 0 ? 6 : dow - 1;
      return { period: 'this_week', startDate: addDays(todayUtc, -diffToMon), endDate: todayStr };
    }
  }
}

const REPORT_ALIASES: Record<string, string> = {
  clerk_performance_overview: 'clerk_sales',
  clerk_transactions: 'clerk_sales',
  clerk_items_sold: 'clerk_sales',
  clerk_avg_ticket: 'clerk_sales',
  clerk_items_per_txn: 'clerk_sales',
  clerk_discounts: 'clerk_sales',
  clerk_voids_refunds: 'clerk_sales',
  gross_sales: 'financial_eod',
  net_sales: 'financial_eod',
  cash_eftpos_credit: 'tender_summary',
  refunds: 'void_refund_activity',
  voids: 'void_refund_activity',
  avg_transaction_value: 'financial_eod',
  transaction_count: 'financial_eod',
  sales_activity: 'daily_sales',
  weekly_monthly_sales: 'daily_sales',
};

function money(val: number): string {
  const n = Number.isFinite(val) ? val : 0;
  return `$${n.toFixed(2)}`;
}

function signedMoney(val: number): string {
  const n = Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;
  if (Math.abs(n) < 0.005) return '$0.00';
  return n > 0 ? `+$${n.toFixed(2)}` : `-$${Math.abs(n).toFixed(2)}`;
}

function getClerkIdExpr(
  lCols: Set<string>,
  txCols: Set<string>,
  lClerkCol: string | null,
  txClerkCol: string | null
): string {
  if (lClerkCol && txClerkCol) {
    return `COALESCE(NULLIF(l.[${lClerkCol}], 0), NULLIF(t.[${txClerkCol}], 0), 0)`;
  }
  if (lClerkCol && lCols.has(lClerkCol)) {
    return `ISNULL(l.[${lClerkCol}], 0)`;
  }
  if (txClerkCol && txCols.has(txClerkCol)) {
    return `ISNULL(t.[${txClerkCol}], 0)`;
  }
  return '0';
}

function getClerkNameSql(
  cNameCol: string | null,
  clerkIdExpr: string,
  hasClerkTable: boolean
): string {
  if (hasClerkTable && cNameCol) {
    return `COALESCE(NULLIF(LTRIM(RTRIM(CAST(c.[${cNameCol}] AS NVARCHAR(255)))), ''), CASE WHEN ${clerkIdExpr} > 0 THEN 'Clerk #' + CAST(${clerkIdExpr} AS NVARCHAR(32)) ELSE 'Unassigned Clerk' END)`;
  }
  return `CASE WHEN ${clerkIdExpr} > 0 THEN 'Clerk #' + CAST(${clerkIdExpr} AS NVARCHAR(32)) ELSE 'Unassigned Clerk' END`;
}

async function loadCommonSchema(activePool: sql.ConnectionPool) {
  const [txCols, lineCols, ttCols, clerkCols, deptCols, stockCols, posCols, lookupCols] =
    await Promise.all([
      getTableColumns(activePool, 'Transactions'),
      getTableColumns(activePool, 'TransactionsLine'),
      getTableColumns(activePool, 'TransactionType'),
      getTableColumns(activePool, 'Clerk'),
      getTableColumns(activePool, 'Departments'),
      getTableColumns(activePool, 'StockItems'),
      getTableColumns(activePool, 'POSTerminals'),
      getTableColumns(activePool, 'TransactionsLineTextLookup'),
    ]);

  return {
    txCols,
    lineCols,
    ttCols,
    clerkCols,
    deptCols,
    stockCols,
    posCols,
    lookupCols,
    txIdCol: pickColumn(txCols, ['ID', 'TransactionID', 'SaleID']) || 'ID',
    txDateCol: pickColumn(txCols, ['Date', 'TransactionDate', 'DateTime', 'TransDate']) || 'Date',
    txTotalCol: pickColumn(txCols, ['Total', 'GrossTotal', 'TotalAmount']),
    txClerkCol: pickColumn(txCols, ['ClerkID', 'Clerk', 'CashierID', 'UserID']),
    txVoidCol: pickColumn(txCols, ['Void', 'IsVoid', 'Voided']),
    txPosCol: pickColumn(txCols, ['POS', 'POSTerminalID', 'TerminalID', 'Terminal']),
    txAuditCol: pickColumn(txCols, ['Audit', 'AuditNo', 'ShiftID', 'ShiftNo']),
    lTxCol: pickColumn(lineCols, ['TransactionID', 'SaleID']) || 'TransactionID',
    lTypeCol: pickColumn(lineCols, ['TransactionTypeID']) || 'TransactionTypeID',
    lStockCol: pickColumn(lineCols, ['StockItemID', 'ProductID', 'ItemID']) || 'StockItemID',
    lQtyCol: pickColumn(lineCols, ['ItemQuantity', 'Quantity', 'Qty']) || 'ItemQuantity',
    lAmtCol: pickColumn(lineCols, ['Amount', 'LineTotal', 'Total', 'SellPrice']) || 'Amount',
    lVatCol: pickColumn(lineCols, ['VatAmount', 'Tax', 'GST']),
    lCostCol: pickColumn(lineCols, ['Cost', 'CostPrice', 'AverageCost', 'UnitCost']),
    lClerkCol: pickColumn(lineCols, ['ClerkID', 'Clerk', 'CashierID', 'UserID']),
    lDeptCol: pickColumn(lineCols, ['Department', 'DepartmentCode', 'DepartmentID']),
    lLookupCol: pickColumn(lineCols, ['TransactionLineTextLookupID']),
    cIdCol: pickColumn(clerkCols, ['ID', 'ClerkID', 'Code']) || 'ID',
    cNameCol: pickColumn(clerkCols, ['Name', 'ClerkName', 'Description', 'FullName', 'DisplayName']) || 'Name',
    cCodeCol: pickColumn(clerkCols, ['Code', 'ClerkCode', 'Number']),
    cDiscCol: pickColumn(clerkCols, ['Discontinue', 'Discontinued', 'Inactive', 'Deleted', 'Disabled']),
    dIdCol: pickColumn(deptCols, ['Code', 'DepartmentID', 'DepartmentCode', 'ID']) || 'Code',
    dNameCol: pickColumn(deptCols, ['Description', 'DepartmentName', 'Name']) || 'Description',
    sIdCol: pickColumn(stockCols, ['ID', 'StockItemID', 'ProductID']) || 'ID',
    sCodeCol: pickColumn(stockCols, ['Code', 'StockItemCode', 'StockCode', 'ItemCode']) || 'ID',
    sDescCol: pickColumn(stockCols, ['Description', 'LongDescription', 'Name']) || 'Description',
    sDeptCol: pickColumn(stockCols, ['DepartmentCode', 'Department', 'DepartmentID', 'DeptCode']),
    sCostCol: pickColumn(stockCols, ['LstCst', 'AvgCst', 'LastCost', 'AverageCost', 'CostPrice']),
    pIdCol: pickColumn(posCols, ['Code', 'POS', 'ID', 'TerminalID', 'POSTerminalID']) || 'Code',
    pNameCol: pickColumn(posCols, ['Description', 'Name', 'TerminalName']) || 'Description',
  };
}

function buildFilterClauses(
  req: Request,
  schema: Awaited<ReturnType<typeof loadCommonSchema>>,
  request: sql.Request,
  clerkIdExpr: string
) {
  const clauses: string[] = [];
  const clerkParam = String(req.query.clerk || '').trim();
  const terminalParam = String(req.query.terminal || '').trim();
  const departmentsParam = String(req.query.departments || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (clerkParam) {
    request.input('clerkFilter', sql.NVarChar(64), clerkParam);
    clauses.push(`CAST(${clerkIdExpr} AS NVARCHAR(64)) = @clerkFilter`);
  }
  if (terminalParam && schema.txPosCol) {
    request.input('termFilter', sql.NVarChar(64), terminalParam);
    clauses.push(`CAST(ISNULL(t.[${schema.txPosCol}], '') AS NVARCHAR(64)) = @termFilter`);
  }
  if (departmentsParam.length > 0 && schema.deptCols.size > 0 && (schema.lDeptCol || schema.sDeptCol)) {
    const placeholders = departmentsParam.map((_, idx) => `@deptF${idx}`);
    departmentsParam.forEach((dName, idx) => {
      request.input(`deptF${idx}`, sql.NVarChar(255), dName);
    });
    clauses.push(`ISNULL(d.[${schema.dNameCol}], '') IN (${placeholders.join(', ')})`);
  }

  return clauses.length > 0 ? `AND ${clauses.join(' AND ')}` : '';
}

/**
 * 1. Clerk Sales & Performance Leaderboard Report
 */
async function buildClerkSalesReport(
  req: Request,
  activePool: sql.ConnectionPool,
  schema: Awaited<ReturnType<typeof loadCommonSchema>>,
  startDate: string,
  endDate: string,
  reportType: string
) {
  const hasTransactionType = schema.ttCols.size > 0 && schema.lineCols.has(schema.lTypeCol);
  const hasClerkTable = schema.clerkCols.size > 0;
  const clerkIdExpr = getClerkIdExpr(
    schema.lineCols,
    schema.txCols,
    schema.lClerkCol,
    schema.txClerkCol
  );
  const clerkNameExpr = getClerkNameSql(schema.cNameCol, clerkIdExpr, hasClerkTable);
  const voidFilter = schema.txVoidCol ? `AND ISNULL(t.[${schema.txVoidCol}], 0) = 0` : '';
  const lineGrossExpr = `ISNULL(l.[${schema.lAmtCol}], 0)`;

  const request = activePool
    .request()
    .input('sDate', sql.Date, startDate)
    .input('eDate', sql.Date, endDate);

  const extraFilter = buildFilterClauses(req, schema, request, clerkIdExpr);
  const deptJoinExpr =
    schema.lDeptCol && schema.sDeptCol
      ? `COALESCE(l.[${schema.lDeptCol}], si.[${schema.sDeptCol}])`
      : schema.lDeptCol
        ? `l.[${schema.lDeptCol}]`
        : schema.sDeptCol
          ? `si.[${schema.sDeptCol}]`
          : null;

  const needDeptJoin = extraFilter.includes('d.[') && schema.deptCols.size > 0 && deptJoinExpr;

  const query = `
    SELECT
      ${clerkIdExpr} AS clerkId,
      ${clerkNameExpr} AS clerkName,
      ${hasClerkTable && schema.cDiscCol ? `MAX(CAST(ISNULL(c.[${schema.cDiscCol}], 0) AS INT))` : '0'} AS discontinued,
      COUNT(DISTINCT CASE WHEN ${
        hasTransactionType ? `tt.[Code] IN ('SI', 'RSI')` : '1=1'
      } THEN t.[${schema.txIdCol}] END) AS txns,
      ISNULL(SUM(${
        hasTransactionType
          ? `CASE WHEN tt.[Code] IN ('SI', 'RSI') THEN ISNULL(l.[${schema.lQtyCol}], 0) ELSE 0 END`
          : `ISNULL(l.[${schema.lQtyCol}], 0)`
      }), 0) AS itemsSold,
      ISNULL(SUM(${
        hasTransactionType
          ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'DIS') THEN ${lineGrossExpr} ELSE 0 END`
          : lineGrossExpr
      }), 0) AS totalSales,
      ISNULL(SUM(${
        hasTransactionType
          ? `CASE WHEN tt.[Code] = 'DIS' THEN ABS(${lineGrossExpr}) ELSE 0 END`
          : '0'
      }), 0) AS discounts,
      ISNULL(SUM(${
        hasTransactionType
          ? `CASE WHEN tt.[Code] IN ('VSI', 'VRSI', 'RSI') THEN ABS(${lineGrossExpr}) ELSE 0 END`
          : '0'
      }), 0) AS voidsRefunds
    FROM [Transactions] t
    INNER JOIN [TransactionsLine] l ON l.[${schema.lTxCol}] = t.[${schema.txIdCol}]
    ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${schema.lTypeCol}]` : ''}
    ${hasClerkTable ? `LEFT JOIN [Clerk] c ON c.[${schema.cIdCol}] = ${clerkIdExpr}` : ''}
    ${needDeptJoin ? `LEFT JOIN [StockItems] si ON si.[${schema.sIdCol}] = l.[${schema.lStockCol}] LEFT JOIN [Departments] d ON d.[${schema.dIdCol}] = ${deptJoinExpr}` : ''}
    WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
      ${voidFilter}
      ${extraFilter}
    GROUP BY ${clerkIdExpr}, ${clerkNameExpr}
    HAVING COUNT(DISTINCT t.[${schema.txIdCol}]) > 0
    ORDER BY totalSales DESC, txns DESC
  `;

  const result = await request.query(query);
  const rawRows = result.recordset || [];

  const totalRevenue = rawRows.reduce((s: number, r: any) => s + Number(r.totalSales || 0), 0);
  const totalTxns = rawRows.reduce((s: number, r: any) => s + Number(r.txns || 0), 0);
  const totalItems = rawRows.reduce((s: number, r: any) => s + Number(r.itemsSold || 0), 0);

  const tableRows = rawRows.map((r: any) => {
    const clerkId = Number(r.clerkId || 0);
    const clerkName = String(r.clerkName || (clerkId > 0 ? `Clerk #${clerkId}` : 'Unassigned Clerk')).trim();
    const txns = Number(r.txns || 0);
    const items = Math.round(Number(r.itemsSold || 0) * 100) / 100;
    const sales = Math.round(Number(r.totalSales || 0) * 100) / 100;
    const discounts = Math.round(Number(r.discounts || 0) * 100) / 100;
    const voids = Math.round(Number(r.voidsRefunds || 0) * 100) / 100;
    const avgBasket = txns > 0 ? sales / txns : 0;
    const itemsPerTxn = txns > 0 ? items / txns : 0;
    const sharePct = totalRevenue > 0 ? (sales / totalRevenue) * 100 : 0;
    const discontinued = Boolean(r.discontinued);

    return {
      'Clerk / Cashier': clerkName,
      Status: discontinued ? 'Inactive' : 'Active',
      'Transactions Served': txns,
      'Items Sold': items,
      'Total Sales': money(sales),
      'Share of Sales': `${sharePct.toFixed(1)}%`,
      'Avg Basket Value': money(avgBasket),
      'Items per Txn': itemsPerTxn.toFixed(2),
      'Discounts Given': money(discounts),
      'Voids / Refunds': money(voids),
      _clerkId: clerkId,
      _clerkName: clerkName,
      _discontinued: discontinued,
      _rawSales: sales,
      _rawTxns: txns,
      _rawItems: items,
      _rawAvgBasket: avgBasket,
      _rawDiscounts: discounts,
      _rawVoids: voids,
      _sharePercent: Math.round(sharePct * 10) / 10,
    };
  });

  const activeRows = tableRows.filter((r) => !r._discontinued);
  const topClerk = activeRows[0] || tableRows[0];

  return {
    id: reportType,
    title: 'Sales by Clerk & Performance Leaderboard',
    category: 'CLERK',
    periodText: `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)}`,
    generatedAt: formatDateTimeAU(new Date()),
    kpis: [
      {
        label: 'Total Clerk Sales',
        value: money(totalRevenue),
        subtext: `${rawRows.length} cashiers active in period`,
      },
      {
        label: 'Transactions Served',
        value: totalTxns.toLocaleString('en-AU'),
        subtext: `${Math.round(totalItems).toLocaleString('en-AU')} total units scanned`,
      },
      {
        label: 'Store Avg Basket',
        value: money(totalTxns > 0 ? totalRevenue / totalTxns : 0),
        subtext: `${totalTxns > 0 ? (totalItems / totalTxns).toFixed(2) : '0.00'} items / receipt`,
      },
      {
        label: 'Top Cashier',
        value: topClerk ? topClerk._clerkName : '—',
        subtext: topClerk ? `${topClerk['Total Sales']} (${topClerk['Share of Sales']})` : 'No sales in range',
      },
    ],
    chartData: (activeRows.length > 0 ? activeRows : tableRows).slice(0, 12).map((r) => ({
      label: r._clerkName,
      value: r._rawSales,
    })),
    chartType: 'bar' as const,
    tableHeaders: [
      'Clerk / Cashier',
      'Status',
      'Transactions Served',
      'Items Sold',
      'Total Sales',
      'Share of Sales',
      'Avg Basket Value',
      'Items per Txn',
      'Discounts Given',
      'Voids / Refunds',
    ],
    tableRows,
    clerkData: {
      totalRevenue,
      totalTransactions: totalTxns,
      totalItems,
      clerks: tableRows,
    },
    isLive: true,
  };
}

/**
 * 2. Clerk Shift Cash Declaration & Variance Report (Historical daily rows + Integrity stats)
 *    - Shift End Time: CashDeclaration.Date
 *    - Shift Start Time: Matching Float Entry (TransactionTypeID = 15) via OUTER APPLY within -36h,
 *      falling back to CashDeclaration.DateFrom, then CashDeclaration.Date.
 *    - Tender Totals & Variances: Aggregated from CashDeclarationAmount by TypeID & [Index].
 */
async function buildCashDeclarationReport(
  req: Request,
  activePool: sql.ConnectionPool,
  schema: Awaited<ReturnType<typeof loadCommonSchema>>,
  startDate: string,
  endDate: string,
  reportType: string
) {
  const cdCols = await getTableColumns(activePool, 'CashDeclaration');
  if (cdCols.size === 0) {
    return {
      id: reportType,
      title: 'Clerk Shift Cash Declaration & Variance',
      category: reportType === 'cash_declaration' ? 'FINANCIAL' : 'CLERK',
      periodText: `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)}`,
      generatedAt: formatDateTimeAU(new Date()),
      kpis: [
        { label: 'Declarations Found', value: 0, subtext: 'CashDeclaration table not present in DB' },
      ],
      chartData: [],
      chartType: 'bar' as const,
      tableHeaders: [
        'Shift Date / Time',
        'Clerk / Cashier',
        'Register',
        'Opening Float',
        'Counted Cash',
        'Expected Cash',
        'Cash Variance',
        'Variance Status',
        'Shift Duration',
      ],
      tableRows: [],
      isLive: true,
    };
  }

  const cdaCols = await getTableColumns(activePool, 'CashDeclarationAmount');

  const cdIdCol = pickColumn(cdCols, ['ID', 'CashDeclarationID', 'DeclarationID']) || 'ID';
  const cdDateCol =
    pickColumn(cdCols, ['Date', 'DeclarationDate', 'EndDate', 'DateTime', 'TransDate', 'ShiftDate']) ||
    'Date';
  const cdStartCol = pickColumn(cdCols, ['DateFrom', 'StartDate', 'ShiftStart', 'FloatDate', 'OpenDate']);
  const cdClerkCol = pickColumn(cdCols, ['ClerkID', 'Clerk', 'CashierID', 'UserID']);
  const cdClerkNameCol = pickColumn(cdCols, ['ClerkName', 'CashierName']);
  const cdPosCol = pickColumn(cdCols, ['POS', 'POSTerminalID', 'TerminalID', 'Terminal', 'Register']);
  const cdAuditCol = pickColumn(cdCols, ['Audit', 'AuditNo', 'ShiftNo', 'ShiftID']);
  const cdNotesCol = pickColumn(cdCols, ['Notes', 'Comment', 'Comments', 'Reason']);

  const cdaDeclIdCol =
    pickColumn(cdaCols, ['CashDeclarationID', 'DeclarationID', 'ID']) || 'CashDeclarationID';
  const cdaTypeCol =
    pickColumn(cdaCols, ['CashDeclarationAmountTypeID', 'AmountTypeID', 'TypeID']) ||
    'CashDeclarationAmountTypeID';
  const cdaIndexCol = pickColumn(cdaCols, ['Index', 'TenderIndex']) || 'Index';
  const cdaAmtCol = pickColumn(cdaCols, ['Amount', 'Value']) || 'Amount';

  const txConsCol = pickColumn(schema.txCols, ['Cons', 'ReceiptNo', 'ReceiptNumber']);

  const hasClerkTable = schema.clerkCols.size > 0;
  const hasPosTable = schema.posCols.size > 0 && Boolean(cdPosCol);
  const hasTxTables = schema.txCols.size > 0 && schema.lineCols.size > 0;
  const hasCdaTable = cdaCols.size > 0;

  const clerkParam = String(req.query.clerk || req.query.clerkId || '').trim();
  const terminalParam = String(req.query.terminal || '').trim();

  const clerkJoin =
    hasClerkTable && cdClerkCol
      ? `LEFT JOIN [Clerk] c ON c.[${schema.cIdCol}] = cd.[${cdClerkCol}]`
      : '';
  const posJoin = hasPosTable
    ? `LEFT JOIN [POSTerminals] pt ON pt.[${schema.pIdCol}] = cd.[${cdPosCol}]`
    : '';

  const cdaOuterApply = hasCdaTable
    ? `
      OUTER APPLY (
        SELECT
          SUM(CASE WHEN cda.[${cdaTypeCol}] = 23 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) END) AS cdaOpeningFloat,
          SUM(CASE WHEN cda.[${cdaTypeCol}] = 1 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaCountedCash,
          SUM(CASE WHEN cda.[${cdaTypeCol}] = 2 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaExpectedCash,
          SUM(CASE WHEN cda.[${cdaTypeCol}] = 1 AND cda.[${cdaIndexCol}] = 2 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaCountedEftpos,
          SUM(CASE WHEN cda.[${cdaTypeCol}] = 2 AND cda.[${cdaIndexCol}] = 2 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaExpectedEftpos,
          SUM(CASE WHEN cda.[${cdaTypeCol}] = 6 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaRoundingAmount
        FROM [CashDeclarationAmount] cda
        WHERE cda.[${cdaDeclIdCol}] = cd.[${cdIdCol}]
      ) cda
    `
    : '';

  const buildCdQuery = (topCount: number, withDateFilter: boolean) => {
    const request = activePool.request();
    const whereParts: string[] = [];

    if (withDateFilter) {
      request.input('sDate', sql.Date, startDate);
      request.input('eDate', sql.Date, endDate);
      whereParts.push(
        `cd.[${cdDateCol}] >= CAST(@sDate AS DATETIME) AND cd.[${cdDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))`
      );
    }
    if (terminalParam && cdPosCol) {
      request.input('termFilter', sql.NVarChar(64), terminalParam);
      whereParts.push(`CAST(ISNULL(cd.[${cdPosCol}], '') AS NVARCHAR(64)) = @termFilter`);
    }
    if (clerkParam && cdClerkCol && /^\d+$/.test(clerkParam)) {
      request.input('clerkFilter', sql.Int, Number(clerkParam));
      whereParts.push(`cd.[${cdClerkCol}] = @clerkFilter`);
    }

    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const query = `
      SELECT TOP ${topCount}
        cd.[${cdIdCol}] AS declarationId,
        CONVERT(VARCHAR(23), cd.[${cdDateCol}], 121) AS declWallClock,
        ${cdStartCol ? `CONVERT(VARCHAR(23), cd.[${cdStartCol}], 121)` : 'NULL'} AS dateFromWallClock,
        ${cdClerkCol ? `ISNULL(cd.[${cdClerkCol}], 0)` : '0'} AS rawClerkId,
        ${hasClerkTable && cdClerkCol ? `LTRIM(RTRIM(CAST(ISNULL(c.[${schema.cNameCol}], '') AS NVARCHAR(255))))` : `''`} AS joinedClerkName,
        ${cdClerkNameCol ? `LTRIM(RTRIM(CAST(ISNULL(cd.[${cdClerkNameCol}], '') AS NVARCHAR(255))))` : `''`} AS directClerkName,
        ${hasClerkTable && cdClerkCol && schema.cDiscCol ? `ISNULL(c.[${schema.cDiscCol}], 0)` : '0'} AS clerkDiscontinued,
        ${cdPosCol ? `ISNULL(cd.[${cdPosCol}], 1)` : '1'} AS posNum,
        ${hasPosTable ? `LTRIM(RTRIM(CAST(ISNULL(pt.[${schema.pNameCol}], '') AS NVARCHAR(128))))` : `''`} AS posName,
        ${cdAuditCol ? `cd.[${cdAuditCol}]` : 'NULL'} AS auditNo,
        ${cdNotesCol ? `CAST(ISNULL(cd.[${cdNotesCol}], '') AS NVARCHAR(500))` : `''`} AS notes,
        ${hasCdaTable ? 'cda.cdaOpeningFloat' : 'NULL'} AS cdaOpeningFloat,
        ${hasCdaTable ? 'ISNULL(cda.cdaCountedCash, 0)' : '0'} AS countedCash,
        ${hasCdaTable ? 'ISNULL(cda.cdaExpectedCash, 0)' : '0'} AS expectedCash,
        ${hasCdaTable ? 'ISNULL(cda.cdaCountedEftpos, 0)' : '0'} AS countedEftpos,
        ${hasCdaTable ? 'ISNULL(cda.cdaExpectedEftpos, 0)' : '0'} AS expectedEftpos,
        ${hasCdaTable ? 'ISNULL(cda.cdaRoundingAmount, 0)' : '0'} AS roundingAmount
      FROM [CashDeclaration] cd
      ${clerkJoin}
      ${posJoin}
      ${cdaOuterApply}
      ${whereSql}
      ORDER BY cd.[${cdDateCol}] DESC, cd.[${cdIdCol}] DESC
    `;

    return request.query(query);
  };

  let cdRes = await buildCdQuery(500, true);
  let rawDeclarations = cdRes.recordset || [];
  let usedRecentFallback = false;

  // Fallback to TOP 50 recent declarations if selected date range returned 0 rows
  if (rawDeclarations.length === 0) {
    cdRes = await buildCdQuery(50, false);
    rawDeclarations = cdRes.recordset || [];
    usedRecentFallback = rawDeclarations.length > 0;
  }

  // Compute declaration date bounds to bulk-fetch Float Entries (TransactionTypeID = 15) in ONE query
  const declTimestamps = rawDeclarations
    .map((d: any) => ({
      wallClock: parseWallClockDateParts(d.declWallClock)?.wallClock || '',
      ms: wallClockToMs(d.declWallClock),
      ymd: parseWallClockDateParts(d.declWallClock)?.ymd || '',
    }))
    .filter((x) => x.ms !== null && x.wallClock);

  const clerkDepartmentStatsResolved: Record<string, { best?: string; less?: string }> = {};
  let effectiveStartWindow = startDate;
  let effectiveEndWindow = endDate;
  if (declTimestamps.length > 0) {
    const sortedWalls = [...declTimestamps].sort((a, b) => (a.ms || 0) - (b.ms || 0));
    const sortedYmds = declTimestamps.map((x) => x.ymd).filter(Boolean).sort();
    if (sortedYmds.length > 0) {
      effectiveStartWindow = sortedYmds[0];
      effectiveEndWindow = sortedYmds[sortedYmds.length - 1];
    }
    const minWall = sortedWalls[0].wallClock;
    const maxWall = sortedWalls[sortedWalls.length - 1].wallClock;

    interface FloatEntryRow {
      floatReceiptNo: string | number | null;
      floatWallClock: string;
      floatMs: number;
      floatAmount: number;
      clerkId: number;
      posNum: number;
    }

    const fetchFloatEntries = async (): Promise<FloatEntryRow[]> => {
      if (!hasTxTables) return [];
      try {
        const feRes = await activePool
          .request()
          .input('minDeclWall', sql.VarChar(30), minWall)
          .input('maxDeclWall', sql.VarChar(30), maxWall)
          .query(`
            SELECT
              ${txConsCol ? `t.[${txConsCol}]` : `t.[${schema.txIdCol}]`} AS floatReceiptNo,
              CONVERT(VARCHAR(23), t.[${schema.txDateCol}], 121) AS floatWallClock,
              CAST(ISNULL(tl.[${schema.lAmtCol}], 0) AS FLOAT) AS floatAmount,
              ${schema.lClerkCol ? `ISNULL(tl.[${schema.lClerkCol}], 0)` : '0'} AS clerkId,
              ${schema.txPosCol ? `ISNULL(t.[${schema.txPosCol}], 1)` : '1'} AS posNum
            FROM [Transactions] t
            INNER JOIN [TransactionsLine] tl ON tl.[${schema.lTxCol}] = t.[${schema.txIdCol}]
            WHERE t.[${schema.txDateCol}] >= DATEADD(hour, -36, CAST(@minDeclWall AS DATETIME))
              AND t.[${schema.txDateCol}] <= CAST(@maxDeclWall AS DATETIME)
              AND tl.[${schema.lTypeCol}] = 15
            ORDER BY t.[${schema.txDateCol}] DESC
          `);
        return (feRes.recordset || [])
          .map((fe: any) => {
            const parts = parseWallClockDateParts(fe.floatWallClock);
            const ms = parts ? wallClockToMs(parts.wallClock) : null;
            if (!parts || ms === null) return null;
            return {
              floatReceiptNo: fe.floatReceiptNo ?? null,
              floatWallClock: parts.wallClock,
              floatMs: ms,
              floatAmount: Number(fe.floatAmount || 0),
              clerkId: Number(fe.clerkId || 0),
              posNum: Number(fe.posNum || 1),
            };
          })
          .filter(Boolean) as FloatEntryRow[];
      } catch {
        return [];
      }
    };

    const fetchDeptStats = async (): Promise<Record<string, { best?: string; less?: string }>> => {
      const stats: Record<string, { best?: string; less?: string }> = {};
      if (schema.deptCols.size === 0 || (!schema.lDeptCol && !schema.sDeptCol)) return stats;
      try {
        const clerkIdExpr = getClerkIdExpr(
          schema.lineCols,
          schema.txCols,
          schema.lClerkCol,
          schema.txClerkCol
        );
        const deptJoinExpr =
          schema.lDeptCol && schema.sDeptCol
            ? `COALESCE(l.[${schema.lDeptCol}], si.[${schema.sDeptCol}])`
            : schema.lDeptCol
              ? `l.[${schema.lDeptCol}]`
              : `si.[${schema.sDeptCol}]`;

        const deptRes = await activePool
          .request()
          .input('sDate', sql.Date, effectiveStartWindow)
          .input('eDate', sql.Date, effectiveEndWindow)
          .query(`
            SELECT
              ${clerkIdExpr} AS clerkId,
              ISNULL(d.[${schema.dNameCol}], 'General') AS deptName,
              ISNULL(SUM(ISNULL(l.[${schema.lAmtCol}], 0)), 0) AS amt
            FROM [Transactions] t
            INNER JOIN [TransactionsLine] l ON l.[${schema.lTxCol}] = t.[${schema.txIdCol}]
            LEFT JOIN [StockItems] si ON si.[${schema.sIdCol}] = l.[${schema.lStockCol}]
            LEFT JOIN [Departments] d ON d.[${schema.dIdCol}] = ${deptJoinExpr}
            WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME)
              AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
              AND l.[${schema.lTypeCol}] IN (6, 34, 7)
            GROUP BY ${clerkIdExpr}, ISNULL(d.[${schema.dNameCol}], 'General')
            ORDER BY clerkId, amt DESC
          `);

        const byClerk = new Map<string, Array<{ dept: string; amt: number }>>();
        for (const r of deptRes.recordset || []) {
          const cid = String(r.clerkId || '0');
          const arr = byClerk.get(cid) || [];
          arr.push({ dept: String(r.deptName || 'General'), amt: Number(r.amt || 0) });
          byClerk.set(cid, arr);
        }
        byClerk.forEach((arr, cid) => {
          arr.sort((a, b) => b.amt - a.amt);
          if (arr.length > 0) {
            stats[cid] = {
              best: arr[0].dept,
              less: arr[arr.length - 1].dept,
            };
          }
        });
      } catch {
        // Optional dept stats
      }
      return stats;
    };

    const [floatEntries, clerkDepartmentStatsLoaded] = await Promise.all([
      fetchFloatEntries(),
      fetchDeptStats(),
    ]);

    // Match each CashDeclaration row with its Float Entry inside [-36h, declDate]
    const THIRTY_SIX_HOURS_MS = 36 * 60 * 60 * 1000;
    for (const decl of rawDeclarations) {
      const declMs = wallClockToMs(decl.declWallClock);
      if (declMs === null || floatEntries.length === 0) continue;
      const declClerk = Number(decl.rawClerkId || 0);
      const declPos = Number(decl.posNum || 1);

      let bestExact: FloatEntryRow | null = null;
      let bestPosFallback: FloatEntryRow | null = null;

      // floatEntries is already sorted by t.Date DESC
      for (const fe of floatEntries) {
        if (fe.floatMs > declMs) continue;
        if (fe.floatMs < declMs - THIRTY_SIX_HOURS_MS) break;
        if (declClerk > 0 && fe.clerkId === declClerk) {
          bestExact = fe;
          break;
        }
        if (!bestPosFallback && fe.posNum === declPos) {
          bestPosFallback = fe;
        }
      }

      const matched = bestExact || bestPosFallback;
      if (matched) {
        decl.floatReceiptNo = matched.floatReceiptNo;
        decl.floatWallClock = matched.floatWallClock;
        decl.feFloatAmount = matched.floatAmount;
      }
    }

    Object.assign(clerkDepartmentStatsResolved, clerkDepartmentStatsLoaded);
  }


  const clerkDepartmentStats = clerkDepartmentStatsResolved;

  let tableRows = rawDeclarations.map((r: any) => {
    const declId = Number(r.declarationId);
    const declParts = parseWallClockDateParts(r.declWallClock);
    const declWallClock = declParts?.wallClock || '';
    const declDateIso = declParts?.ymd || '';

    // Shift Start fallback chain: fe.floatDate -> cd.DateFrom -> cd.Date
    const startParts =
      parseWallClockDateParts(r.floatWallClock) ||
      parseWallClockDateParts(r.dateFromWallClock) ||
      declParts;
    const effectiveStartWallClock = startParts?.wallClock || declWallClock;
    const startDateIso = startParts?.ymd || declDateIso;

    const posNum = Number(r.posNum || 1);
    const rawClerkId = Number(r.rawClerkId || 0);
    const resolvedClerkName =
      String(r.joinedClerkName || '').trim() ||
      String(r.directClerkName || '').trim() ||
      (rawClerkId > 0 ? `Clerk #${rawClerkId}` : 'Register Cashier');

    // Opening Float priority: fe.floatAmount first, else TypeID=23 Index=1, else 225.0 fallback
    const feFloatAmt =
      r.feFloatAmount !== null && r.feFloatAmount !== undefined
        ? Number(r.feFloatAmount)
        : null;
    const cdaFloatAmt =
      r.cdaOpeningFloat !== null && r.cdaOpeningFloat !== undefined
        ? Number(r.cdaOpeningFloat)
        : null;

    const openingFloat =
      Math.round(
        (feFloatAmt !== null && feFloatAmt > 0
          ? feFloatAmt
          : cdaFloatAmt !== null && cdaFloatAmt > 0
            ? cdaFloatAmt
            : feFloatAmt !== null
              ? feFloatAmt
              : cdaFloatAmt !== null
                ? cdaFloatAmt
                : 225.0) * 100
      ) / 100;

    const netCountedCash = Math.round(Number(r.countedCash || 0) * 100) / 100;
    const netExpectedCash = Math.round(Number(r.expectedCash || 0) * 100) / 100;
    const closingCashInTill = Math.round((netCountedCash + openingFloat) * 100) / 100;
    const expectedCashInTill = Math.round((netExpectedCash + openingFloat) * 100) / 100;
    const countedEftpos = Math.round(Number(r.countedEftpos || 0) * 100) / 100;
    const expectedEftpos = Math.round(Number(r.expectedEftpos || 0) * 100) / 100;
    const cashVariance = Math.round((netCountedCash - netExpectedCash) * 100) / 100;

    // IdealPOS CashDeclarationAmount TypeID=2 Index=1 (Expected Cash) already excludes Opening Float and includes GST
    const effectiveEftpos = expectedEftpos !== 0 ? expectedEftpos : countedEftpos;
    const totalShiftGross =
      Math.round((netExpectedCash + effectiveEftpos) * 100) / 100;

    let varianceStatus: 'BALANCED' | 'OVER' | 'SHORT' = 'BALANCED';
    if (Math.abs(cashVariance) >= 0.01) {
      varianceStatus = cashVariance > 0 ? 'OVER' : 'SHORT';
    }

    const startMs = wallClockToMs(effectiveStartWallClock);
    const endMs = wallClockToMs(declWallClock);
    const diffMs = startMs !== null && endMs !== null ? Math.max(0, endMs - startMs) : 0;
    const diffMinutes = Math.max(1, Math.round(diffMs / 60000));

    const dateMismatch = Boolean(startDateIso && declDateIso && startDateIso !== declDateIso);
    const registerLabel = String(r.posName || '').trim() || `POS #${posNum}`;
    const discontinued = Boolean(r.clerkDiscontinued);
    const floatReceiptNo = r.floatReceiptNo ?? null;

    const floatTimeLabel = effectiveStartWallClock
      ? `${formatWallClockAU(effectiveStartWallClock)}${floatReceiptNo ? ` (FE #${floatReceiptNo})` : ''}`
      : '—';

    return {
      'Shift Date / Time': formatWallClockAU(declWallClock) || formatWallClockDateOnlyAU(declDateIso),
      'Clerk / Cashier': resolvedClerkName,
      Register: registerLabel,
      'Opening Float': money(openingFloat),
      'Counted Cash': money(closingCashInTill),
      'Counted / Declared': money(closingCashInTill),
      'Expected Cash': money(expectedCashInTill),
      'Net Cash (ex Float)': money(netCountedCash),
      'Expected Net Cash': money(netExpectedCash),
      'Cash Variance': signedMoney(cashVariance),
      'Variance Status': varianceStatus,
      'EFTPOS Total': money(effectiveEftpos),
      'Total Shift Gross': money(totalShiftGross),
      'Shift Duration': formatDurationMinutes(diffMinutes),
      'Shift Start (Float)': floatTimeLabel,
      'Declaration ID': `#${declId}`,
      'Audit Notes': String(r.notes || '').trim() || '—',
      _declarationId: declId,
      _clerkId: rawClerkId,
      _clerkName: resolvedClerkName,
      _discontinued: discontinued,
      _rawVariance: cashVariance,
      _rawCountedCash: closingCashInTill,
      _rawExpectedCash: expectedCashInTill,
      _rawNetCountedCash: netCountedCash,
      _rawNetExpectedCash: netExpectedCash,
      _rawOpeningFloat: openingFloat,
      _diffMinutes: diffMinutes,
      _dateMismatch: dateMismatch,
      _floatDateStr: startDateIso ? formatWallClockDateOnlyAU(startDateIso) : '',
      _declDateStr: declDateIso ? formatWallClockDateOnlyAU(declDateIso) : '',
      _shiftDateIso: declDateIso,
      _floatReceiptNo: floatReceiptNo,
    };
  });

  if (clerkParam && !/^\d+$/.test(clerkParam)) {
    tableRows = tableRows.filter(
      (row) => row._clerkName.toLowerCase() === clerkParam.toLowerCase()
    );
  }

  const totalCounted = tableRows.reduce((s, r) => s + r._rawCountedCash, 0);
  const totalExpected = tableRows.reduce((s, r) => s + r._rawExpectedCash, 0);
  const netVariance = tableRows.reduce((s, r) => s + r._rawVariance, 0);
  const balancedCount = tableRows.filter((r) => Math.abs(r._rawVariance) < 0.01).length;
  const balancedPct = tableRows.length > 0 ? Math.round((balancedCount / tableRows.length) * 100) : 100;

  return {
    id: reportType,
    title:
      reportType === 'cash_declaration'
        ? 'Cash Declaration (End of Shift)'
        : 'Clerk Shift Cash Declaration & Variance',
    category: reportType === 'cash_declaration' ? 'FINANCIAL' : 'CLERK',
    periodText: usedRecentFallback
      ? `Latest ${tableRows.length} Shifts (No declarations in ${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)})`
      : `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)}`,
    generatedAt: formatDateTimeAU(new Date()),
    kpis: [
      {
        label: 'Shift Declarations',
        value: tableRows.length,
        subtext: `${balancedPct}% balanced (< $0.01)`,
      },
      {
        label: 'Total Counted Cash',
        value: money(totalCounted),
        subtext: 'Closing till cash declared (inc. float)',
      },
      {
        label: 'Total Expected Cash',
        value: money(totalExpected),
        subtext: 'Expected drawer target (float + cash sales)',
      },
      {
        label: 'Net Cash Variance',
        value: signedMoney(netVariance),
        subtext:
          Math.abs(netVariance) < 0.01
            ? 'Balanced across period'
            : netVariance > 0
              ? 'Net surplus'
              : 'Net shortage',
      },
    ],
    chartData: tableRows
      .slice(0, 16)
      .reverse()
      .map((r) => ({
        label: `${r._declDateStr || r['Shift Date / Time']} (${r._clerkName.split(' ')[0]})`,
        value: r._rawVariance,
      })),
    chartType: 'bar' as const,
    tableHeaders: [
      'Shift Date / Time',
      'Clerk / Cashier',
      'Register',
      'Opening Float',
      'Counted Cash',
      'Expected Cash',
      'Net Cash (ex Float)',
      'Expected Net Cash',
      'Cash Variance',
      'Variance Status',
      'EFTPOS Total',
      'Total Shift Gross',
      'Shift Duration',
      'Shift Start (Float)',
      'Declaration ID',
      'Audit Notes',
    ],
    tableRows,
    clerkDepartmentStats,
    isLive: true,
  };
}

/**
 * 3. Clerk Shift & Hourly Activity Report
 */
async function buildClerkHourlyShiftsReport(
  req: Request,
  activePool: sql.ConnectionPool,
  schema: Awaited<ReturnType<typeof loadCommonSchema>>,
  startDate: string,
  endDate: string,
  reportType: string
) {
  const hasTransactionType = schema.ttCols.size > 0 && schema.lineCols.has(schema.lTypeCol);
  const hasClerkTable = schema.clerkCols.size > 0;
  const hasPosTable = schema.posCols.size > 0 && Boolean(schema.txPosCol);
  const clerkIdExpr = getClerkIdExpr(
    schema.lineCols,
    schema.txCols,
    schema.lClerkCol,
    schema.txClerkCol
  );
  const clerkNameExpr = getClerkNameSql(schema.cNameCol, clerkIdExpr, hasClerkTable);
  const voidFilter = schema.txVoidCol ? `AND ISNULL(t.[${schema.txVoidCol}], 0) = 0` : '';
  const lineGrossExpr = `ISNULL(l.[${schema.lAmtCol}], 0)`;

  const request = activePool
    .request()
    .input('sDate', sql.Date, startDate)
    .input('eDate', sql.Date, endDate);

  const extraFilter = buildFilterClauses(req, schema, request, clerkIdExpr);

  const query = `
    SELECT TOP 500
      CONVERT(VARCHAR(10), CAST(t.[${schema.txDateCol}] AS DATE), 23) AS tradingDate,
      DATEPART(hour, t.[${schema.txDateCol}]) AS hr,
      ${clerkIdExpr} AS clerkId,
      ${clerkNameExpr} AS clerkName,
      ${hasClerkTable && schema.cDiscCol ? `MAX(CAST(ISNULL(c.[${schema.cDiscCol}], 0) AS INT))` : '0'} AS discontinued,
      ${schema.txPosCol ? `ISNULL(t.[${schema.txPosCol}], 1)` : '1'} AS posNum,
      ${hasPosTable ? `MAX(LTRIM(RTRIM(CAST(ISNULL(pt.[${schema.pNameCol}], '') AS NVARCHAR(128)))))` : `''`} AS posName,
      COUNT(DISTINCT t.[${schema.txIdCol}]) AS txns,
      ISNULL(SUM(${
        hasTransactionType
          ? `CASE WHEN tt.[Code] IN ('SI', 'RSI') THEN ISNULL(l.[${schema.lQtyCol}], 0) ELSE 0 END`
          : `ISNULL(l.[${schema.lQtyCol}], 0)`
      }), 0) AS itemsSold,
      ISNULL(SUM(${
        hasTransactionType
          ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'DIS') THEN ${lineGrossExpr} ELSE 0 END`
          : lineGrossExpr
      }), 0) AS sales
    FROM [Transactions] t
    INNER JOIN [TransactionsLine] l ON l.[${schema.lTxCol}] = t.[${schema.txIdCol}]
    ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${schema.lTypeCol}]` : ''}
    ${hasClerkTable ? `LEFT JOIN [Clerk] c ON c.[${schema.cIdCol}] = ${clerkIdExpr}` : ''}
    ${hasPosTable ? `LEFT JOIN [POSTerminals] pt ON pt.[${schema.pIdCol}] = t.[${schema.txPosCol}]` : ''}
    WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
      ${voidFilter}
      ${hasTransactionType ? `AND tt.[Code] IN ('SI', 'RSI', 'DIS')` : ''}
      ${extraFilter}
    GROUP BY
      CONVERT(VARCHAR(10), CAST(t.[${schema.txDateCol}] AS DATE), 23),
      DATEPART(hour, t.[${schema.txDateCol}]),
      ${clerkIdExpr},
      ${clerkNameExpr}
      ${schema.txPosCol ? `, ISNULL(t.[${schema.txPosCol}], 1)` : ''}
    ORDER BY tradingDate DESC, hr ASC, sales DESC
  `;

  const result = await request.query(query);
  const rawRows = result.recordset || [];

  const tableRows = rawRows.map((r: any) => {
    const clerkId = Number(r.clerkId || 0);
    const clerkName = String(r.clerkName || (clerkId > 0 ? `Clerk #${clerkId}` : 'Unassigned Clerk')).trim();
    const hr = Number(r.hr || 0);
    const nextHr = (hr + 1) % 24;
    const hourWindow = `${String(hr).padStart(2, '0')}:00 - ${String(nextHr).padStart(2, '0')}:00`;
    const txns = Number(r.txns || 0);
    const items = Math.round(Number(r.itemsSold || 0) * 100) / 100;
    const sales = Math.round(Number(r.sales || 0) * 100) / 100;
    const avgBasket = txns > 0 ? sales / txns : 0;
    const itemsPerTxn = txns > 0 ? items / txns : 0;
    const registerLabel = String(r.posName || '').trim() || `POS #${r.posNum || 1}`;
    const discontinued = Boolean(r.discontinued);

    return {
      'Shift Date': formatDateOnlyAU(r.tradingDate),
      'Clerk / Cashier': clerkName,
      'Hour Window': hourWindow,
      Register: registerLabel,
      'Transactions Served': txns,
      'Items Sold': items,
      'Hourly Sales': money(sales),
      'Avg Basket Value': money(avgBasket),
      'Items per Txn': itemsPerTxn.toFixed(2),
      _clerkId: clerkId,
      _clerkName: clerkName,
      _discontinued: discontinued,
      _shiftDateIso: String(r.tradingDate),
      _rawSales: sales,
    };
  });

  const totalSales = rawRows.reduce((s: number, r: any) => s + Number(r.sales || 0), 0);
  const totalTxns = rawRows.reduce((s: number, r: any) => s + Number(r.txns || 0), 0);

  // Aggregate hourly totals by hour window for chart
  const hourAgg = new Map<string, number>();
  tableRows.forEach((r) => {
    hourAgg.set(r['Hour Window'], (hourAgg.get(r['Hour Window']) || 0) + r._rawSales);
  });

  // Top clerk by hourly throughput
  const clerkAgg = new Map<string, number>();
  tableRows.forEach((r) => {
    clerkAgg.set(r._clerkName, (clerkAgg.get(r._clerkName) || 0) + r._rawSales);
  });
  const topClerkEntry = Array.from(clerkAgg.entries()).sort((a, b) => b[1] - a[1])[0];
  const peakHourEntry = Array.from(hourAgg.entries()).sort((a, b) => b[1] - a[1])[0];

  return {
    id: reportType,
    title: 'Clerk Shift & Hourly Activity',
    category: 'CLERK',
    periodText: `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)}`,
    generatedAt: formatDateTimeAU(new Date()),
    kpis: [
      { label: 'Active Clerk-Hours', value: tableRows.length, subtext: 'Recorded hourly clerk windows' },
      { label: 'Hourly Revenue Total', value: money(totalSales), subtext: `${totalTxns} transactions` },
      {
        label: 'Peak Hour Window',
        value: peakHourEntry ? peakHourEntry[0] : '—',
        subtext: peakHourEntry ? money(peakHourEntry[1]) : 'No activity',
      },
      {
        label: 'Highest Throughput Clerk',
        value: topClerkEntry ? topClerkEntry[0] : '—',
        subtext: topClerkEntry ? money(topClerkEntry[1]) : 'No activity',
      },
    ],
    chartData: Array.from(hourAgg.entries()).map(([label, val]) => ({
      label,
      value: Math.round(val * 100) / 100,
    })),
    chartType: 'bar' as const,
    tableHeaders: [
      'Shift Date',
      'Clerk / Cashier',
      'Hour Window',
      'Register',
      'Transactions Served',
      'Items Sold',
      'Hourly Sales',
      'Avg Basket Value',
      'Items per Txn',
    ],
    tableRows,
    isLive: true,
  };
}

/**
 * 4. Standard Sales & Financial Reports (daily_sales, department_sales, product_sales, tender_summary, tax_gst, etc.)
 */
async function buildGeneralPosReport(
  req: Request,
  activePool: sql.ConnectionPool,
  schema: Awaited<ReturnType<typeof loadCommonSchema>>,
  startDate: string,
  endDate: string,
  reportType: string
) {
  const hasTransactionType = schema.ttCols.size > 0 && schema.lineCols.has(schema.lTypeCol);
  const hasLookup = schema.lookupCols.size > 0 && Boolean(schema.lLookupCol);
  const voidFilter = schema.txVoidCol ? `AND ISNULL(t.[${schema.txVoidCol}], 0) = 0` : '';
  const lineGrossExpr = `ISNULL(l.[${schema.lAmtCol}], 0)`;
  const lineVatExpr = schema.lVatCol ? `ISNULL(l.[${schema.lVatCol}], 0)` : '0';

  if (reportType === 'department_sales' && schema.deptCols.size > 0) {
    const deptJoinExpr =
      schema.lDeptCol && schema.sDeptCol
        ? `COALESCE(l.[${schema.lDeptCol}], si.[${schema.sDeptCol}])`
        : schema.lDeptCol
          ? `l.[${schema.lDeptCol}]`
          : `si.[${schema.sDeptCol}]`;

    const res = await activePool
      .request()
      .input('sDate', sql.Date, startDate)
      .input('eDate', sql.Date, endDate)
      .query(`
        SELECT
          ISNULL(d.[${schema.dNameCol}], 'General') AS departmentName,
          COUNT(DISTINCT t.[${schema.txIdCol}]) AS txns,
          ISNULL(SUM(ISNULL(l.[${schema.lQtyCol}], 0)), 0) AS qty,
          ISNULL(SUM(${lineGrossExpr}), 0) AS revenue,
          ISNULL(SUM(${lineVatExpr}), 0) AS gst
        FROM [TransactionsLine] l
        INNER JOIN [Transactions] t ON t.[${schema.txIdCol}] = l.[${schema.lTxCol}]
        ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${schema.lTypeCol}]` : ''}
        LEFT JOIN [StockItems] si ON si.[${schema.sIdCol}] = l.[${schema.lStockCol}]
        LEFT JOIN [Departments] d ON d.[${schema.dIdCol}] = ${deptJoinExpr}
        WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
          ${voidFilter}
          ${hasTransactionType ? `AND tt.[Code] IN ('SI', 'RSI', 'DIS')` : ''}
        GROUP BY ISNULL(d.[${schema.dNameCol}], 'General')
        ORDER BY revenue DESC
      `);

    const rows = res.recordset || [];
    const totalRev = rows.reduce((s: number, r: any) => s + Number(r.revenue || 0), 0);
    const totalGst = rows.reduce((s: number, r: any) => s + Number(r.gst || 0), 0);
    return {
      id: reportType,
      title: 'Department Sales Breakdown',
      category: 'SALES',
      periodText: `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)}`,
      generatedAt: formatDateTimeAU(new Date()),
      kpis: [
        { label: 'Gross Revenue', value: money(totalRev) },
        { label: 'GST Collected', value: money(totalGst) },
        { label: 'Departments Active', value: rows.length },
        { label: 'Top Department', value: rows[0]?.departmentName || '—' },
      ],
      chartData: rows.slice(0, 12).map((r: any) => ({
        label: String(r.departmentName),
        value: Math.round(Number(r.revenue || 0) * 100) / 100,
      })),
      chartType: 'bar' as const,
      tableHeaders: ['Department', 'Transactions', 'Units Sold', 'Gross Sales', 'Share %', 'GST'],
      tableRows: rows.map((r: any) => {
        const rev = Number(r.revenue || 0);
        return {
          Department: String(r.departmentName),
          Transactions: Number(r.txns || 0),
          'Units Sold': Math.round(Number(r.qty || 0) * 100) / 100,
          'Gross Sales': money(rev),
          'Share %': totalRev > 0 ? `${((rev / totalRev) * 100).toFixed(1)}%` : '0.0%',
          GST: money(Number(r.gst || 0)),
        };
      }),
    };
  }

  if (reportType === 'tender_summary' && hasTransactionType && hasLookup) {
    const res = await activePool
      .request()
      .input('sDate', sql.Date, startDate)
      .input('eDate', sql.Date, endDate)
      .query(`
        SELECT
          ISNULL(lk.[Description], tt.[Code]) AS tenderName,
          COUNT(DISTINCT t.[${schema.txIdCol}]) AS txns,
          ISNULL(SUM(ABS(${lineGrossExpr})), 0) AS totalAmount
        FROM [TransactionsLine] l
        INNER JOIN [Transactions] t ON t.[${schema.txIdCol}] = l.[${schema.lTxCol}]
        INNER JOIN [TransactionType] tt ON tt.[ID] = l.[${schema.lTypeCol}]
        LEFT JOIN [TransactionsLineTextLookup] lk ON lk.[ID] = l.[${schema.lLookupCol}]
        WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
          AND tt.[Code] IN ('T1', 'T2', 'T3', 'T4', 'T5')
          ${voidFilter}
        GROUP BY ISNULL(lk.[Description], tt.[Code])
        ORDER BY totalAmount DESC
      `);
    const rows = res.recordset || [];
    const total = rows.reduce((s: number, r: any) => s + Number(r.totalAmount || 0), 0);
    return {
      id: reportType,
      title: 'Tender & Payment Breakdown',
      category: 'FINANCIAL',
      periodText: `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)}`,
      generatedAt: formatDateTimeAU(new Date()),
      kpis: [
        { label: 'Total Tendered', value: money(total) },
        { label: 'Payment Methods', value: rows.length },
      ],
      chartData: rows.map((r: any) => ({
        label: String(r.tenderName),
        value: Math.round(Number(r.totalAmount || 0) * 100) / 100,
      })),
      chartType: 'pie' as const,
      tableHeaders: ['Tender Method', 'Transactions', 'Total Amount', 'Share %'],
      tableRows: rows.map((r: any) => {
        const amt = Number(r.totalAmount || 0);
        return {
          'Tender Method': String(r.tenderName),
          Transactions: Number(r.txns || 0),
          'Total Amount': money(amt),
          'Share %': total > 0 ? `${((amt / total) * 100).toFixed(1)}%` : '0.0%',
        };
      }),
    };
  }

  // Default daily sales / summary SQL
  const dailyRes = schema.txTotalCol
    ? await activePool
        .request()
        .input('sDate', sql.Date, startDate)
        .input('eDate', sql.Date, endDate)
        .query(`
          SELECT
            CONVERT(VARCHAR(10), CAST(t.[${schema.txDateCol}] AS DATE), 23) AS tradingDate,
            COUNT(*) AS transactions,
            ISNULL(SUM(t.[${schema.txTotalCol}]), 0) AS revenue,
            0 AS gst
          FROM [Transactions] t
          WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
            ${voidFilter}
          GROUP BY CAST(t.[${schema.txDateCol}] AS DATE)
          ORDER BY tradingDate DESC
        `)
    : await activePool
        .request()
        .input('sDate', sql.Date, startDate)
        .input('eDate', sql.Date, endDate)
        .query(`
          WITH TxDay AS (
            SELECT
              t.[${schema.txIdCol}] AS txId,
              CAST(t.[${schema.txDateCol}] AS DATE) AS tradingDay,
              SUM(${
                hasTransactionType
                  ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'DIS') THEN ${lineGrossExpr} ELSE 0 END`
                  : lineGrossExpr
              }) AS revenue,
              SUM(${
                hasTransactionType && schema.lVatCol
                  ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'DIS') THEN ${lineVatExpr} ELSE 0 END`
                  : lineVatExpr
              }) AS gst
            FROM [Transactions] t
            INNER JOIN [TransactionsLine] l ON l.[${schema.lTxCol}] = t.[${schema.txIdCol}]
            ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${schema.lTypeCol}]` : ''}
            WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
              ${voidFilter}
            GROUP BY t.[${schema.txIdCol}], CAST(t.[${schema.txDateCol}] AS DATE)
            HAVING SUM(${hasTransactionType ? `CASE WHEN tt.[Code] IN ('SI', 'RSI') THEN 1 ELSE 0 END` : '1'}) > 0
          )
          SELECT
            CONVERT(VARCHAR(10), tradingDay, 23) AS tradingDate,
            COUNT(*) AS transactions,
            ISNULL(SUM(revenue), 0) AS revenue,
            ISNULL(SUM(gst), 0) AS gst
          FROM TxDay
          GROUP BY tradingDay
          ORDER BY tradingDate DESC
        `);

  const rows = dailyRes.recordset || [];
  const totalRev = rows.reduce((acc: number, r: any) => acc + Number(r.revenue || 0), 0);
  const totalGst = rows.reduce((acc: number, r: any) => acc + Number(r.gst || 0), 0);
  const totalTxns = rows.reduce((acc: number, r: any) => acc + Number(r.transactions || 0), 0);

  return {
    id: reportType,
    title: reportType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    category: String(req.query.category || 'SALES'),
    periodText: `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)}`,
    generatedAt: formatDateTimeAU(new Date()),
    kpis: [
      { label: 'Gross Revenue', value: money(totalRev) },
      { label: 'GST Collected', value: money(totalGst) },
      { label: 'Transactions', value: totalTxns },
      {
        label: 'Avg Basket',
        value: totalTxns > 0 ? money(totalRev / totalTxns) : '$0.00',
      },
    ],
    chartData: [...rows].reverse().map((r: any) => ({
      label: formatDateOnlyAU(r.tradingDate),
      value: Math.round(Number(r.revenue || 0) * 100) / 100,
    })),
    chartType: 'bar' as const,
    tableHeaders: ['Date', 'Transactions', 'Gross Sales', 'Avg Basket', 'GST'],
    tableRows: rows.map((r: any) => {
      const tx = Number(r.transactions || 0);
      const rev = Number(r.revenue || 0);
      return {
        Date: formatDateOnlyAU(r.tradingDate),
        Transactions: tx,
        'Gross Sales': money(rev),
        'Avg Basket': money(tx > 0 ? rev / tx : 0),
        GST: money(Number(r.gst || 0)),
      };
    }),
  };
}

/**
 * Main /api/pos/reports handler
 */
export async function handlePosReportsRequest(req: Request, res: Response) {
  const activePool = await getActivePool();
  const rawType = String(req.query.type || req.query.reportType || req.query.reportId || 'daily_sales');
  const reportType = REPORT_ALIASES[rawType] || rawType;
  const { startDate, endDate } = resolveReportPeriodRange(
    req.query.period,
    req.query.startDate,
    req.query.endDate
  );

  if (!activePool) {
    res.json({
      id: reportType,
      title: 'POS Report (Offline)',
      category: String(req.query.category || 'SALES'),
      periodText: `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)} (IdealPOS Tunnel Offline)`,
      generatedAt: formatDateTimeAU(new Date()),
      kpis: [{ label: 'Status', value: 'Offline' }],
      chartData: [],
      chartType: 'bar',
      tableHeaders: ['Status', 'Note'],
      tableRows: [{ Status: 'Offline', Note: 'Connect Cloudflare Tunnel & IdealPOS SQL first.' }],
    });
    return;
  }

  try {
    const schema = await loadCommonSchema(activePool);

    if (reportType === 'clerk_sales') {
      res.json(await buildClerkSalesReport(req, activePool, schema, startDate, endDate, reportType));
      return;
    }

    if (
      reportType === 'clerk_shift_cash_declaration' ||
      reportType === 'clerk_variance_performance' ||
      reportType === 'cash_declaration'
    ) {
      res.json(
        await buildCashDeclarationReport(req, activePool, schema, startDate, endDate, reportType)
      );
      return;
    }

    if (reportType === 'clerk_hourly_shifts') {
      res.json(
        await buildClerkHourlyShiftsReport(req, activePool, schema, startDate, endDate, reportType)
      );
      return;
    }

    res.json(await buildGeneralPosReport(req, activePool, schema, startDate, endDate, reportType));
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Report query failed' });
  }
}

/**
 * Full Cash Declaration Detail Endpoint (/api/cash-declarations/:id)
 *   - Uses OUTER APPLY Float Entry lookup ((tt.Code = 'FE' OR tl.TransactionTypeID = 15 OR tl.Text LIKE '%Float%'))
 *   - Uses CashDeclarationAmount aggregation for Opening Float, Cash, EFTPOS, Voucher, Rounding
 *   - Queries shift transactions strictly over [effectiveShiftStartWallClock, declWallClock] using raw SQL wall-clock strings
 *   - Includes Department Sales (TypeID IN (6, 34)), Discounts/Voids/Refunds (TypeID IN (5,7,12,13,27,34,35,53) excl. MISC),
 *     Hourly Velocity, and Previous 4 Shifts comparison.
 */
export async function handleCashDeclarationDetail(req: Request, res: Response) {
  const activePool = await getActivePool();
  if (!activePool) {
    res.json({ declaration: null, offlineCached: true });
    return;
  }

  try {
    const idNum = Number(req.params.id);
    if (!Number.isFinite(idNum)) {
      res.json({ declaration: null });
      return;
    }

    const schema = await loadCommonSchema(activePool);
    const cdCols = await getTableColumns(activePool, 'CashDeclaration');
    if (cdCols.size === 0) {
      res.json({ declaration: null });
      return;
    }

    const cdaCols = await getTableColumns(activePool, 'CashDeclarationAmount');

    const cdIdCol = pickColumn(cdCols, ['ID', 'CashDeclarationID', 'DeclarationID']) || 'ID';
    const cdDateCol =
      pickColumn(cdCols, ['Date', 'DeclarationDate', 'EndDate', 'DateTime', 'TransDate', 'ShiftDate']) ||
      'Date';
    const cdStartCol = pickColumn(cdCols, ['DateFrom', 'StartDate', 'ShiftStart', 'FloatDate', 'OpenDate']);
    const cdClerkCol = pickColumn(cdCols, ['ClerkID', 'Clerk', 'CashierID', 'UserID']);
    const cdClerkNameCol = pickColumn(cdCols, ['ClerkName', 'CashierName']);
    const cdPosCol = pickColumn(cdCols, ['POS', 'POSTerminalID', 'TerminalID', 'Terminal', 'Register']);
    const cdAuditCol = pickColumn(cdCols, ['Audit', 'AuditNo', 'ShiftNo', 'ShiftID']);
    const cdNotesCol = pickColumn(cdCols, ['Notes', 'Comment', 'Comments', 'Reason']);

    const cdaDeclIdCol =
      pickColumn(cdaCols, ['CashDeclarationID', 'DeclarationID', 'ID']) || 'CashDeclarationID';
    const cdaTypeCol =
      pickColumn(cdaCols, ['CashDeclarationAmountTypeID', 'AmountTypeID', 'TypeID']) ||
      'CashDeclarationAmountTypeID';
    const cdaIndexCol = pickColumn(cdaCols, ['Index', 'TenderIndex']) || 'Index';
    const cdaAmtCol = pickColumn(cdaCols, ['Amount', 'Value']) || 'Amount';

    const txConsCol = pickColumn(schema.txCols, ['Cons', 'ReceiptNo', 'ReceiptNumber']);
    const lTextCol = pickColumn(schema.lineCols, ['Text', 'LineText', 'Description']);

    const hasClerkTable = schema.clerkCols.size > 0;
    const hasTransactionType = schema.ttCols.size > 0 && schema.lineCols.has(schema.lTypeCol);
    const hasTxTables = schema.txCols.size > 0 && schema.lineCols.size > 0;
    const hasCdaTable = cdaCols.size > 0;

    const feConditionParts = [`tl.[${schema.lTypeCol}] = 15`];
    if (hasTransactionType) feConditionParts.push(`tt.[Code] = 'FE'`);
    if (lTextCol) feConditionParts.push(`tl.[${lTextCol}] LIKE '%Float%'`);

    const feDetailOuterApply = hasTxTables
      ? `
        OUTER APPLY (
          SELECT TOP 1
            ${txConsCol ? `t.[${txConsCol}]` : `t.[${schema.txIdCol}]`} AS floatReceiptNo,
            CONVERT(VARCHAR(23), t.[${schema.txDateCol}], 121) AS floatWallClock,
            CAST(ISNULL(tl.[${schema.lAmtCol}], 0) AS FLOAT) AS floatAmount
          FROM [TransactionsLine] tl
          INNER JOIN [Transactions] t ON t.[${schema.txIdCol}] = tl.[${schema.lTxCol}]
          ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = tl.[${schema.lTypeCol}]` : ''}
          WHERE (${feConditionParts.join(' OR ')})
            AND (
              ${cdClerkCol && schema.lClerkCol ? `tl.[${schema.lClerkCol}] = cd.[${cdClerkCol}]` : '1=0'}
              ${cdPosCol && schema.txPosCol ? `OR t.[${schema.txPosCol}] = cd.[${cdPosCol}]` : ''}
            )
            AND t.[${schema.txDateCol}] <= cd.[${cdDateCol}]
            AND t.[${schema.txDateCol}] >= DATEADD(hour, -36, cd.[${cdDateCol}])
          ORDER BY
            ${cdClerkCol && schema.lClerkCol ? `CASE WHEN tl.[${schema.lClerkCol}] = cd.[${cdClerkCol}] THEN 0 ELSE 1 END ASC,` : ''}
            t.[${schema.txDateCol}] DESC
        ) fe
      `
      : '';

    const cdaDetailOuterApply = hasCdaTable
      ? `
        OUTER APPLY (
          SELECT
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 23 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) END) AS cdaOpeningFloat,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 1 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaCountedCash,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 2 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaExpectedCash,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 1 AND cda.[${cdaIndexCol}] = 2 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaCountedEftpos,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 2 AND cda.[${cdaIndexCol}] = 2 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaExpectedEftpos,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 1 AND cda.[${cdaIndexCol}] = 3 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaCountedVoucher,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 2 AND cda.[${cdaIndexCol}] = 3 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaExpectedVoucher,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 6 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS cdaRoundingAmount
          FROM [CashDeclarationAmount] cda
          WHERE cda.[${cdaDeclIdCol}] = cd.[${cdIdCol}]
        ) cda
      `
      : '';

    const declRes = await activePool
      .request()
      .input('id', sql.Int, idNum)
      .query(`
        SELECT TOP 1
          cd.[${cdIdCol}] AS id,
          CONVERT(VARCHAR(23), cd.[${cdDateCol}], 121) AS declWallClock,
          ${cdStartCol ? `CONVERT(VARCHAR(23), cd.[${cdStartCol}], 121)` : 'NULL'} AS dateFromWallClock,
          ${cdClerkCol ? `ISNULL(cd.[${cdClerkCol}], 0)` : '0'} AS rawClerkId,
          ${hasClerkTable && cdClerkCol ? `LTRIM(RTRIM(CAST(ISNULL(c.[${schema.cNameCol}], '') AS NVARCHAR(255))))` : `''`} AS joinedClerkName,
          ${cdClerkNameCol ? `LTRIM(RTRIM(CAST(ISNULL(cd.[${cdClerkNameCol}], '') AS NVARCHAR(255))))` : `''`} AS directClerkName,
          ${hasClerkTable && cdClerkCol && schema.cDiscCol ? `ISNULL(c.[${schema.cDiscCol}], 0)` : '0'} AS clerkDiscontinued,
          ${cdPosCol ? `ISNULL(cd.[${cdPosCol}], 1)` : '1'} AS posNum,
          ${cdAuditCol ? `ISNULL(cd.[${cdAuditCol}], cd.[${cdIdCol}])` : `cd.[${cdIdCol}]`} AS auditNo,
          ${cdNotesCol ? `CAST(ISNULL(cd.[${cdNotesCol}], '') AS NVARCHAR(500))` : `''`} AS notes,
          ${hasTxTables ? 'fe.floatReceiptNo' : 'NULL'} AS floatReceiptNo,
          ${hasTxTables ? 'fe.floatWallClock' : 'NULL'} AS floatWallClock,
          ${hasTxTables ? 'fe.floatAmount' : 'NULL'} AS feFloatAmount,
          ${hasCdaTable ? 'cda.cdaOpeningFloat' : 'NULL'} AS cdaOpeningFloat,
          ${hasCdaTable ? 'ISNULL(cda.cdaCountedCash, 0)' : '0'} AS countedCash,
          ${hasCdaTable ? 'ISNULL(cda.cdaExpectedCash, 0)' : '0'} AS expectedCash,
          ${hasCdaTable ? 'ISNULL(cda.cdaCountedEftpos, 0)' : '0'} AS countedEftpos,
          ${hasCdaTable ? 'ISNULL(cda.cdaExpectedEftpos, 0)' : '0'} AS expectedEftpos,
          ${hasCdaTable ? 'ISNULL(cda.cdaCountedVoucher, 0)' : '0'} AS countedVoucher,
          ${hasCdaTable ? 'ISNULL(cda.cdaExpectedVoucher, 0)' : '0'} AS expectedVoucher,
          ${hasCdaTable ? 'ISNULL(cda.cdaRoundingAmount, 0)' : '0'} AS roundingAmount
        FROM [CashDeclaration] cd
        ${hasClerkTable && cdClerkCol ? `LEFT JOIN [Clerk] c ON c.[${schema.cIdCol}] = cd.[${cdClerkCol}]` : ''}
        ${feDetailOuterApply}
        ${cdaDetailOuterApply}
        WHERE cd.[${cdIdCol}] = @id
      `);

    const row = declRes.recordset?.[0];
    if (!row) {
      res.json({ declaration: null, isLive: true });
      return;
    }

    const declParts = parseWallClockDateParts(row.declWallClock);
    const declWallClock = declParts?.wallClock || formatSqlDateOnly(new Date());
    const declDateIso = declParts?.ymd || declWallClock.slice(0, 10);

    // Shift Start fallback chain: fe.floatDate -> cd.DateFrom -> cd.Date
    const floatParts = parseWallClockDateParts(row.floatWallClock);
    const startParts =
      floatParts ||
      parseWallClockDateParts(row.dateFromWallClock) ||
      declParts;
    const effectiveShiftStartWallClock = startParts?.wallClock || declWallClock;
    const startDateIso = startParts?.ymd || declDateIso;

    const posNum = Number(row.posNum || 1);
    const rawClerkId = Number(row.rawClerkId || 0);

    const clerkIdExpr = getClerkIdExpr(
      schema.lineCols,
      schema.txCols,
      schema.lClerkCol,
      schema.txClerkCol
    );
    const clerkNameExpr = getClerkNameSql(schema.cNameCol, clerkIdExpr, hasClerkTable);
    const voidFilter = schema.txVoidCol ? `AND ISNULL(t.[${schema.txVoidCol}], 0) = 0` : '';
    const lineGrossExpr = `ISNULL(l.[${schema.lAmtCol}], 0)`;

    const deptJoinExpr =
      schema.lDeptCol && schema.sDeptCol
        ? `COALESCE(l.[${schema.lDeptCol}], si.[${schema.sDeptCol}])`
        : schema.lDeptCol
          ? `l.[${schema.lDeptCol}]`
          : schema.sDeptCol
            ? `si.[${schema.sDeptCol}]`
            : null;
    const hasDeptTables = schema.deptCols.size > 0 && Boolean(deptJoinExpr);

    const notMiscFilter = [
      hasDeptTables ? `UPPER(ISNULL(d.[${schema.dNameCol}], '')) <> 'MISC'` : null,
      lTextCol ? `UPPER(ISNULL(l.[${lTextCol}], '')) NOT LIKE '%MISC%'` : null,
    ]
      .filter(Boolean)
      .join(' AND ');
    const notMiscSql = notMiscFilter ? `(${notMiscFilter})` : '1=1';

    // Use raw SQL wall-clock strings (YYYY-MM-DD HH:mm:ss) so timezone offsets never clip morning/evening rows
    const txWhereScope = [
      `t.[${schema.txDateCol}] >= CAST(@shiftStartWall AS DATETIME)`,
      `t.[${schema.txDateCol}] <= CAST(@shiftEndWall AS DATETIME)`,
      schema.txPosCol ? `ISNULL(t.[${schema.txPosCol}], 1) = @posNum` : null,
      rawClerkId > 0 ? `${clerkIdExpr} = @clerkId` : null,
    ]
      .filter(Boolean)
      .join(' AND ');

    const txSummaryReq = activePool
      .request()
      .input('shiftStartWall', sql.VarChar(30), effectiveShiftStartWallClock)
      .input('shiftEndWall', sql.VarChar(30), declWallClock)
      .input('posNum', sql.Int, posNum)
      .input('clerkId', sql.Int, rawClerkId);

    const summaryRes = await txSummaryReq.query(`
      SELECT
        MAX(${clerkIdExpr}) AS inferredClerkId,
        MAX(${clerkNameExpr}) AS inferredClerkName,
        COUNT(DISTINCT CASE WHEN l.[${schema.lTypeCol}] IN (6, 34) THEN t.[${schema.txIdCol}] END) AS txnCount,
        ISNULL(SUM(CASE WHEN l.[${schema.lTypeCol}] IN (6, 34, 7) THEN ${lineGrossExpr} ELSE 0 END), 0) AS totalSales,
        ISNULL(SUM(CASE WHEN l.[${schema.lTypeCol}] IN (7, 27, 53) AND ${notMiscSql} THEN ABS(${lineGrossExpr}) ELSE 0 END), 0) AS discountsTotal,
        COUNT(CASE WHEN l.[${schema.lTypeCol}] IN (7, 27, 53) AND ${notMiscSql} THEN 1 END) AS discountsCount,
        ISNULL(SUM(CASE WHEN l.[${schema.lTypeCol}] IN (5, 12, 13, 35) AND ${notMiscSql} THEN ABS(${lineGrossExpr}) ELSE 0 END), 0) AS voidsTotal,
        COUNT(CASE WHEN l.[${schema.lTypeCol}] IN (5, 12, 13, 35) AND ${notMiscSql} THEN 1 END) AS voidsCount,
        ISNULL(SUM(CASE WHEN l.[${schema.lTypeCol}] = 34 AND ${notMiscSql} THEN ABS(${lineGrossExpr}) ELSE 0 END), 0) AS refundsTotal,
        COUNT(CASE WHEN l.[${schema.lTypeCol}] = 34 AND ${notMiscSql} THEN 1 END) AS refundsCount
      FROM [Transactions] t
      INNER JOIN [TransactionsLine] l ON l.[${schema.lTxCol}] = t.[${schema.txIdCol}]
      ${hasClerkTable ? `LEFT JOIN [Clerk] c ON c.[${schema.cIdCol}] = ${clerkIdExpr}` : ''}
      ${hasDeptTables ? `LEFT JOIN [StockItems] si ON si.[${schema.sIdCol}] = l.[${schema.lStockCol}] LEFT JOIN [Departments] d ON d.[${schema.dIdCol}] = ${deptJoinExpr}` : ''}
      WHERE ${txWhereScope}
        ${voidFilter}
    `);

    const txSum = summaryRes.recordset?.[0] || {};
    const resolvedClerkId = rawClerkId > 0 ? rawClerkId : Number(txSum.inferredClerkId || 0);
    const resolvedClerkName =
      String(row.joinedClerkName || '').trim() ||
      String(row.directClerkName || '').trim() ||
      (txSum.inferredClerkName && txSum.inferredClerkName !== 'Unassigned Clerk'
        ? String(txSum.inferredClerkName)
        : '') ||
      (resolvedClerkId > 0 ? `Clerk #${resolvedClerkId}` : 'Register Cashier');

    // Opening Float priority: fe.floatAmount first, else TypeID=23 Index=1, else 0 (detail fallback)
    const feFloatAmt =
      row.feFloatAmount !== null && row.feFloatAmount !== undefined
        ? Number(row.feFloatAmount)
        : null;
    const cdaFloatAmt =
      row.cdaOpeningFloat !== null && row.cdaOpeningFloat !== undefined
        ? Number(row.cdaOpeningFloat)
        : null;

    const openingFloat =
      Math.round(
        (feFloatAmt !== null && feFloatAmt > 0
          ? feFloatAmt
          : cdaFloatAmt !== null && cdaFloatAmt > 0
            ? cdaFloatAmt
            : feFloatAmt !== null
              ? feFloatAmt
              : cdaFloatAmt !== null
                ? cdaFloatAmt
                : 0) * 100
      ) / 100;

    const netCountedCash = Math.round(Number(row.countedCash || 0) * 100) / 100;
    const netExpectedCash = Math.round(Number(row.expectedCash || 0) * 100) / 100;
    const closingCashCounted = Math.round((netCountedCash + openingFloat) * 100) / 100;
    const expectedClosingCash = Math.round((netExpectedCash + openingFloat) * 100) / 100;
    const cashVariance = Math.round((netCountedCash - netExpectedCash) * 100) / 100;

    const countedEftpos = Math.round(Number(row.countedEftpos || 0) * 100) / 100;
    const expectedEftpos = Math.round(Number(row.expectedEftpos || 0) * 100) / 100;
    const eftposVariance = Math.round((countedEftpos - expectedEftpos) * 100) / 100;

    // IdealPOS TypeID=2 Index=1 (Expected Cash) already excludes Opening Float and is GST-inclusive
    const effectiveEftpos = expectedEftpos !== 0 ? expectedEftpos : countedEftpos;
    const totalCalculatedSales =
      Math.round((netExpectedCash + effectiveEftpos) * 100) / 100;
    const totalShiftTxnCount = Number(txSum.txnCount || 0);

    const startMs = wallClockToMs(effectiveShiftStartWallClock);
    const endMs = wallClockToMs(declWallClock);
    const diffMs = startMs !== null && endMs !== null ? Math.max(0, endMs - startMs) : 0;
    const diffMinutes = Math.max(1, Math.round(diffMs / 60000));
    const durationHours = Math.round((diffMinutes / 60) * 10) / 10;

    // Department sales for this shift (TransactionTypeID IN (6, 34))
    let departmentSales: Array<{
      departmentCode: number;
      departmentName: string;
      salesAmount: number;
      itemsCount: number;
    }> = [];
    if (hasDeptTables) {
      const deptRes = await activePool
        .request()
        .input('shiftStartWall', sql.VarChar(30), effectiveShiftStartWallClock)
        .input('shiftEndWall', sql.VarChar(30), declWallClock)
        .input('posNum', sql.Int, posNum)
        .input('clerkId', sql.Int, rawClerkId)
        .query(`
          SELECT
            ISNULL(${deptJoinExpr}, 0) AS departmentCode,
            ISNULL(d.[${schema.dNameCol}], 'General') AS departmentName,
            ISNULL(SUM(${lineGrossExpr}), 0) AS salesAmount,
            ISNULL(SUM(ISNULL(l.[${schema.lQtyCol}], 0)), 0) AS itemsCount
          FROM [TransactionsLine] l
          INNER JOIN [Transactions] t ON t.[${schema.txIdCol}] = l.[${schema.lTxCol}]
          LEFT JOIN [StockItems] si ON si.[${schema.sIdCol}] = l.[${schema.lStockCol}]
          LEFT JOIN [Departments] d ON d.[${schema.dIdCol}] = ${deptJoinExpr}
          WHERE ${txWhereScope}
            ${voidFilter}
            AND l.[${schema.lTypeCol}] IN (6, 34)
          GROUP BY ISNULL(${deptJoinExpr}, 0), ISNULL(d.[${schema.dNameCol}], 'General')
          ORDER BY salesAmount DESC
        `);
      departmentSales = (deptRes.recordset || []).map((d: any) => ({
        departmentCode: Number(d.departmentCode || 0),
        departmentName: String(d.departmentName || 'General'),
        salesAmount: Math.round(Number(d.salesAmount || 0) * 100) / 100,
        itemsCount: Math.round(Number(d.itemsCount || 0) * 100) / 100,
      }));
    }

    // Hourly sales velocity for this shift across exact shift bounds
    const hourlyRes = await activePool
      .request()
      .input('shiftStartWall', sql.VarChar(30), effectiveShiftStartWallClock)
      .input('shiftEndWall', sql.VarChar(30), declWallClock)
      .input('posNum', sql.Int, posNum)
      .input('clerkId', sql.Int, rawClerkId)
      .query(`
        SELECT
          DATEPART(hour, t.[${schema.txDateCol}]) AS hourOfDay,
          COUNT(DISTINCT t.[${schema.txIdCol}]) AS txnCount,
          ISNULL(SUM(${lineGrossExpr}), 0) AS hourSales,
          ISNULL(SUM(ISNULL(l.[${schema.lQtyCol}], 0)), 0) AS itemsSold
        FROM [Transactions] t
        INNER JOIN [TransactionsLine] l ON l.[${schema.lTxCol}] = t.[${schema.txIdCol}]
        WHERE ${txWhereScope}
          ${voidFilter}
          AND l.[${schema.lTypeCol}] IN (6, 34, 7)
        GROUP BY DATEPART(hour, t.[${schema.txDateCol}])
        ORDER BY hourOfDay
      `);

    const hourlyPerformance = (hourlyRes.recordset || []).map((h: any) => {
      const hr = Number(h.hourOfDay || 0);
      return {
        hourOfDay: hr,
        hourLabel: `${String(hr).padStart(2, '0')}:00`,
        txnCount: Number(h.txnCount || 0),
        hourSales: Math.round(Number(h.hourSales || 0) * 100) / 100,
        itemsSold: Math.round(Number(h.itemsSold || 0) * 100) / 100,
      };
    });

    // Previous 4 Shifts comparison (+ current shift = up to 5 shifts)
    const prevFeOuterApply = hasTxTables
      ? `
        OUTER APPLY (
          SELECT TOP 1
            CONVERT(VARCHAR(23), t.[${schema.txDateCol}], 121) AS floatWallClock,
            CAST(ISNULL(tl.[${schema.lAmtCol}], 0) AS FLOAT) AS floatAmount
          FROM [TransactionsLine] tl
          INNER JOIN [Transactions] t ON t.[${schema.txIdCol}] = tl.[${schema.lTxCol}]
          WHERE tl.[${schema.lTypeCol}] = 15
            AND (
              ${cdClerkCol && schema.lClerkCol ? `tl.[${schema.lClerkCol}] = cd.[${cdClerkCol}]` : '1=0'}
              ${cdPosCol && schema.txPosCol ? `OR t.[${schema.txPosCol}] = cd.[${cdPosCol}]` : ''}
            )
            AND t.[${schema.txDateCol}] <= cd.[${cdDateCol}]
            AND t.[${schema.txDateCol}] >= DATEADD(hour, -36, cd.[${cdDateCol}])
          ORDER BY
            ${cdClerkCol && schema.lClerkCol ? `CASE WHEN tl.[${schema.lClerkCol}] = cd.[${cdClerkCol}] THEN 0 ELSE 1 END ASC,` : ''}
            t.[${schema.txDateCol}] DESC
        ) fe
      `
      : '';

    const prevCdaOuterApply = hasCdaTable
      ? `
        OUTER APPLY (
          SELECT
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 23 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) END) AS cdaOpeningFloat,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 1 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS countedCash,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 2 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS expectedCash,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 1 AND cda.[${cdaIndexCol}] = 2 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS countedEftpos,
            SUM(CASE WHEN cda.[${cdaTypeCol}] = 2 AND cda.[${cdaIndexCol}] = 2 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS expectedEftpos
          FROM [CashDeclarationAmount] cda
          WHERE cda.[${cdaDeclIdCol}] = cd.[${cdIdCol}]
        ) cda
      `
      : '';

    const compRes = await activePool
      .request()
      .input('clerkId', sql.Int, rawClerkId)
      .input('id', sql.Int, idNum)
      .input('shiftEndWall', sql.VarChar(30), declWallClock)
      .query(`
        SELECT TOP 4
          cd.[${cdIdCol}] AS id,
          CONVERT(VARCHAR(23), cd.[${cdDateCol}], 121) AS declWallClock,
          ${cdStartCol ? `CONVERT(VARCHAR(23), cd.[${cdStartCol}], 121)` : 'NULL'} AS dateFromWallClock,
          ${hasTxTables ? 'fe.floatWallClock' : 'NULL'} AS floatWallClock,
          ${hasTxTables ? 'fe.floatAmount' : 'NULL'} AS feFloatAmount,
          ${hasCdaTable ? 'cda.cdaOpeningFloat' : 'NULL'} AS cdaOpeningFloat,
          ${hasCdaTable ? 'ISNULL(cda.countedCash, 0)' : '0'} AS countedCash,
          ${hasCdaTable ? 'ISNULL(cda.expectedCash, 0)' : '0'} AS expectedCash,
          ${hasCdaTable ? 'ISNULL(cda.countedEftpos, 0)' : '0'} AS countedEftpos,
          ${hasCdaTable ? 'ISNULL(cda.expectedEftpos, 0)' : '0'} AS expectedEftpos
        FROM [CashDeclaration] cd
        ${prevFeOuterApply}
        ${prevCdaOuterApply}
        WHERE cd.[${cdIdCol}] <> @id
          AND cd.[${cdDateCol}] <= CAST(@shiftEndWall AS DATETIME)
          ${cdClerkCol && rawClerkId > 0 ? `AND cd.[${cdClerkCol}] = @clerkId` : ''}
        ORDER BY cd.[${cdDateCol}] DESC, cd.[${cdIdCol}] DESC
      `);

    const prevComparisons = (compRes.recordset || [])
      .reverse()
      .map((sc: any) => {
        const scDeclParts = parseWallClockDateParts(sc.declWallClock);
        const scDeclWall = scDeclParts?.wallClock || '';
        const scStartParts =
          parseWallClockDateParts(sc.floatWallClock) ||
          parseWallClockDateParts(sc.dateFromWallClock) ||
          scDeclParts;
        const scStartWall = scStartParts?.wallClock || scDeclWall;

        const scStartMs = wallClockToMs(scStartWall);
        const scEndMs = wallClockToMs(scDeclWall);
        const scDiffMins =
          scStartMs !== null && scEndMs !== null
            ? Math.max(1, Math.round(Math.max(0, scEndMs - scStartMs) / 60000))
            : Math.max(1, diffMinutes);
        const scHours = Math.max(0.1, Math.round((scDiffMins / 60) * 10) / 10);

        const scFeFloat =
          sc.feFloatAmount !== null && sc.feFloatAmount !== undefined
            ? Number(sc.feFloatAmount)
            : null;
        const scCdaFloat =
          sc.cdaOpeningFloat !== null && sc.cdaOpeningFloat !== undefined
            ? Number(sc.cdaOpeningFloat)
            : null;
        const scFloat =
          scFeFloat !== null && scFeFloat > 0
            ? scFeFloat
            : scCdaFloat !== null && scCdaFloat > 0
              ? scCdaFloat
              : scFeFloat !== null
                ? scFeFloat
                : scCdaFloat !== null
                  ? scCdaFloat
                  : 0;

        const scCountedCash = Number(sc.countedCash || 0);
        const scExpectedCash = Number(sc.expectedCash || 0);
        const scCountedEft = Number(sc.countedEftpos || 0);
        const scExpectedEft = Number(sc.expectedEftpos || 0);
        const scEft = scExpectedEft !== 0 ? scExpectedEft : scCountedEft;
        const scTotalSales = scExpectedCash + scEft;
        const scVar = Math.round((scCountedCash - scExpectedCash) * 100) / 100;

        return {
          id: Number(sc.id),
          dateStr: formatWallClockDateOnlyAU(scDeclWall),
          shiftEndDate: scDeclWall,
          totalSales: Math.round(scTotalSales * 100) / 100,
          salesPerHour: Math.round((scTotalSales / scHours) * 100) / 100,
          cashVariance: scVar,
          isCurrent: false,
        };
      });

    const safeHoursForRate = Math.max(0.1, durationHours);
    const shiftComparison = [
      ...prevComparisons,
      {
        id: Number(row.id),
        dateStr: formatWallClockDateOnlyAU(declWallClock),
        shiftEndDate: declWallClock,
        totalSales: totalCalculatedSales,
        salesPerHour: Math.round((totalCalculatedSales / safeHoursForRate) * 100) / 100,
        cashVariance,
        isCurrent: true,
      },
    ];

    let varianceStatus: 'BALANCED' | 'OVER' | 'SHORT' = 'BALANCED';
    if (Math.abs(cashVariance) >= 0.01) {
      varianceStatus = cashVariance > 0 ? 'OVER' : 'SHORT';
    }

    const isDateMismatch = Boolean(startDateIso && declDateIso && startDateIso !== declDateIso);

    res.json({
      isLive: true,
      declaration: {
        id: Number(row.id),
        shiftEndDate: declWallClock,
        shiftStartDate: effectiveShiftStartWallClock,
        declarationMadeDate: declWallClock,
        floatDateStr: formatWallClockDateOnlyAU(startDateIso),
        declDateStr: formatWallClockDateOnlyAU(declDateIso),
        isDateMismatch,
        durationFormatted: formatDurationMinutes(diffMinutes),
        durationHours,
        posNum,
        clerkId: resolvedClerkId,
        clerkName: resolvedClerkName,
        clerkDiscontinued: Boolean(row.clerkDiscontinued),
        auditNo: Number(row.auditNo || row.id),
        notes: String(row.notes || ''),
        floatEntryReceiptNo: row.floatReceiptNo ?? null,
        floatEntryTime: floatParts?.wallClock || effectiveShiftStartWallClock,
        floatEntryAmount: openingFloat,
        openingFloat,
        countedCash: closingCashCounted,
        expectedCash: expectedClosingCash,
        closingCashCounted,
        expectedClosingCash,
        netCountedCash,
        netExpectedCash,
        cashVariance,
        countedEftpos,
        expectedEftpos,
        eftposVariance,
        countedVoucher: Math.round(Number(row.countedVoucher || 0) * 100) / 100,
        expectedVoucher: Math.round(Number(row.expectedVoucher || 0) * 100) / 100,
        roundingAmount: Math.round(Number(row.roundingAmount || 0) * 100) / 100,
        totalCalculatedSales,
        netVariance: Math.round((cashVariance + eftposVariance) * 100) / 100,
        varianceStatus,
        discountsTotal: Math.round(Number(txSum.discountsTotal || 0) * 100) / 100,
        discountsCount: Number(txSum.discountsCount || 0),
        voidsTotal: Math.round(Number(txSum.voidsTotal || 0) * 100) / 100,
        voidsCount: Number(txSum.voidsCount || 0),
        refundsTotal: Math.round(Number(txSum.refundsTotal || 0) * 100) / 100,
        refundsCount: Number(txSum.refundsCount || 0),
        totalShiftTxnCount,
        avgSalesPerHour: Math.round((totalCalculatedSales / safeHoursForRate) * 100) / 100,
        avgTxnsPerHour: Math.round((totalShiftTxnCount / safeHoursForRate) * 10) / 10,
        avgBasketValue:
          totalShiftTxnCount > 0
            ? Math.round((totalCalculatedSales / totalShiftTxnCount) * 100) / 100
            : 0,
        departmentSales,
        categoryGstSales: [],
        categoryGstFreeSales: [],
        hourlyPerformance,
        shiftComparison,
      },
    });
  } catch (err: any) {
    res.json({ declaration: null, error: err?.message || 'Failed to load shift details' });
  }
}

/**
 * Individual Clerk Detailed Performance Summary Endpoint (/api/pos/clerks/:clerkId/summary)
 */
export async function handleClerkSummaryDetail(req: Request, res: Response) {
  const activePool = await getActivePool();
  if (!activePool) {
    res.json({ summary: null, offlineCached: true });
    return;
  }

  try {
    const clerkId = Number(req.params.clerkId);
    const { startDate, endDate } = resolveReportPeriodRange(
      req.query.period,
      req.query.startDate,
      req.query.endDate
    );

    const schema = await loadCommonSchema(activePool);
    const hasTransactionType = schema.ttCols.size > 0 && schema.lineCols.has(schema.lTypeCol);
    const hasClerkTable = schema.clerkCols.size > 0;
    const clerkIdExpr = getClerkIdExpr(
      schema.lineCols,
      schema.txCols,
      schema.lClerkCol,
      schema.txClerkCol
    );
    const voidFilter = schema.txVoidCol ? `AND ISNULL(t.[${schema.txVoidCol}], 0) = 0` : '';
    const lineGrossExpr = `ISNULL(l.[${schema.lAmtCol}], 0)`;

    let clerkName = clerkId > 0 ? `Clerk #${clerkId}` : 'Unassigned Clerk';
    let discontinued = false;
    if (hasClerkTable && clerkId > 0) {
      const cRes = await activePool
        .request()
        .input('cid', sql.Int, clerkId)
        .query(`SELECT TOP 1 * FROM [Clerk] WHERE [${schema.cIdCol}] = @cid`);
      const cRow = cRes.recordset?.[0];
      if (cRow) {
        clerkName = String(cRow[schema.cNameCol] || '').trim() || clerkName;
        if (schema.cDiscCol) discontinued = Boolean(cRow[schema.cDiscCol]);
      }
    }

    // Daily sales breakdown for this clerk
    const dailyRes = await activePool
      .request()
      .input('cid', sql.Int, clerkId)
      .input('sDate', sql.Date, startDate)
      .input('eDate', sql.Date, endDate)
      .query(`
        SELECT
          CONVERT(VARCHAR(10), CAST(t.[${schema.txDateCol}] AS DATE), 23) AS tradingDate,
          COUNT(DISTINCT CASE WHEN ${hasTransactionType ? `tt.[Code] IN ('SI', 'RSI')` : '1=1'} THEN t.[${schema.txIdCol}] END) AS txns,
          ISNULL(SUM(${hasTransactionType ? `CASE WHEN tt.[Code] IN ('SI', 'RSI') THEN ISNULL(l.[${schema.lQtyCol}], 0) ELSE 0 END` : `ISNULL(l.[${schema.lQtyCol}], 0)`}), 0) AS items,
          ISNULL(SUM(${hasTransactionType ? `CASE WHEN tt.[Code] IN ('SI', 'RSI', 'DIS') THEN ${lineGrossExpr} ELSE 0 END` : lineGrossExpr}), 0) AS sales,
          ISNULL(SUM(${hasTransactionType ? `CASE WHEN tt.[Code] = 'DIS' THEN ABS(${lineGrossExpr}) ELSE 0 END` : '0'}), 0) AS discounts,
          ISNULL(SUM(${hasTransactionType ? `CASE WHEN tt.[Code] IN ('VSI', 'VRSI', 'RSI') THEN ABS(${lineGrossExpr}) ELSE 0 END` : '0'}), 0) AS voids
        FROM [Transactions] t
        INNER JOIN [TransactionsLine] l ON l.[${schema.lTxCol}] = t.[${schema.txIdCol}]
        ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${schema.lTypeCol}]` : ''}
        WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
          AND ${clerkIdExpr} = @cid
          ${voidFilter}
        GROUP BY CONVERT(VARCHAR(10), CAST(t.[${schema.txDateCol}] AS DATE), 23)
        ORDER BY tradingDate DESC
      `);

    // Hourly breakdown
    const hourlyRes = await activePool
      .request()
      .input('cid', sql.Int, clerkId)
      .input('sDate', sql.Date, startDate)
      .input('eDate', sql.Date, endDate)
      .query(`
        SELECT
          DATEPART(hour, t.[${schema.txDateCol}]) AS hr,
          COUNT(DISTINCT t.[${schema.txIdCol}]) AS txns,
          ISNULL(SUM(${lineGrossExpr}), 0) AS sales
        FROM [Transactions] t
        INNER JOIN [TransactionsLine] l ON l.[${schema.lTxCol}] = t.[${schema.txIdCol}]
        ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${schema.lTypeCol}]` : ''}
        WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
          AND ${clerkIdExpr} = @cid
          ${voidFilter}
          ${hasTransactionType ? `AND tt.[Code] IN ('SI', 'RSI', 'DIS')` : ''}
        GROUP BY DATEPART(hour, t.[${schema.txDateCol}])
        ORDER BY hr
      `);

    // Department breakdown
    let departments: Array<{ departmentName: string; sales: number; items: number }> = [];
    if (schema.deptCols.size > 0 && (schema.lDeptCol || schema.sDeptCol)) {
      const deptJoinExpr =
        schema.lDeptCol && schema.sDeptCol
          ? `COALESCE(l.[${schema.lDeptCol}], si.[${schema.sDeptCol}])`
          : schema.lDeptCol
            ? `l.[${schema.lDeptCol}]`
            : `si.[${schema.sDeptCol}]`;
      const dRes = await activePool
        .request()
        .input('cid', sql.Int, clerkId)
        .input('sDate', sql.Date, startDate)
        .input('eDate', sql.Date, endDate)
        .query(`
          SELECT TOP 15
            ISNULL(d.[${schema.dNameCol}], 'General') AS departmentName,
            ISNULL(SUM(${lineGrossExpr}), 0) AS sales,
            ISNULL(SUM(ISNULL(l.[${schema.lQtyCol}], 0)), 0) AS items
          FROM [TransactionsLine] l
          INNER JOIN [Transactions] t ON t.[${schema.txIdCol}] = l.[${schema.lTxCol}]
          ${hasTransactionType ? `LEFT JOIN [TransactionType] tt ON tt.[ID] = l.[${schema.lTypeCol}]` : ''}
          LEFT JOIN [StockItems] si ON si.[${schema.sIdCol}] = l.[${schema.lStockCol}]
          LEFT JOIN [Departments] d ON d.[${schema.dIdCol}] = ${deptJoinExpr}
          WHERE t.[${schema.txDateCol}] >= CAST(@sDate AS DATETIME) AND t.[${schema.txDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
            AND ${clerkIdExpr} = @cid
            ${voidFilter}
            ${hasTransactionType ? `AND tt.[Code] IN ('SI', 'RSI', 'DIS')` : ''}
          GROUP BY ISNULL(d.[${schema.dNameCol}], 'General')
          ORDER BY sales DESC
        `);
      departments = (dRes.recordset || []).map((d: any) => ({
        departmentName: String(d.departmentName || 'General'),
        sales: Math.round(Number(d.sales || 0) * 100) / 100,
        items: Math.round(Number(d.items || 0) * 100) / 100,
      }));
    }

    // Recent cash declarations for this clerk
    let declarations: Array<{
      id: number;
      dateStr: string;
      countedCash: number;
      expectedCash: number;
      cashVariance: number;
      posNum: number;
    }> = [];
    const cdCols = await getTableColumns(activePool, 'CashDeclaration');
    if (cdCols.size > 0) {
      const cdaCols = await getTableColumns(activePool, 'CashDeclarationAmount');
      const hasCdaTable = cdaCols.size > 0;
      const cdIdCol = pickColumn(cdCols, ['ID', 'CashDeclarationID', 'DeclarationID']) || 'ID';
      const cdDateCol = pickColumn(cdCols, ['Date', 'DeclarationDate', 'EndDate', 'DateTime', 'TransDate']) || 'Date';
      const cdClerkCol = pickColumn(cdCols, ['ClerkID', 'Clerk', 'CashierID', 'UserID']);
      const cdPosCol = pickColumn(cdCols, ['POS', 'POSTerminalID', 'TerminalID']);

      const cdaDeclIdCol =
        pickColumn(cdaCols, ['CashDeclarationID', 'DeclarationID', 'ID']) || 'CashDeclarationID';
      const cdaTypeCol =
        pickColumn(cdaCols, ['CashDeclarationAmountTypeID', 'AmountTypeID', 'TypeID']) ||
        'CashDeclarationAmountTypeID';
      const cdaIndexCol = pickColumn(cdaCols, ['Index', 'TenderIndex']) || 'Index';
      const cdaAmtCol = pickColumn(cdaCols, ['Amount', 'Value']) || 'Amount';

      if (cdClerkCol) {
        const hasTxTables = schema.txCols.size > 0 && schema.lineCols.size > 0;
        const declListRes = await activePool
          .request()
          .input('cid', sql.Int, clerkId)
          .input('sDate', sql.Date, startDate)
          .input('eDate', sql.Date, endDate)
          .query(`
            SELECT TOP 30
              cd.[${cdIdCol}] AS id,
              CONVERT(VARCHAR(23), cd.[${cdDateCol}], 121) AS declWallClock,
              ${cdPosCol ? `ISNULL(cd.[${cdPosCol}], 1)` : '1'} AS posNum,
              ${hasTxTables ? 'fe.floatAmount' : 'NULL'} AS feFloatAmount,
              ${hasCdaTable ? 'cda.cdaOpeningFloat' : 'NULL'} AS cdaOpeningFloat,
              ${hasCdaTable ? 'ISNULL(cda.countedCash, 0)' : '0'} AS countedCash,
              ${hasCdaTable ? 'ISNULL(cda.expectedCash, 0)' : '0'} AS expectedCash
            FROM [CashDeclaration] cd
            ${hasTxTables ? `
              OUTER APPLY (
                SELECT TOP 1 CAST(ISNULL(tl.[${schema.lAmtCol}], 0) AS FLOAT) AS floatAmount
                FROM [TransactionsLine] tl
                INNER JOIN [Transactions] t ON t.[${schema.txIdCol}] = tl.[${schema.lTxCol}]
                WHERE tl.[${schema.lTypeCol}] = 15
                  AND (
                    ${schema.lClerkCol ? `tl.[${schema.lClerkCol}] = cd.[${cdClerkCol}]` : '1=0'}
                    ${cdPosCol && schema.txPosCol ? `OR t.[${schema.txPosCol}] = cd.[${cdPosCol}]` : ''}
                  )
                  AND t.[${schema.txDateCol}] <= cd.[${cdDateCol}]
                  AND t.[${schema.txDateCol}] >= DATEADD(hour, -36, cd.[${cdDateCol}])
                ORDER BY
                  ${schema.lClerkCol ? `CASE WHEN tl.[${schema.lClerkCol}] = cd.[${cdClerkCol}] THEN 0 ELSE 1 END ASC,` : ''}
                  t.[${schema.txDateCol}] DESC
              ) fe
            ` : ''}
            ${hasCdaTable ? `
              OUTER APPLY (
                SELECT
                  SUM(CASE WHEN cda.[${cdaTypeCol}] = 23 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) END) AS cdaOpeningFloat,
                  SUM(CASE WHEN cda.[${cdaTypeCol}] = 1 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS countedCash,
                  SUM(CASE WHEN cda.[${cdaTypeCol}] = 2 AND cda.[${cdaIndexCol}] = 1 THEN CAST(cda.[${cdaAmtCol}] AS FLOAT) ELSE 0 END) AS expectedCash
                FROM [CashDeclarationAmount] cda
                WHERE cda.[${cdaDeclIdCol}] = cd.[${cdIdCol}]
              ) cda
            ` : ''}
            WHERE cd.[${cdClerkCol}] = @cid
              AND cd.[${cdDateCol}] >= CAST(@sDate AS DATETIME) AND cd.[${cdDateCol}] < DATEADD(day, 1, CAST(@eDate AS DATETIME))
            ORDER BY cd.[${cdDateCol}] DESC, cd.[${cdIdCol}] DESC
          `);
        declarations = (declListRes.recordset || []).map((d: any) => {
          const feF = d.feFloatAmount !== null && d.feFloatAmount !== undefined ? Number(d.feFloatAmount) : null;
          const cdaF = d.cdaOpeningFloat !== null && d.cdaOpeningFloat !== undefined ? Number(d.cdaOpeningFloat) : null;
          const openFloat =
            feF !== null && feF > 0 ? feF : cdaF !== null && cdaF > 0 ? cdaF : feF ?? cdaF ?? 0;
          const netCounted = Math.round(Number(d.countedCash || 0) * 100) / 100;
          const netExpected = Math.round(Number(d.expectedCash || 0) * 100) / 100;
          const variance = Math.round((netCounted - netExpected) * 100) / 100;
          return {
            id: Number(d.id),
            dateStr: formatWallClockAU(d.declWallClock),
            countedCash: Math.round((netCounted + openFloat) * 100) / 100,
            expectedCash: Math.round((netExpected + openFloat) * 100) / 100,
            cashVariance: variance,
            posNum: Number(d.posNum || 1),
          };
        });
      }
    }

    const dailyBreakdown = (dailyRes.recordset || []).map((r: any) => ({
      date: formatDateOnlyAU(r.tradingDate),
      isoDate: String(r.tradingDate),
      txns: Number(r.txns || 0),
      items: Math.round(Number(r.items || 0) * 100) / 100,
      sales: Math.round(Number(r.sales || 0) * 100) / 100,
      discounts: Math.round(Number(r.discounts || 0) * 100) / 100,
      voids: Math.round(Number(r.voids || 0) * 100) / 100,
    }));

    const totalSales = dailyBreakdown.reduce((s, d) => s + d.sales, 0);
    const totalTxns = dailyBreakdown.reduce((s, d) => s + d.txns, 0);
    const totalItems = dailyBreakdown.reduce((s, d) => s + d.items, 0);
    const totalDiscounts = dailyBreakdown.reduce((s, d) => s + d.discounts, 0);
    const totalVoids = dailyBreakdown.reduce((s, d) => s + d.voids, 0);

    res.json({
      isLive: true,
      summary: {
        clerkId,
        clerkName,
        discontinued,
        periodText: `${formatDateOnlyAU(startDate)} → ${formatDateOnlyAU(endDate)}`,
        totalSales: Math.round(totalSales * 100) / 100,
        totalTxns,
        totalItems: Math.round(totalItems * 100) / 100,
        avgBasket: totalTxns > 0 ? Math.round((totalSales / totalTxns) * 100) / 100 : 0,
        totalDiscounts: Math.round(totalDiscounts * 100) / 100,
        totalVoids: Math.round(totalVoids * 100) / 100,
        dailyBreakdown,
        hourlyBreakdown: (hourlyRes.recordset || []).map((h: any) => ({
          hourLabel: `${String(Number(h.hr || 0)).padStart(2, '0')}:00`,
          txns: Number(h.txns || 0),
          sales: Math.round(Number(h.sales || 0) * 100) / 100,
        })),
        departments,
        declarations,
      },
    });
  } catch (err: any) {
    res.json({ summary: null, error: err?.message || 'Failed to load clerk summary' });
  }
}
