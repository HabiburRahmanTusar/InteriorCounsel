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

exports.getDashboardSummary = async ({ period = 'this_month' }) => {
  const { start, end } = getPeriodRange(period);
  const dateFilter = { date: { $gte: start, $lte: end } };

  const [
    periodBills,
    periodCashIn,
    periodCashOut,
    periodVendorBills,
    allCustomers,
    allVendors,
    allTimeCashIn,
    allTimeCashOut,
  ] = await Promise.all([
    Bill.find({ ...dateFilter, status: { $in: ['Confirmed', 'Completed'] } }),
    CashIn.find(dateFilter),
    CashOut.find(dateFilter),
    VendorBill.find({ ...dateFilter, status: { $ne: 'Cancelled' } }),
    Customer.find({ status: 'active' }),
    Vendor.find({ status: 'active' }),
    CashIn.find({}),
    CashOut.find({}),
  ]);

  // Revenue & Collections
  const totalBilledSales = periodBills.reduce((acc, b) => acc + (b.totalAmount || 0), 0);
  const totalCashIn = periodCashIn.reduce((acc, c) => acc + (c.amount || 0), 0);

  // Outstanding Balances (All-time receivables/payables)
  const totalCustomerReceivables = allCustomers.reduce((acc, c) => acc + (c.dueBalance > 0 ? c.dueBalance : 0), 0);
  const totalVendorPayables = allVendors.reduce((acc, v) => acc + (v.dueBalance > 0 ? v.dueBalance : 0), 0);

  // Cost of Goods Sold (Direct Costs / Sales Expenses)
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

  // Gross Profit = Product Calculation (Sales) - Direct Costs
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
    expenseByCategory[exp.type] = (expenseByCategory[exp.type] || 0) + exp.amount;
  }

  const salariesPaid = expenseByCategory['salary'] || 0;
  const showroomRent = expenseByCategory['showroom_rent'] || 0;
  const utilities = (expenseByCategory['electricity_bill'] || 0) +
                    (expenseByCategory['wasa_bill'] || 0) +
                    (expenseByCategory['mobile_bill'] || 0);

  const totalOperatingExpenses = Object.values(expenseByCategory).reduce((acc, val) => acc + val, 0);

  // Net Profit = Gross Profit - Office Expenses
  const netProfit = Number((grossProfit - totalOperatingExpenses).toFixed(2));
  const netMarginPercent = totalBilledSales > 0 ? Number(((netProfit / totalBilledSales) * 100).toFixed(1)) : 0;

  // Liquidity (Cash vs Bank)
  const totalCashCollectedAllTime = allTimeCashIn.reduce((acc, c) => acc + c.amount, 0);
  const totalCashDisbursedAllTime = allTimeCashOut.reduce((acc, c) => acc + c.amount, 0);
  const netLiquidBalance = Number((totalCashCollectedAllTime - totalCashDisbursedAllTime).toFixed(2));

  // Employee Loan Receivables
  const totalEmployeeLoanGiven = allTimeCashOut
    .filter((c) => c.type === 'employee_loan')
    .reduce((acc, c) => acc + (c.amount || 0), 0);
  const totalEmployeeLoanReturned = allTimeCashIn
    .filter((c) => c.type === 'employee_loan_return')
    .reduce((acc, c) => acc + (c.amount || 0), 0);
  const totalEmployeeLoanReceivables = Math.max(0, Number((totalEmployeeLoanGiven - totalEmployeeLoanReturned).toFixed(2)));

  return {
    period,
    range: { start, end },
    revenue: {
      totalBilledSales: Number(totalBilledSales.toFixed(2)),
      totalCashCollected: Number(totalCashIn.toFixed(2)),
      totalCustomerReceivables: Number(totalCustomerReceivables.toFixed(2)),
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
      totalOperatingExpenses: Number(totalOperatingExpenses.toFixed(2)),
    },
    liabilities: {
      totalVendorPayables: Number(totalVendorPayables.toFixed(2)),
    },
    liquidity: {
      netLiquidBalance,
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
  const BankTransfer = require('../models/BankTransfer');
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

  const openingBalance = Number((openingCash + openingBank).toFixed(2));
  const totalCashIn = Number((cashInCash + cashInBank).toFixed(2));
  const totalCashOut = Number((cashOutCash + cashOutBank).toFixed(2));
  const netMovement = Number((totalCashIn - totalCashOut).toFixed(2));
  const closingCash = Number((openingCash + cashInCash - cashOutCash).toFixed(2));
  const closingBank = Number((openingBank + cashInBank - cashOutBank).toFixed(2));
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
