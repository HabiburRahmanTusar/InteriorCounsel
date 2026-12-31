const dayjs = require('dayjs');
const utc = require('dayjs/plugin/utc');
const timezone = require('dayjs/plugin/timezone');
dayjs.extend(utc);
dayjs.extend(timezone);

const Bill = require('../models/Bill');
const Customer = require('../models/Customer');
const Vendor = require('../models/Vendor');
const VendorBill = require('../models/VendorBill');
const CashIn = require('../models/CashIn');
const CashOut = require('../models/CashOut');
const BankTransfer = require('../models/BankTransfer');
const PettyCash = require('../models/PettyCash');
const Product = require('../models/Product');

function getPeriodRange(periodKey) {
  const now = dayjs().tz('Asia/Dhaka');
  let start;
  let end = now.endOf('day').toDate();

  switch (periodKey) {
    case 'today':
      start = now.startOf('day').toDate();
      break;
    case 'prev_month':
      start = now.subtract(1, 'month').startOf('month').toDate();
      end = now.subtract(1, 'month').endOf('month').toDate();
      break;
    case 'this_year':
      start = now.startOf('year').toDate();
      break;
    case 'this_month':
    default:
      start = now.startOf('month').toDate();
      break;
  }

  return { start, end };
}

function getMonthRange(yearNum, monthNum) {
  const base = dayjs.tz(`${yearNum}-${String(monthNum).padStart(2, '0')}-01`, 'Asia/Dhaka');
  return {
    start: base.startOf('month').toDate(),
    end: base.endOf('month').toDate(),
  };
}

function getYearRange(yearNum) {
  const base = dayjs.tz(`${yearNum}-01-01`, 'Asia/Dhaka');
  return {
    start: base.startOf('year').toDate(),
    end: base.endOf('year').toDate(),
  };
}

function isCashAccount(name) {
  return /^cash$/i.test(String(name || '').trim());
}

exports.getDashboardSummary = async ({ period = 'this_month', year, month } = {}) => {
  const now = dayjs().tz('Asia/Dhaka');
  const parsedYear = Number(year);
  const parsedMonth = Number(month);
  const hasValidYear = Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100;
  const hasValidMonth = Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12;

  const filterMode =
    period === 'all'
      ? 'all'
      : period === 'year'
        ? 'year'
        : 'month';

  const selectedYear = hasValidYear ? parsedYear : now.year();
  const selectedMonth = hasValidMonth ? parsedMonth : now.month() + 1;

  const curMonthRange = getMonthRange(selectedYear, selectedMonth);
  const prevMonthBase = dayjs.tz(`${selectedYear}-${String(selectedMonth).padStart(2, '0')}-01`, 'Asia/Dhaka').subtract(1, 'month');
  const prevMonthRange = getMonthRange(prevMonthBase.year(), prevMonthBase.month() + 1);
  const curYearRange = getYearRange(selectedYear);
  const prevYearRange = getYearRange(selectedYear - 1);

  let activeRange = curMonthRange;
  let prevCompRange = prevMonthRange;
  let dateFilter = {};
  if (filterMode === 'all') {
    activeRange = null;
    prevCompRange = null;
    dateFilter = {};
  } else if (filterMode === 'year') {
    activeRange = curYearRange;
    prevCompRange = prevYearRange;
    dateFilter = { date: { $gte: curYearRange.start, $lte: curYearRange.end } };
  } else {
    const r = hasValidYear && hasValidMonth ? curMonthRange : getPeriodRange(period);
    activeRange = r;
    prevCompRange = prevMonthRange;
    dateFilter = { date: { $gte: r.start, $lte: r.end } };
  }
  const { start, end } = activeRange || { start: null, end: null };

  const [
    periodBills,
    periodCashIn,
    periodCashOut,
    periodVendorBills,
    allConfirmedBills,
    allNonCancelledVbs,
    allTimeCashIn,
    allTimeCashOut,
    allConfirmedTransfers,
    allPettyCashWallets,
    prevPeriodCashOut,
    customerCount,
    vendorCount,
    productCount,
    totalBillCount,
    totalVendorBillCount,
  ] = await Promise.all([
    Bill.find({ ...dateFilter, status: { $in: ['Confirmed', 'Completed'] } }).select('totalAmount billProfit'),
    CashIn.find(dateFilter).select('amount'),
    CashOut.find(dateFilter).select('amount type'),
    VendorBill.find({ ...dateFilter, status: { $ne: 'Cancelled' } }).select('netAmount totalAmount discountAmount'),
    Bill.find({ status: { $in: ['Confirmed', 'Completed'] } }).select('date totalAmount billProfit customerDue'),
    VendorBill.find({ status: { $ne: 'Cancelled' } }).select('date netAmount totalAmount discountAmount vendorDue mainBillId status'),
    CashIn.find({}).select('amount type paymentMethod bankName'),
    CashOut.find({}).select('amount type paymentMethod bankName'),
    BankTransfer.find({ status: 'Confirmed' }).select('transferFrom transferTo amount'),
    PettyCash.find({ status: 'active' }).select('balance'),
    prevCompRange
      ? CashOut.find({ date: { $gte: prevCompRange.start, $lte: prevCompRange.end } }).select('amount type')
      : Promise.resolve([]),
    Customer.countDocuments({ status: 'active' }),
    Vendor.countDocuments({ status: 'active' }),
    Product.countDocuments({}),
    Bill.countDocuments({}),
    VendorBill.countDocuments({}),
  ]);

  // Revenue & Collections (selected period)
  const totalBilledSales = periodBills.reduce((acc, b) => acc + (b.totalAmount || 0), 0);
  const totalCashIn = periodCashIn.reduce((acc, c) => acc + (c.amount || 0), 0);

  // Full-DB Receivables (sum positive customerDue across Confirmed/Completed Bills)
  const totalCustomerReceivables = Number(
    allConfirmedBills
      .reduce((acc, b) => acc + (Number(b.customerDue) > 0 ? Number(b.customerDue) : 0), 0)
      .toFixed(2),
  );

  // Full-DB Vendor Payables (bill-linked vs all non-cancelled)
  const totalVendorPayables = Number(
    allNonCancelledVbs
      .filter((vb) => Boolean(vb.mainBillId))
      .reduce((acc, vb) => acc + (Number(vb.vendorDue) > 0 ? Number(vb.vendorDue) : 0), 0)
      .toFixed(2),
  );
  const totalVendorPayablesAll = Number(
    allNonCancelledVbs
      .reduce((acc, vb) => acc + (Number(vb.vendorDue) > 0 ? Number(vb.vendorDue) : 0), 0)
      .toFixed(2),
  );

  // Cost of Goods Sold (Direct Costs / Sales Expenses) for selected period
  const materialPurchases = periodVendorBills.reduce(
    (acc, vb) =>
      acc +
      Number(
        vb.netAmount !== undefined && vb.netAmount !== null
          ? vb.netAmount
          : vb.totalAmount || 0,
      ),
    0,
  );
  const fittingCharges = periodCashOut
    .filter((c) => c.type === 'fitting_charge')
    .reduce((acc, c) => acc + (c.amount || 0), 0);
  const transportCharges = periodCashOut
    .filter((c) => c.type === 'transport')
    .reduce((acc, c) => acc + (c.amount || 0), 0);
  const pattyBoxCharges = periodCashOut
    .filter((c) => c.type === 'petty_box')
    .reduce((acc, c) => acc + (c.amount || 0), 0);
  const salesCommissions = periodCashOut
    .filter((c) => c.type === 'commission')
    .reduce((acc, c) => acc + (c.amount || 0), 0);
  const salesReturns = periodCashOut
    .filter((c) => ['sales_return', 'return'].includes(c.type))
    .reduce((acc, c) => acc + (c.amount || 0), 0);

  const totalDirectCosts = Number(
    (
      materialPurchases +
      transportCharges +
      pattyBoxCharges +
      salesCommissions +
      salesReturns +
      fittingCharges
    ).toFixed(2),
  );

  const grossProfit = Number((totalBilledSales - totalDirectCosts).toFixed(2));
  const grossMarginPercent = totalBilledSales > 0 ? Number(((grossProfit / totalBilledSales) * 100).toFixed(1)) : 0;

  // Operating Expenses Breakdown (Office Expenses deducted from Profit)
  const NON_OPERATING_TYPES = [
    'purchase',
    'fitting_charge',
    'transport',
    'commission',
    'petty_box',
    'petty_cash',
    'sales_return',
    'return',
    'withdraw_profit',
    'employee_loan',
    'stock_purpose_payment',
  ];
  const expenseByCategory = {};
  for (const exp of periodCashOut) {
    if (NON_OPERATING_TYPES.includes(exp.type)) continue;
    expenseByCategory[exp.type] = Number(((expenseByCategory[exp.type] || 0) + (exp.amount || 0)).toFixed(2));
  }

  const salariesPaid = expenseByCategory.salary || 0;
  const showroomRent = expenseByCategory.showroom_rent || 0;
  const utilities =
    (expenseByCategory.electricity_bill || 0) +
    (expenseByCategory.wasa_bill || 0) +
    (expenseByCategory.mobile_bill || 0);

  const totalOperatingExpenses = Number(
    Object.values(expenseByCategory).reduce((acc, val) => acc + val, 0).toFixed(2),
  );
  const netProfit = Number((grossProfit - totalOperatingExpenses).toFixed(2));
  const netMarginPercent = totalBilledSales > 0 ? Number(((netProfit / totalBilledSales) * 100).toFixed(1)) : 0;

  // 4-Period Sales & Profit + 12-Month Series + Available Years (Asia/Dhaka)
  const salesByPeriod = { thisMonth: 0, prevMonth: 0, thisYear: 0, prevYear: 0 };
  const profitByPeriod = { thisMonth: 0, prevMonth: 0, thisYear: 0, prevYear: 0 };
  const monthlySales = new Array(12).fill(0);
  const monthlyPurchases = new Array(12).fill(0);
  const yearsSet = new Set([now.year()]);
  let allTimeSales = 0;
  let allTimeProfit = 0;

  for (const b of allConfirmedBills) {
    const dt = new Date(b.date);
    const ts = dt.getTime();
    const sale = Number(b.totalAmount) || 0;
    const profit = Number(b.billProfit) || 0;
    const yr = dayjs(dt).tz('Asia/Dhaka').year();
    yearsSet.add(yr);
    allTimeSales += sale;
    allTimeProfit += profit;

    if (ts >= curMonthRange.start.getTime() && ts <= curMonthRange.end.getTime()) {
      salesByPeriod.thisMonth += sale;
      profitByPeriod.thisMonth += profit;
    }
    if (ts >= prevMonthRange.start.getTime() && ts <= prevMonthRange.end.getTime()) {
      salesByPeriod.prevMonth += sale;
      profitByPeriod.prevMonth += profit;
    }
    if (ts >= curYearRange.start.getTime() && ts <= curYearRange.end.getTime()) {
      salesByPeriod.thisYear += sale;
      profitByPeriod.thisYear += profit;
      const mIdx = dayjs(dt).tz('Asia/Dhaka').month();
      monthlySales[mIdx] += sale;
    }
    if (ts >= prevYearRange.start.getTime() && ts <= prevYearRange.end.getTime()) {
      salesByPeriod.prevYear += sale;
      profitByPeriod.prevYear += profit;
    }
  }

  for (const vb of allNonCancelledVbs) {
    const dt = new Date(vb.date);
    const ts = dt.getTime();
    if (ts >= curYearRange.start.getTime() && ts <= curYearRange.end.getTime()) {
      const net =
        vb.netAmount !== undefined && vb.netAmount !== null
          ? Number(vb.netAmount)
          : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
      const mIdx = dayjs(dt).tz('Asia/Dhaka').month();
      monthlyPurchases[mIdx] += Number.isNaN(net) ? 0 : net;
    }
  }

  Object.keys(salesByPeriod).forEach((k) => {
    salesByPeriod[k] = Number(salesByPeriod[k].toFixed(2));
    profitByPeriod[k] = Number(profitByPeriod[k].toFixed(2));
  });
  const availableYears = [...yearsSet].sort((a, b) => b - a);
  const activeTotals =
    filterMode === 'all'
      ? {
          sales: Number(allTimeSales.toFixed(2)),
          prevSales: 0,
          profit: Number(allTimeProfit.toFixed(2)),
          prevProfit: 0,
        }
      : filterMode === 'year'
        ? {
            sales: salesByPeriod.thisYear,
            prevSales: salesByPeriod.prevYear,
            profit: profitByPeriod.thisYear,
            prevProfit: profitByPeriod.prevYear,
          }
        : {
            sales: salesByPeriod.thisMonth,
            prevSales: salesByPeriod.prevMonth,
            profit: profitByPeriod.thisMonth,
            prevProfit: profitByPeriod.prevMonth,
          };

  // Expense comparison (Active period vs Previous comparison period across ALL CashOut types)
  const expensesComparison = {};
  const addExpComp = (bucket, type, amt) => {
    const key = type || 'others';
    if (!expensesComparison[key]) expensesComparison[key] = { thisMonth: 0, prevMonth: 0 };
    expensesComparison[key][bucket] = Number((expensesComparison[key][bucket] + (Number(amt) || 0)).toFixed(2));
  };
  for (const co of periodCashOut) addExpComp('thisMonth', co.type, co.amount);
  for (const co of prevPeriodCashOut) addExpComp('prevMonth', co.type, co.amount);

  // Real Bank & Cash Balances (All-Time CashIn - CashOut +/- Confirmed BankTransfers)
  const totalCashCollectedAllTime = allTimeCashIn.reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
  const totalCashDisbursedAllTime = allTimeCashOut.reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
  const netLiquidBalance = Number((totalCashCollectedAllTime - totalCashDisbursedAllTime).toFixed(2));

  const accountBalancesMap = new Map();
  const addAcct = (name, delta) => {
    const clean = String(name || 'Cash').trim() || 'Cash';
    accountBalancesMap.set(clean, Number(((accountBalancesMap.get(clean) || 0) + (Number(delta) || 0)).toFixed(2)));
  };

  for (const ci of allTimeCashIn) {
    const key = String(ci.paymentMethod || 'cash').toLowerCase() === 'cash' ? 'Cash' : (ci.bankName || 'Bank');
    addAcct(key, Number(ci.amount) || 0);
  }
  for (const co of allTimeCashOut) {
    const key = String(co.paymentMethod || 'cash').toLowerCase() === 'cash' ? 'Cash' : (co.bankName || 'Bank');
    addAcct(key, -(Number(co.amount) || 0));
  }
  for (const tr of allConfirmedTransfers) {
    const amt = Number(tr.amount) || 0;
    addAcct(tr.transferFrom, -amt);
    addAcct(tr.transferTo, amt);
  }

  const preferredOrder = ['Brac Bank', 'City Bank', 'Mercantile Bank', 'Cash'];
  const orderedNames = [
    ...preferredOrder.filter((n) => accountBalancesMap.has(n)),
    ...[...accountBalancesMap.keys()].filter((n) => !preferredOrder.includes(n) && Math.abs(accountBalancesMap.get(n) || 0) > 0.001),
  ];
  const bankAccounts = orderedNames.map((name) => {
    const balance = Number((accountBalancesMap.get(name) || 0).toFixed(2));
    const percent = netLiquidBalance > 0 ? Math.max(0, Math.min(100, Math.round((balance / netLiquidBalance) * 100))) : 0;
    return { name, balance, percent };
  });

  // Petty Cash total balance across active wallets
  const pettyCashBalance = Number(
    allPettyCashWallets.reduce((acc, w) => acc + (Number(w.balance) || 0), 0).toFixed(2),
  );

  // Employee Loan Receivables
  const totalEmployeeLoanGiven = allTimeCashOut
    .filter((c) => c.type === 'employee_loan')
    .reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
  const totalEmployeeLoanReturned = allTimeCashIn
    .filter((c) => c.type === 'employee_loan_return')
    .reduce((acc, c) => acc + (Number(c.amount) || 0), 0);
  const totalEmployeeLoanReceivables = Math.max(0, Number((totalEmployeeLoanGiven - totalEmployeeLoanReturned).toFixed(2)));

  return {
    period,
    filterMode,
    availableYears,
    activeTotals,
    selectedYear,
    selectedMonth,
    range: { start, end },
    revenue: {
      totalBilledSales: Number(totalBilledSales.toFixed(2)),
      totalCashCollected: Number(totalCashIn.toFixed(2)),
      totalCustomerReceivables,
      totalEmployeeLoanReceivables,
    },
    directCosts: {
      materialPurchases: Number(materialPurchases.toFixed(2)),
      fittingCharges: Number(fittingCharges.toFixed(2)),
      transportCharges: Number(transportCharges.toFixed(2)),
      totalDirectCosts,
    },
    profitability: {
      grossProfit,
      grossMarginPercent,
      netProfit,
      netMarginPercent,
    },
    operatingExpenses: {
      salariesPaid: Number(salariesPaid.toFixed(2)),
      showroomRent: Number(showroomRent.toFixed(2)),
      utilities: Number(utilities.toFixed(2)),
      breakdown: expenseByCategory,
      totalOperatingExpenses,
    },
    liabilities: {
      totalVendorPayables,
      totalVendorPayablesAll,
    },
    liquidity: {
      netLiquidBalance,
      pettyCashBalance,
      bankAccounts,
    },
    salesByPeriod,
    profitByPeriod,
    expensesComparison,
    monthlySeries: {
      year: selectedYear,
      sales: monthlySales.map((v) => Number(v.toFixed(2))),
      purchases: monthlyPurchases.map((v) => Number(v.toFixed(2))),
    },
    counts: {
      bills: totalBillCount,
      vendorBills: totalVendorBillCount,
      customers: customerCount,
      vendors: vendorCount,
      products: productCount,
    },
  };
};

const OFFICE_EXPENSE_TYPES = new Set([
  'showroom_expense',
  'operating_expense',
  'entertainment',
  'guest_hospitality',
  'employee_entertainment',
  'daily_necessity',
  'bank_charge',
  'business_association_fee',
  'stock_purpose_payment',
  'conveyance',
  'showroom_rent',
  'electricity_bill',
  'mobile_bill',
  'wasa_bill',
  'vat',
  'salary',
  'petty_cash',
]);

function isCashMethod(method) {
  return String(method || 'cash').toLowerCase() === 'cash';
}

exports.getDailyTopSheet = async (dateStr) => {
  const Attendance = require('../models/Attendance');
  const User = require('../models/User');

  const today = dayjs().tz('Asia/Dhaka').format('YYYY-MM-DD');
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '').trim())
    ? String(dateStr).trim()
    : today;

  const dayStart = dayjs.tz(targetDate, 'Asia/Dhaka').startOf('day').toDate();
  const dayEnd = dayjs.tz(targetDate, 'Asia/Dhaka').endOf('day').toDate();

  const [
    priorCashIn,
    priorCashOut,
    priorTransfers,
    dayCashIn,
    dayCashOut,
    bills,
    vendorBills,
    transfers,
    attendanceRows,
    totalStaff,
  ] = await Promise.all([
    CashIn.find({ date: { $lt: dayStart } }).select('amount paymentMethod'),
    CashOut.find({ date: { $lt: dayStart } }).select('amount paymentMethod'),
    BankTransfer.find({ date: { $lt: targetDate }, status: 'Confirmed' }).select('transferFrom transferTo amount'),
    CashIn.find({ date: { $gte: dayStart, $lte: dayEnd } })
      .populate('customerId', 'name companyName')
      .populate('billId', 'billNumber projectName')
      .populate('employeeId', 'name employeeId')
      .populate('receivedBy', 'name')
      .sort({ date: -1, createdAt: -1 }),
    CashOut.find({ date: { $gte: dayStart, $lte: dayEnd } })
      .populate('vendorId', 'name')
      .populate('vendorBillId', 'billNumber billRef')
      .populate('billId', 'billNumber projectName')
      .populate('employeeId', 'name employeeId')
      .populate('paidBy', 'name')
      .sort({ date: -1, createdAt: -1 }),
    Bill.find({ date: { $gte: dayStart, $lte: dayEnd }, status: { $ne: 'Cancelled' } })
      .populate('customerId', 'name companyName')
      .sort({ createdAt: -1 }),
    VendorBill.find({ date: { $gte: dayStart, $lte: dayEnd }, status: { $ne: 'Cancelled' } })
      .populate('vendorId', 'name')
      .sort({ createdAt: -1 }),
    BankTransfer.find({ date: targetDate }).sort({ createdAt: -1 }),
    Attendance.find({ date: targetDate }).select('status lateMinutes'),
    User.countDocuments({ status: 'active', role: { $ne: 'shareholder' } }),
  ]);

  let openingCash = 0;
  let openingBank = 0;
  for (const r of priorCashIn) {
    const amt = Number(r.amount) || 0;
    if (isCashMethod(r.paymentMethod)) openingCash += amt;
    else openingBank += amt;
  }
  for (const r of priorCashOut) {
    const amt = Number(r.amount) || 0;
    if (isCashMethod(r.paymentMethod)) openingCash -= amt;
    else openingBank -= amt;
  }
  for (const tr of priorTransfers) {
    const amt = Number(tr.amount) || 0;
    if (isCashAccount(tr.transferFrom)) openingCash -= amt;
    else openingBank -= amt;
    if (isCashAccount(tr.transferTo)) openingCash += amt;
    else openingBank += amt;
  }

  let cashInCash = 0;
  let cashInBank = 0;
  for (const r of dayCashIn) {
    const amt = Number(r.amount) || 0;
    if (isCashMethod(r.paymentMethod)) cashInCash += amt;
    else cashInBank += amt;
  }

  let cashOutCash = 0;
  let cashOutBank = 0;
  let officeExpensesTotal = 0;
  const catMap = new Map();

  for (const r of dayCashOut) {
    const amt = Number(r.amount) || 0;
    if (isCashMethod(r.paymentMethod)) cashOutCash += amt;
    else cashOutBank += amt;

    if (OFFICE_EXPENSE_TYPES.has(r.type)) {
      officeExpensesTotal += amt;
    }

    const catKey = r.expenseCategory || r.type || 'others';
    const prev = catMap.get(catKey) || { category: catKey, count: 0, total: 0 };
    prev.count += 1;
    prev.total = Number((prev.total + amt).toFixed(2));
    catMap.set(catKey, prev);
  }

  let dayTransferCashDelta = 0;
  let dayTransferBankDelta = 0;
  for (const tr of transfers) {
    if (tr.status !== 'Confirmed') continue;
    const amt = Number(tr.amount) || 0;
    if (isCashAccount(tr.transferFrom)) dayTransferCashDelta -= amt;
    else dayTransferBankDelta -= amt;
    if (isCashAccount(tr.transferTo)) dayTransferCashDelta += amt;
    else dayTransferBankDelta += amt;
  }

  const openingBalance = Number((openingCash + openingBank).toFixed(2));
  const totalCashIn = Number((cashInCash + cashInBank).toFixed(2));
  const totalCashOut = Number((cashOutCash + cashOutBank).toFixed(2));
  const netMovement = Number((totalCashIn - totalCashOut).toFixed(2));
  const closingCash = Number((openingCash + cashInCash - cashOutCash + dayTransferCashDelta).toFixed(2));
  const closingBank = Number((openingBank + cashInBank - cashOutBank + dayTransferBankDelta).toFixed(2));
  const closingBalance = Number((openingBalance + netMovement).toFixed(2));

  const salesTotal = Number(bills.reduce((acc, b) => acc + (Number(b.totalAmount) || 0), 0).toFixed(2));
  const salesCollected = Number(bills.reduce((acc, b) => acc + (Number(b.totalCashIn) || 0), 0).toFixed(2));
  const salesDue = Number(Math.max(0, salesTotal - salesCollected).toFixed(2));

  const purchaseTotal = Number(
    vendorBills.reduce((acc, vb) => {
      const net = vb.netAmount !== undefined && vb.netAmount !== null
        ? Number(vb.netAmount)
        : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
      return acc + (Number.isNaN(net) ? 0 : net);
    }, 0).toFixed(2),
  );

  let present = 0;
  let late = 0;
  let onLeave = 0;
  for (const a of attendanceRows) {
    const st = String(a.status || '').toLowerCase();
    if (st === 'leave' || st === 'on_leave') onLeave += 1;
    else if (st === 'late' || (Number(a.lateMinutes) || 0) > 0) {
      late += 1;
      present += 1;
    } else if (st === 'present' || st === 'checked_in' || st === 'completed') {
      present += 1;
    }
  }
  const absent = Math.max(0, totalStaff - present - onLeave);

  const expenseByCategory = Array.from(catMap.values()).sort((a, b) => b.total - a.total);

  return {
    date: targetDate,
    balances: {
      openingCash: Number(openingCash.toFixed(2)),
      openingBank: Number(openingBank.toFixed(2)),
      openingBalance,
      cashInCash: Number(cashInCash.toFixed(2)),
      cashInBank: Number(cashInBank.toFixed(2)),
      totalCashIn,
      cashOutCash: Number(cashOutCash.toFixed(2)),
      cashOutBank: Number(cashOutBank.toFixed(2)),
      totalCashOut,
      netMovement,
      closingCash,
      closingBank,
      closingBalance,
    },
    kpis: {
      salesCount: bills.length,
      salesTotal,
      salesCollected,
      salesDue,
      purchaseCount: vendorBills.length,
      purchaseTotal,
      officeExpensesTotal: Number(officeExpensesTotal.toFixed(2)),
      transferCount: transfers.length,
      transferTotal: Number(transfers.reduce((acc, t) => acc + (Number(t.amount) || 0), 0).toFixed(2)),
    },
    attendance: {
      totalStaff,
      present,
      late,
      onLeave,
      absent,
    },
    expenseByCategory,
    cashInRows: dayCashIn,
    cashOutRows: dayCashOut,
    bills,
    vendorBills,
    transfers,
  };
};
