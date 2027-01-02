import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
  inject,
  OnInit,
  AfterViewInit,
  OnDestroy,
  effect,
} from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import Chart from 'chart.js/auto';

import { AttendanceService } from '../../core/services/attendance.service';
import { EmployeeService } from '../../core/services/employee.service';
import { CommercialService } from '../../core/services/commercial.service';
import { LeaveService } from '../../core/services/leave.service';

export interface ExpenseChildItem {
  label: string;
  cur: number;
  prev: number;
}

export interface ExpenseRow {
  label: string;
  cur: number;
  prev: number;
  bold?: boolean;
  kids?: ExpenseChildItem[];
}

export interface ExpenseGroup {
  name: string;
  totalCur: number;
  totalPrev: number;
  rows: ExpenseRow[];
  chartSlices: { label: string; value: number; color: string; percent: string }[];
}

export interface BankAccount {
  name: string;
  balance: number;
  percent: number;
}

@Component({
  selector: 'wfm-dashboard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterLink, DatePipe, DecimalPipe],
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss'],
})
export class DashboardComponent implements OnInit, AfterViewInit, OnDestroy {
  private attendanceService = inject(AttendanceService);
  private employeeService = inject(EmployeeService);
  private commercialService = inject(CommercialService);
  private leaveService = inject(LeaveService);

  readonly months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  readonly currentMonthIdx = new Date().getMonth(); // 0-indexed

  readonly currentYear = new Date().getFullYear();

  // Active state
  readonly activeTab = signal<'accounting' | 'hr' | 'operations'>('accounting');
  // Filter values: 'cur' | 'all' | 'year:2026' | 'month:2026:12'
  readonly selectedFilter = signal<string>('cur');
  readonly isLoading = signal<boolean>(true);

  // Real Database Signals
  readonly realSummary = signal<any>(null);
  readonly realBills = signal<any[]>([]);
  readonly realVendorBills = signal<any[]>([]);
  readonly realVendors = signal<any[]>([]);
  readonly realClients = signal<any[]>([]);
  readonly realProducts = signal<any[]>([]);
  readonly realProjects = signal<any[]>([]);
  readonly realCashIn = signal<any[]>([]);
  readonly realCashOut = signal<any[]>([]);
  readonly realEmployees = signal<any[]>([]);
  readonly realAttendance = signal<any[]>([]);
  readonly realLeaves = signal<any[]>([]);

  readonly availableYears = computed<number[]>(() => {
    const fromApi = this.realSummary()?.availableYears;
    if (Array.isArray(fromApi) && fromApi.length > 0) return fromApi;
    return [this.currentYear, this.currentYear - 1];
  });

  readonly parsedFilter = computed(() => {
    const val = this.selectedFilter();
    if (val === 'all') {
      return { mode: 'all' as const, year: this.currentYear, month: this.currentMonthIdx + 1 };
    }
    if (val.startsWith('year:')) {
      const y = Number(val.split(':')[1]) || this.currentYear;
      return { mode: 'year' as const, year: y, month: 12 };
    }
    if (val.startsWith('month:')) {
      const parts = val.split(':');
      const y = Number(parts[1]) || this.currentYear;
      const m = Number(parts[2]) || this.currentMonthIdx + 1;
      return { mode: 'month' as const, year: y, month: m };
    }
    return { mode: 'month' as const, year: this.currentYear, month: this.currentMonthIdx + 1 };
  });

  readonly effectiveMonthIdx = computed(() => this.parsedFilter().month - 1);

  readonly effectiveMonthName = computed(() => {
    const pf = this.parsedFilter();
    if (pf.mode === 'all') return 'All Time';
    if (pf.mode === 'year') return `Year ${pf.year}`;
    return `${this.months[pf.month - 1]} ${pf.year}`;
  });

  readonly comparisonLabel = computed(() => {
    const pf = this.parsedFilter();
    if (pf.mode === 'all') return '—';
    if (pf.mode === 'year') return `Year ${pf.year - 1}`;
    const prevIdx = pf.month === 1 ? 11 : pf.month - 2;
    const prevYr = pf.month === 1 ? pf.year - 1 : pf.year;
    return `${this.months[prevIdx]} ${prevYr}`;
  });

  readonly subtitle = computed(() => {
    const tab = this.activeTab();
    if (tab === 'accounting') return 'Live accounts, sales, purchases and cash position from database';
    if (tab === 'hr') return 'Live workforce, attendance, leaves and payroll from database';
    return 'Live customers, active projects and inventory from database';
  });

  // Dynamic Accounting Data computed from server-side full-DB summary (with safe client fallbacks)
  readonly accountingData = computed(() => {
    const m = this.effectiveMonthIdx();
    const prevM = m > 0 ? m - 1 : 11;

    const summary = this.realSummary();
    const bills = this.realBills();
    const vendorBills = this.realVendorBills();
    const vendors = this.realVendors();
    const clients = this.realClients();
    const cashInList = this.realCashIn();
    const cashOutList = this.realCashOut();

    // Sales & Profit across 4 periods + active filter totals from server-side full-DB aggregates
    const sbp = summary?.salesByPeriod;
    const pbp = summary?.profitByPeriod;
    const active = summary?.activeTotals;

    const sales = Number(active?.sales ?? sbp?.thisMonth ?? summary?.revenue?.totalBilledSales ?? 0);
    const prevSales = Number(active?.prevSales ?? sbp?.prevMonth ?? 0);
    const salesYear = Number(sbp?.thisYear ?? sales);
    const salesPrevYear = Number(sbp?.prevYear ?? 0);

    // Real Receivables, Payables & Petty Cash
    const customerDue = Number(
      summary?.revenue?.totalCustomerReceivables ??
        clients.reduce((s, c) => s + (Number(c.dueBalance) > 0 ? Number(c.dueBalance) : 0), 0),
    );
    const vendorDue = Number(
      summary?.liabilities?.totalVendorPayables ??
        vendors.reduce((s, v) => s + (Number(v.dueBalance) > 0 ? Number(v.dueBalance) : 0), 0),
    );
    const pettyCash = Number(summary?.liquidity?.pettyCashBalance ?? 0);

    // Expense Comparison helper across ALL CashOut types (This Month vs Previous Month)
    const expComp: Record<string, { thisMonth: number; prevMonth: number }> = summary?.expensesComparison || {};
    const expCur = (types: string[]) => types.reduce((s, t) => s + (Number(expComp[t]?.thisMonth) || 0), 0);
    const expPrev = (types: string[]) => types.reduce((s, t) => s + (Number(expComp[t]?.prevMonth) || 0), 0);

    // Real Material Purchases (Vendor Bills net purchases for selected month)
    const purchase = Number(summary?.directCosts?.materialPurchases ?? expCur(['purchase']));
    const prevPurchase = Number(expPrev(['purchase']));

    const totalExpCur = Object.entries(expComp)
      .filter(([k]) => !['withdraw_profit', 'petty_cash'].includes(k))
      .reduce((s, [, v]) => s + (Number(v?.thisMonth) || 0), 0);
    const totalExpPrev = Object.entries(expComp)
      .filter(([k]) => !['withdraw_profit', 'petty_cash'].includes(k))
      .reduce((s, [, v]) => s + (Number(v?.prevMonth) || 0), 0);

    // Real Profit (Gross/Bill Profit matches Odoo dashboard; Net Profit deducts operating overheads)
    const monthlyProfit = Number(active?.profit ?? pbp?.thisMonth ?? summary?.profitability?.grossProfit ?? 0);
    const prevProfit = Number(active?.prevProfit ?? pbp?.prevMonth ?? 0);
    const profitYear = Number(pbp?.thisYear ?? monthlyProfit);
    const profitPrevYear = Number(pbp?.prevYear ?? 0);
    const netProfit = Number(summary?.profitability?.netProfit ?? monthlyProfit);

    // Real Liquid Balances & Per-Bank Accounts (CashIn - CashOut +/- Confirmed BankTransfers)
    const totalBalance = Number(
      summary?.liquidity?.netLiquidBalance ??
        (cashInList.reduce((s, ci) => s + (Number(ci.amount) || 0), 0) -
          cashOutList.reduce((s, co) => s + (Number(co.amount) || 0), 0)),
    );

    const bankAccounts: BankAccount[] = Array.isArray(summary?.liquidity?.bankAccounts) && summary.liquidity.bankAccounts.length > 0
      ? summary.liquidity.bankAccounts.map((b: any) => ({
          name: b.name,
          balance: Number(b.balance) || 0,
          percent: Number(b.percent) || 0,
        }))
      : [
          { name: 'Cash', balance: totalBalance, percent: totalBalance > 0 ? 100 : 0 },
        ];

    const expGroups: ExpenseGroup[] = [
      {
        name: 'Sales & Direct Expenses',
        totalCur: 0,
        totalPrev: 0,
        rows: [
          { label: 'Purchase Payment', cur: expCur(['purchase']), prev: expPrev(['purchase']) },
          { label: 'Transport Charge', cur: expCur(['transport']), prev: expPrev(['transport']) },
          { label: 'Fitting & Patty Charge', cur: expCur(['fitting_charge']), prev: expPrev(['fitting_charge']) },
          { label: 'Petty Box Charge', cur: expCur(['petty_box']), prev: expPrev(['petty_box']) },
          { label: 'Sales Commission', cur: expCur(['commission']), prev: expPrev(['commission']) },
          { label: 'Sales Return', cur: expCur(['sales_return', 'return']), prev: expPrev(['sales_return', 'return']) },
          { label: 'Stock Purpose Payment', cur: expCur(['stock_purpose_payment']), prev: expPrev(['stock_purpose_payment']) },
        ],
        chartSlices: [],
      },
      {
        name: 'Showroom & Office Expenses',
        totalCur: 0,
        totalPrev: 0,
        rows: [
          { label: 'Showroom / Daily Necessity', cur: expCur(['daily_necessity', 'showroom_expense']), prev: expPrev(['daily_necessity', 'showroom_expense']) },
          { label: 'Operating Expense', cur: expCur(['operating_expense']), prev: expPrev(['operating_expense']) },
          { label: 'Other Expense', cur: expCur(['others']), prev: expPrev(['others']) },
          { label: 'Entertainment', cur: expCur(['entertainment', 'guest_hospitality', 'employee_entertainment']), prev: expPrev(['entertainment', 'guest_hospitality', 'employee_entertainment']) },
          { label: 'Conveyance', cur: expCur(['conveyance']), prev: expPrev(['conveyance']) },
          { label: 'Electricity Bill', cur: expCur(['electricity_bill']), prev: expPrev(['electricity_bill']) },
          { label: 'WASA Bill', cur: expCur(['wasa_bill']), prev: expPrev(['wasa_bill']) },
          { label: 'VAT & Tax', cur: expCur(['vat']), prev: expPrev(['vat']) },
        ],
        chartSlices: [],
      },
      {
        name: 'Overheads & Admin',
        totalCur: 0,
        totalPrev: 0,
        rows: [
          { label: 'Employee Salaries', cur: expCur(['salary']), prev: expPrev(['salary']) },
          { label: 'Showroom Rent', cur: expCur(['showroom_rent']), prev: expPrev(['showroom_rent']) },
          { label: 'Mobile & Internet Bill', cur: expCur(['mobile_bill']), prev: expPrev(['mobile_bill']) },
          { label: 'Bank Charges', cur: expCur(['bank_charge']), prev: expPrev(['bank_charge']) },
          { label: 'Business Association Fee', cur: expCur(['business_association_fee']), prev: expPrev(['business_association_fee']) },
        ],
        chartSlices: [],
      },
    ];

    const slicePalette = ['#0f766e', '#d7a13c', '#189a5a', '#e0394a', '#e0932e', '#64748b', '#0f172a', '#0284c7'];

    expGroups.forEach((g) => {
      g.totalCur = g.rows.reduce((sum, r) => sum + r.cur, 0);
      g.totalPrev = g.rows.reduce((sum, r) => sum + r.prev, 0);

      const validRows = g.rows.filter((r) => r.cur > 0);
      if (validRows.length > 0) {
        g.chartSlices = validRows.map((r, i) => ({
          label: r.label,
          value: r.cur,
          color: slicePalette[i % slicePalette.length],
          percent: g.totalCur > 0 ? ((r.cur / g.totalCur) * 100).toFixed(1) + '%' : '0.0%',
        }));
      } else {
        g.chartSlices = [{ label: 'No expenses recorded', value: 1, color: '#e8ecf2', percent: '100%' }];
      }
    });

    // Flat 15-row Expenses Comparison Table (Previous vs Current Period)
    const flatExpenses = [
      { label: 'Purchase Payment', prev: expPrev(['purchase']), cur: expCur(['purchase']) },
      { label: 'Transport Charge', prev: expPrev(['transport']), cur: expCur(['transport']) },
      { label: 'Fitting Charge', prev: expPrev(['fitting_charge']), cur: expCur(['fitting_charge']) },
      { label: 'Petti Box Charge', prev: expPrev(['petty_box']), cur: expCur(['petty_box']) },
      { label: 'Sales Commission', prev: expPrev(['commission']), cur: expCur(['commission']) },
      { label: 'Sales Return', prev: expPrev(['sales_return', 'return']), cur: expCur(['sales_return', 'return']) },
      { label: 'Stock Purpose', prev: expPrev(['stock_purpose_payment']), cur: expCur(['stock_purpose_payment']) },
      { label: 'Showroom Expense', prev: expPrev(['daily_necessity', 'showroom_expense']), cur: expCur(['daily_necessity', 'showroom_expense']) },
      { label: 'Operating Expense', prev: expPrev(['operating_expense']), cur: expCur(['operating_expense']) },
      { label: 'Other Expense', prev: expPrev(['others']), cur: expCur(['others']) },
      { label: 'Entertainment', prev: expPrev(['entertainment', 'guest_hospitality', 'employee_entertainment']), cur: expCur(['entertainment', 'guest_hospitality', 'employee_entertainment']) },
      { label: 'Conveyance', prev: expPrev(['conveyance']), cur: expCur(['conveyance']) },
      { label: 'Electricity Bill', prev: expPrev(['electricity_bill']), cur: expCur(['electricity_bill']) },
      { label: 'WASA Bill', prev: expPrev(['wasa_bill']), cur: expCur(['wasa_bill']) },
      { label: 'VAT', prev: expPrev(['vat']), cur: expCur(['vat']) },
    ];
    const flatExpensesPrevTotal = flatExpenses.reduce((s, r) => s + r.prev, 0);
    const flatExpensesCurTotal = flatExpenses.reduce((s, r) => s + r.cur, 0);

    const salesPeriod = [
      { period: 'This Month', amount: Number(sbp?.thisMonth ?? sales) },
      { period: 'Previous Month', amount: Number(sbp?.prevMonth ?? prevSales) },
      { period: `Year ${summary?.selectedYear ?? this.currentYear}`, amount: salesYear },
      { period: `Year ${(summary?.selectedYear ?? this.currentYear) - 1}`, amount: salesPrevYear },
    ];

    const profitPeriod = [
      { period: 'This Month', amount: Number(pbp?.thisMonth ?? monthlyProfit) },
      { period: 'Previous Month', amount: Number(pbp?.prevMonth ?? prevProfit) },
      { period: `Year ${summary?.selectedYear ?? this.currentYear}`, amount: profitYear },
      { period: `Year ${(summary?.selectedYear ?? this.currentYear) - 1}`, amount: profitPrevYear },
    ];

    // Real Recent Sales directly from bills collection
    const recentSales = bills.slice(0, 8).map((b) => ({
      no: b.billNumber,
      customer: b.customerId?.name || 'Customer',
      date: b.date ? new Date(b.date).toISOString().slice(0, 10) : new Date(b.createdAt).toISOString().slice(0, 10),
      amount: b.totalAmount || 0,
      status: b.paymentState === 'paid' ? 'Paid' : b.paymentState === 'partial' ? 'Partial' : 'Pending',
    }));

    // Real Recent Purchases directly from vendorBills collection
    const recentPurchases = vendorBills.slice(0, 8).map((vb) => ({
      no: vb.billNumber,
      supplier: vb.vendorId?.name || 'Supplier',
      date: vb.date ? new Date(vb.date).toISOString().slice(0, 10) : new Date(vb.createdAt).toISOString().slice(0, 10),
      amount: vb.netAmount || vb.totalAmount || 0,
      status: vb.status || 'Draft',
    }));

    const employeeLoan = Number(summary?.revenue?.totalEmployeeLoanReceivables ?? 0);
    const totalBillsCount = Number(summary?.counts?.bills ?? bills.length);
    const totalVendorBillsCount = Number(summary?.counts?.vendorBills ?? vendorBills.length);
    const chartYear = Number(summary?.monthlySeries?.year ?? this.parsedFilter().year);

    return {
      sales,
      prevSales,
      purchase,
      prevPurchase,
      customerDue,
      vendorDue,
      pettyCash,
      employeeLoan,
      totalExpCur,
      totalExpPrev,
      monthlyProfit,
      prevProfit,
      netProfit,
      totalBalance,
      bankAccounts,
      expGroups,
      flatExpenses,
      flatExpensesPrevTotal,
      flatExpensesCurTotal,
      salesPeriod,
      profitPeriod,
      recentSales,
      recentPurchases,
      totalBillsCount,
      totalVendorBillsCount,
      prevMonthLabel: this.comparisonLabel(),
      curPeriodLabel: this.effectiveMonthName(),
      chartYear,
      filterMode: summary?.filterMode ?? this.parsedFilter().mode,
    };
  });

  // Dynamic HR Data computed from REAL backend data
  readonly hrData = computed(() => {
    const employees = this.realEmployees();
    const attList = this.realAttendance();
    const leaves = this.realLeaves();

    const totalEmployees = employees.length;
    let presentToday = 0;
    let lateArrivals = 0;
    let absentToday = 0;
    let onLeaveToday = 0;

    attList.forEach((a: any) => {
      const st = (a.status || '').toLowerCase();
      if (st === 'present' || st === 'on time') presentToday++;
      else if (st === 'late') {
        presentToday++;
        lateArrivals++;
      } else if (st === 'absent') absentToday++;
      else if (st === 'on leave' || st === 'leave') onLeaveToday++;
    });

    const attendanceRate = totalEmployees > 0 ? Math.round((presentToday / totalEmployees) * 100) : 0;
    const grossSalary = employees.reduce((s, e) => s + (Number(e.salary) || 0), 0);

    // Departments breakdown from real employee data
    const deptMap: { [key: string]: number } = {};
    employees.forEach((e) => {
      const dept = e.department || e.designation || 'General Staff';
      deptMap[dept] = (deptMap[dept] || 0) + 1;
    });
    const departments = Object.keys(deptMap).map((k) => ({ name: k, count: deptMap[k] }));

    const attBreakdown = [
      { status: 'Present', count: presentToday, color: '#189a5a' },
      { status: 'Late', count: lateArrivals, color: '#e0932e' },
      { status: 'Half Day', count: 0, color: '#2e5fe8' },
      { status: 'On Leave', count: onLeaveToday, color: '#8a93a6' },
      { status: 'Absent', count: absentToday, color: '#e0394a' },
    ];

    const pendingLeaves = leaves.filter((l) => (l.status || '').toLowerCase() === 'pending').map((l) => ({
      employee: l.userId?.name || l.employeeName || 'Employee',
      dept: l.userId?.designation || 'Staff',
      type: l.leaveTypeId?.name || l.type || 'Leave',
      from: l.startDate ? new Date(l.startDate).toISOString().slice(0, 10) : '',
      days: l.days || 1,
      status: 'Pending',
    }));

    const recentlyJoined = [...employees]
      .sort((a, b) => new Date(b.createdAt || b.joiningDate || 0).getTime() - new Date(a.createdAt || a.joiningDate || 0).getTime())
      .slice(0, 6)
      .map((e) => ({
        id: e.id,
        name: e.name,
        desig: e.designation || e.role || 'Team Member',
        dept: e.department || 'Operations',
        join: e.joiningDate ? new Date(e.joiningDate).toISOString().slice(0, 10) : new Date(e.createdAt).toISOString().slice(0, 10),
        status: e.status === 'active' ? 'Active' : 'Inactive',
        photo: (e.name || 'EM').split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase(),
      }));

    return {
      totalEmployees,
      departmentsCount: departments.length,
      presentToday,
      attendanceRate,
      onLeaveToday,
      pendingLeavesCount: pendingLeaves.length,
      absentToday,
      lateArrivals,
      grossSalary,
      departments,
      attBreakdown,
      trendDates: ['Today'],
      trendRates: [attendanceRate],
      pendingLeaves,
      recentlyJoined,
    };
  });

  // Dynamic Operations Data computed from REAL backend data
  readonly opsData = computed(() => {
    const clients = this.realClients();
    const products = this.realProducts();
    const projects = this.realProjects();
    const bills = this.realBills();
    const cashInList = this.realCashIn();
    const vBills = this.realVendorBills();

    const totalCustomers = clients.length;

    // Active projects: standalone projects or distinct projects from bills
    let activeProjects = projects.filter((p) => p.status === 'In Progress').length;
    let totalProjects = projects.length;
    if (totalProjects === 0 && bills.length > 0) {
      activeProjects = bills.length;
      totalProjects = bills.length;
    }

    const stockValue = products.reduce((s, p) => s + (Number(p.stock) || 0) * (Number(p.unitPrice) || 0), 0);
    const totalSkus = products.length;

    const lowStockItems = products
      .filter((p) => (Number(p.stock) || 0) <= 5)
      .map((p) => ({
        sku: p.sku || 'SKU-' + p._id?.slice(-4),
        name: p.name,
        stock: Number(p.stock) || 0,
        min: 10,
        status: (Number(p.stock) || 0) === 0 ? 'Out of Stock' : 'Low Stock',
      }));

    const projectStatuses = [
      { status: 'Planning', count: 0, color: '#8a93a6' },
      { status: 'In Progress', count: activeProjects, color: '#2e5fe8' },
      { status: 'On Hold', count: 0, color: '#e0932e' },
      { status: 'Completed', count: 0, color: '#189a5a' },
      { status: 'Cancelled', count: 0, color: '#e0394a' },
    ];

    // Real dynamic activity timeline from actual events
    const activities: { time: string; text: string }[] = [];

    cashInList.slice(0, 3).forEach((ci) => {
      activities.push({
        time: ci.date ? new Date(ci.date).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Recent',
        text: `Customer collection ৳${Number(ci.amount).toLocaleString()} received from ${ci.customerId?.name || 'Customer'} (Ref: ${ci.receiptNumber || 'Receipt'})`,
      });
    });

    bills.slice(0, 3).forEach((b) => {
      activities.push({
        time: b.createdAt ? new Date(b.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Recent',
        text: `Invoice #${b.billNumber} created for ${b.customerId?.name || 'Customer'} (Total: ৳${Number(b.totalAmount).toLocaleString()})`,
      });
    });

    vBills.slice(0, 2).forEach((vb) => {
      activities.push({
        time: vb.createdAt ? new Date(vb.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Recent',
        text: `Vendor bill #${vb.billNumber} issued for ${vb.vendorId?.name || 'Supplier'} (৳${Number(vb.netAmount || vb.totalAmount).toLocaleString()})`,
      });
    });

    if (activities.length === 0) {
      activities.push({ time: 'Live', text: 'System ready — all operational modules connected to live database' });
    }

    return {
      totalCustomers,
      activeProjects,
      totalProjects,
      stockValue,
      totalSkus,
      lowStockCount: lowStockItems.length,
      lowStockItems,
      projectStatuses,
      activities,
    };
  });

  // Chart tracking instances
  private chartInstances: { [key: string]: Chart } = {};

  constructor() {
    effect(() => {
      const tab = this.activeTab();
      const filter = this.selectedFilter();
      // Track real data updates to trigger chart re-renders
      this.accountingData();
      this.hrData();
      this.opsData();

      setTimeout(() => this.rebuildCharts(), 80);
    });
  }

  ngOnInit() {
    this.loadAllRealData();
  }

  ngAfterViewInit() {
    this.rebuildCharts();
  }

  ngOnDestroy() {
    this.destroyCharts();
  }

  selectTab(tab: 'accounting' | 'hr' | 'operations') {
    this.activeTab.set(tab);
  }

  private fetchSummaryForCurrentFilter() {
    const pf = this.parsedFilter();
    if (pf.mode === 'all') {
      return this.commercialService.getFinancialSummary('all');
    }
    if (pf.mode === 'year') {
      return this.commercialService.getFinancialSummary('year', pf.year);
    }
    return this.commercialService.getFinancialSummary('this_month', pf.year, pf.month);
  }

  onMonthChange(event: Event) {
    const val = (event.target as HTMLSelectElement).value;
    this.selectedFilter.set(val);
    this.isLoading.set(true);
    this.fetchSummaryForCurrentFilter().pipe(catchError(() => of(null))).subscribe({
      next: (res) => {
        const payload = res?.data ?? res;
        if (payload && typeof payload === 'object' && 'revenue' in payload) {
          this.realSummary.set(payload);
        }
        this.isLoading.set(false);
      },
      error: () => this.isLoading.set(false),
    });
  }

  loadAllRealData() {
    this.isLoading.set(true);
    const todayStr = new Date().toISOString().split('T')[0];

    forkJoin({
      summary: this.fetchSummaryForCurrentFilter().pipe(catchError(() => of(null))),
      bills: this.commercialService.getBills().pipe(catchError(() => of({ data: [] }))),
      vendorBills: this.commercialService.getVendorBills().pipe(catchError(() => of({ data: [] }))),
      vendors: this.commercialService.getVendors().pipe(catchError(() => of({ data: [] }))),
      clients: this.commercialService.getClients().pipe(catchError(() => of({ data: [] }))),
      products: this.commercialService.getProducts().pipe(catchError(() => of({ data: [] }))),
      projects: this.commercialService.getProjects().pipe(catchError(() => of({ data: [] }))),
      cashIn: this.commercialService.getCashIn().pipe(catchError(() => of({ data: [] }))),
      cashOut: this.commercialService.getCashOut().pipe(catchError(() => of({ data: [] }))),
      employees: this.employeeService.list({ page: 1, limit: 100 }).pipe(catchError(() => of({ data: [] }))),
      attendance: this.attendanceService.daily(todayStr).pipe(catchError(() => of([]))),
      leaves: this.leaveService.getRequests().pipe(catchError(() => of([]))),
    }).subscribe({
      next: (results) => {
        const summaryPayload = results.summary?.data ?? results.summary;
        if (summaryPayload && typeof summaryPayload === 'object' && 'revenue' in summaryPayload) {
          this.realSummary.set(summaryPayload);
        }
        if (results.bills?.data) this.realBills.set(results.bills.data);
        if (results.vendorBills?.data) this.realVendorBills.set(results.vendorBills.data);
        if (results.vendors?.data) this.realVendors.set(results.vendors.data);
        if (results.clients?.data) this.realClients.set(results.clients.data);
        if (results.products?.data) this.realProducts.set(results.products.data);
        if (results.projects?.data) this.realProjects.set(results.projects.data);
        if (results.cashIn?.data) this.realCashIn.set(results.cashIn.data);
        if (results.cashOut?.data) this.realCashOut.set(results.cashOut.data);
        if (results.employees?.data) this.realEmployees.set(results.employees.data);
        if (Array.isArray(results.attendance)) this.realAttendance.set(results.attendance);
        if (Array.isArray(results.leaves)) this.realLeaves.set(results.leaves);

        this.isLoading.set(false);
      },
      error: () => this.isLoading.set(false),
    });
  }

  destroyCharts() {
    Object.keys(this.chartInstances).forEach((key) => {
      try {
        this.chartInstances[key]?.destroy();
      } catch { }
    });
    this.chartInstances = {};
  }

  rebuildCharts() {
    this.destroyCharts();
    const tab = this.activeTab();

    if (tab === 'accounting') {
      this.initAccountingCharts();
    } else if (tab === 'hr') {
      this.initHrCharts();
    } else if (tab === 'operations') {
      this.initOperationsCharts();
    }
  }

  private initAccountingCharts() {
    const data = this.accountingData();
    const bills = this.realBills();
    const vBills = this.realVendorBills();

    // 1. Expense Category Donuts from real grouped expenses
    data.expGroups.forEach((g, idx) => {
      const canvas = document.getElementById(`chartExp${idx}`) as HTMLCanvasElement;
      if (canvas && g.chartSlices.length > 0) {
        this.chartInstances[`exp${idx}`] = new Chart(canvas, {
          type: 'doughnut',
          data: {
            labels: g.chartSlices.map((s) => s.label),
            datasets: [
              {
                data: g.chartSlices.map((s) => s.value),
                backgroundColor: g.chartSlices.map((s) => s.color),
                borderWidth: 2,
                borderColor: '#ffffff',
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { display: false },
              tooltip: {
                callbacks: {
                  label: (ctx) => ` ${ctx.label}: ৳${Number(ctx.raw).toLocaleString()} (${g.chartSlices[ctx.dataIndex].percent})`,
                },
              },
            },
            cutout: '70%',
          },
        });
      }
    });

    // Compute monthly real sales and purchase aggregates (Jan - Dec) from server-side full-DB series
    const summary = this.realSummary();
    let monthlySales: number[];
    let monthlyPurchases: number[];
    if (Array.isArray(summary?.monthlySeries?.sales) && summary.monthlySeries.sales.length === 12) {
      monthlySales = summary.monthlySeries.sales;
    } else {
      monthlySales = new Array(12).fill(0);
      bills.forEach((b) => {
        const d = new Date(b.date || b.createdAt);
        if (d.getFullYear() === 2026) {
          monthlySales[d.getMonth()] += Number(b.totalAmount) || 0;
        }
      });
    }

    if (Array.isArray(summary?.monthlySeries?.purchases) && summary.monthlySeries.purchases.length === 12) {
      monthlyPurchases = summary.monthlySeries.purchases;
    } else {
      monthlyPurchases = new Array(12).fill(0);
      vBills.forEach((vb) => {
        const d = new Date(vb.date || vb.createdAt);
        if (d.getFullYear() === 2026) {
          monthlyPurchases[d.getMonth()] += Number(vb.netAmount || vb.totalAmount) || 0;
        }
      });
    }

    // 2. Sales Overview (Monthly Line Chart with Real Aggregates)
    const salesCanvas = document.getElementById('chartSales') as HTMLCanvasElement;
    if (salesCanvas) {
      this.chartInstances['sales'] = new Chart(salesCanvas, {
        type: 'line',
        data: {
          labels: this.months,
          datasets: [
            {
              label: 'Real Sales',
              data: monthlySales,
              borderColor: '#2e5fe8',
              backgroundColor: 'rgba(46, 95, 232, 0.12)',
              fill: true,
              tension: 0.38,
              pointRadius: 4,
              pointHoverRadius: 6,
              pointBackgroundColor: '#2e5fe8',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { display: false } },
            y: {
              grid: { color: '#f0f3f8' },
              ticks: { callback: (v) => `৳${Number(v).toLocaleString()}` },
            },
          },
        },
      });
    }

    // 3. Sales vs Purchase (Clustered Bar Chart with Real Aggregates)
    const vsCanvas = document.getElementById('chartVs') as HTMLCanvasElement;
    if (vsCanvas) {
      this.chartInstances['vs'] = new Chart(vsCanvas, {
        type: 'bar',
        data: {
          labels: this.months,
          datasets: [
            { label: 'Sales', data: monthlySales, backgroundColor: '#2e5fe8', borderRadius: 4 },
            { label: 'Purchase', data: monthlyPurchases, backgroundColor: '#d7a13c', borderRadius: 4 },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 12, font: { weight: 'bold' } } },
          },
          scales: {
            x: { grid: { display: false } },
            y: {
              grid: { color: '#f0f3f8' },
              ticks: { callback: (v) => `৳${Number(v).toLocaleString()}` },
            },
          },
        },
      });
    }
  }

  private initHrCharts() {
    const hr = this.hrData();

    // 1. Headcount by Department from real employee list
    const deptCanvas = document.getElementById('chartDept') as HTMLCanvasElement;
    if (deptCanvas && hr.departments.length > 0) {
      this.chartInstances['dept'] = new Chart(deptCanvas, {
        type: 'bar',
        data: {
          labels: hr.departments.map((d) => d.name),
          datasets: [
            {
              label: 'Headcount',
              data: hr.departments.map((d) => d.count),
              backgroundColor: '#2e5fe8',
              borderRadius: 5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { display: false }, ticks: { maxRotation: 40, font: { size: 11 } } },
            y: { grid: { color: '#f0f3f8' }, ticks: { precision: 0 } },
          },
        },
      });
    }

    // 2. Today's Attendance Donut from real daily attendance
    const attCanvas = document.getElementById('chartAtt') as HTMLCanvasElement;
    if (attCanvas) {
      this.chartInstances['att'] = new Chart(attCanvas, {
        type: 'doughnut',
        data: {
          labels: hr.attBreakdown.map((b) => b.status),
          datasets: [
            {
              data: hr.attBreakdown.map((b) => b.count),
              backgroundColor: hr.attBreakdown.map((b) => b.color),
              borderWidth: 2,
              borderColor: '#ffffff',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          cutout: '68%',
        },
      });
    }

    // 3. Attendance Rate Trend
    const trendCanvas = document.getElementById('chartAttTrend') as HTMLCanvasElement;
    if (trendCanvas) {
      this.chartInstances['trend'] = new Chart(trendCanvas, {
        type: 'line',
        data: {
          labels: hr.trendDates,
          datasets: [
            {
              label: 'Attendance %',
              data: hr.trendRates,
              borderColor: '#189a5a',
              backgroundColor: 'rgba(24, 154, 90, 0.12)',
              fill: true,
              tension: 0.35,
              pointRadius: 5,
              pointBackgroundColor: '#189a5a',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { display: false } },
            y: {
              min: 0,
              max: 100,
              grid: { color: '#f0f3f8' },
              ticks: { callback: (v) => `${v}%` },
            },
          },
        },
      });
    }
  }

  private initOperationsCharts() {
    const ops = this.opsData();

    // Project Status Donut from real projects
    const projCanvas = document.getElementById('chartProj') as HTMLCanvasElement;
    if (projCanvas) {
      this.chartInstances['proj'] = new Chart(projCanvas, {
        type: 'doughnut',
        data: {
          labels: ops.projectStatuses.map((s) => s.status),
          datasets: [
            {
              data: ops.projectStatuses.map((s) => s.count),
              backgroundColor: ops.projectStatuses.map((s) => s.color),
              borderWidth: 2,
              borderColor: '#ffffff',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          cutout: '68%',
        },
      });
    }
  }

  exportSummary() {
    const tab = this.activeTab();
    let csvContent = 'data:text/csv;charset=utf-8,';

    if (tab === 'accounting') {
      const data = this.accountingData();
      csvContent += 'Real Accounting Summary - ' + this.effectiveMonthName() + ' 2026\r\n';
      csvContent += 'Monthly Sales,' + data.sales + '\r\n';
      csvContent += 'Monthly Purchase,' + data.purchase + '\r\n';
      csvContent += 'Customer Receivables,' + data.customerDue + '\r\n';
      csvContent += 'Vendor Payables,' + data.vendorDue + '\r\n';
      csvContent += 'Total Expenses,' + data.totalExpCur + '\r\n';
      csvContent += 'Monthly Profit,' + data.monthlyProfit + '\r\n';
      csvContent += 'Net Profit,' + data.netProfit + '\r\n';
      csvContent += 'Total Bank & Cash Balance,' + data.totalBalance + '\r\n';
    } else if (tab === 'hr') {
      const hr = this.hrData();
      csvContent += 'Real HR Workforce Summary\r\n';
      csvContent += 'Total Headcount,' + hr.totalEmployees + '\r\n';
      csvContent += 'Present Today,' + hr.presentToday + '\r\n';
      csvContent += 'Attendance Rate,' + hr.attendanceRate + '%\r\n';
      csvContent += 'Monthly Payroll,' + hr.grossSalary + '\r\n';
    } else {
      const ops = this.opsData();
      csvContent += 'Real Operations Summary\r\n';
      csvContent += 'Total Customers,' + ops.totalCustomers + '\r\n';
      csvContent += 'Active Projects,' + ops.activeProjects + '\r\n';
      csvContent += 'Stock Value,' + ops.stockValue + '\r\n';
    }

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `InteriorCounsel_Real_${tab}_summary.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  printSummary() {
    window.print();
  }
}
