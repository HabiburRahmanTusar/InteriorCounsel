import { Component, ChangeDetectionStrategy, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';

import { CommercialService } from '../../../core/services/commercial.service';
import { ExportService } from '../../../core/services/export.service';
import { DateInputComponent } from '../../../shared/components/date-input/date-input.component';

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

@Component({
  selector: 'wfm-topsheet',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent],
  templateUrl: './topsheet.component.html',
})
export class TopsheetComponent implements OnInit {
  private commercialService = inject(CommercialService);
  private exportService = inject(ExportService);
  private toastr = inject(ToastrService);

  readonly loading = signal(true);
  readonly usingFallback = signal(false);
  readonly selectedDate = signal(this.getTodayIso());
  readonly sheet = signal<any | null>(null);

  readonly balances = computed(() => this.sheet()?.balances || {});
  readonly kpis = computed(() => this.sheet()?.kpis || {});
  readonly attendance = computed(() => this.sheet()?.attendance || null);
  readonly expenseByCategory = computed<any[]>(() => this.sheet()?.expenseByCategory || []);
  readonly cashInRows = computed<any[]>(() => this.sheet()?.cashInRows || []);
  readonly cashOutRows = computed<any[]>(() => this.sheet()?.cashOutRows || []);
  readonly bills = computed<any[]>(() => this.sheet()?.bills || []);
  readonly vendorBills = computed<any[]>(() => this.sheet()?.vendorBills || []);
  readonly transfers = computed<any[]>(() => this.sheet()?.transfers || []);

  readonly displayDateLabel = computed(() => {
    const iso = this.selectedDate();
    if (!iso) return '—';
    const d = new Date(`${iso}T00:00:00`);
    if (isNaN(d.getTime())) return iso;
    const dayName = d.toLocaleDateString('en-US', { weekday: 'long' });
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dayName}, ${dd}/${mm}/${yyyy}`;
  });

  readonly shortDateLabel = computed(() => {
    const iso = this.selectedDate();
    if (!iso) return '—';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  });

  ngOnInit(): void {
    this.loadTopSheet();
  }

  private getTodayIso(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private toIsoDate(val: any): string {
    if (!val) return '';
    const s = String(val);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = new Date(val);
    if (isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  private isCash(method?: string): boolean {
    return String(method || 'cash').toLowerCase() === 'cash';
  }

  onDateChange(date: string): void {
    if (!date) return;
    this.selectedDate.set(date);
    this.loadTopSheet();
  }

  shiftDay(delta: number): void {
    const d = new Date(`${this.selectedDate()}T00:00:00`);
    d.setDate(d.getDate() + delta);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    this.selectedDate.set(`${y}-${m}-${day}`);
    this.loadTopSheet();
  }

  goToday(): void {
    this.selectedDate.set(this.getTodayIso());
    this.loadTopSheet();
  }

  loadTopSheet(): void {
    const targetDate = this.selectedDate();
    this.loading.set(true);
    this.usingFallback.set(false);

    this.commercialService.getDailyTopSheet(targetDate).subscribe({
      next: (res) => {
        const data = res?.data || res;
        this.sheet.set(data || null);
        this.loading.set(false);
      },
      error: (err) => {
        if (err?.status === 404 || err?.status === 0) {
          this.loadClientFallback(targetDate);
          return;
        }
        this.toastr.error(err?.error?.message || 'Failed to load daily top sheet');
        this.loading.set(false);
      },
    });
  }

  private loadClientFallback(targetDate: string): void {
    this.usingFallback.set(true);
    forkJoin({
      cashInRes: this.commercialService.getCashIn({ limit: 500 }).pipe(catchError(() => of({ data: [] }))),
      cashOutRes: this.commercialService.getCashOut({ limit: 500 }).pipe(catchError(() => of({ data: [] }))),
      billsRes: this.commercialService.getBills({ limit: 500 }).pipe(catchError(() => of({ data: [] }))),
      vendorBillsRes: this.commercialService.getVendorBills({ limit: 500 }).pipe(catchError(() => of({ data: [] }))),
      transfersRes: this.commercialService.getTransfers({ limit: 200 }).pipe(catchError(() => of({ data: [] }))),
    }).subscribe({
      next: ({ cashInRes, cashOutRes, billsRes, vendorBillsRes, transfersRes }) => {
        const allIn: any[] = cashInRes?.data || [];
        const allOut: any[] = cashOutRes?.data || [];
        const allBills: any[] = billsRes?.data || [];
        const allVendorBills: any[] = vendorBillsRes?.data || [];
        const allTransfers: any[] = transfersRes?.data || [];

        let openingCash = 0;
        let openingBank = 0;
        let cashInCash = 0;
        let cashInBank = 0;
        let cashOutCash = 0;
        let cashOutBank = 0;
        let officeExpensesTotal = 0;

        const dayCashIn: any[] = [];
        for (const r of allIn) {
          const d = this.toIsoDate(r.date || r.createdAt);
          const amt = Number(r.amount) || 0;
          if (d && d < targetDate) {
            if (this.isCash(r.paymentMethod)) openingCash += amt;
            else openingBank += amt;
          } else if (d === targetDate) {
            dayCashIn.push(r);
            if (this.isCash(r.paymentMethod)) cashInCash += amt;
            else cashInBank += amt;
          }
        }

        const catMap = new Map<string, { category: string; count: number; total: number }>();
        const dayCashOut: any[] = [];
        for (const r of allOut) {
          const d = this.toIsoDate(r.date || r.createdAt);
          const amt = Number(r.amount) || 0;
          if (d && d < targetDate) {
            if (this.isCash(r.paymentMethod)) openingCash -= amt;
            else openingBank -= amt;
          } else if (d === targetDate) {
            dayCashOut.push(r);
            if (this.isCash(r.paymentMethod)) cashOutCash += amt;
            else cashOutBank += amt;
            if (OFFICE_EXPENSE_TYPES.has(r.type)) officeExpensesTotal += amt;
            const key = r.expenseCategory || r.type || 'others';
            const prev = catMap.get(key) || { category: key, count: 0, total: 0 };
            prev.count += 1;
            prev.total = Number((prev.total + amt).toFixed(2));
            catMap.set(key, prev);
          }
        }

        const dayBills = allBills.filter((b) => b.status !== 'Cancelled' && this.toIsoDate(b.date || b.createdAt) === targetDate);
        const dayVendorBills = allVendorBills.filter((vb) => vb.status !== 'Cancelled' && this.toIsoDate(vb.date || vb.createdAt) === targetDate);
        const dayTransfers = allTransfers.filter((t) => this.toIsoDate(t.date || t.createdAt) === targetDate);

        const openingBalance = Number((openingCash + openingBank).toFixed(2));
        const totalCashIn = Number((cashInCash + cashInBank).toFixed(2));
        const totalCashOut = Number((cashOutCash + cashOutBank).toFixed(2));
        const netMovement = Number((totalCashIn - totalCashOut).toFixed(2));
        const closingCash = Number((openingCash + cashInCash - cashOutCash).toFixed(2));
        const closingBank = Number((openingBank + cashInBank - cashOutBank).toFixed(2));
        const closingBalance = Number((openingBalance + netMovement).toFixed(2));

        const salesTotal = Number(dayBills.reduce((acc, b) => acc + (Number(b.totalAmount) || 0), 0).toFixed(2));
        const salesCollected = Number(dayBills.reduce((acc, b) => acc + (Number(b.totalCashIn) || 0), 0).toFixed(2));
        const purchaseTotal = Number(
          dayVendorBills.reduce((acc, vb) => {
            const net = vb.netAmount !== undefined && vb.netAmount !== null
              ? Number(vb.netAmount)
              : Math.max(0, (Number(vb.totalAmount) || 0) - (Number(vb.discountAmount) || 0));
            return acc + (isNaN(net) ? 0 : net);
          }, 0).toFixed(2)
        );

        this.sheet.set({
          date: targetDate,
          balances: {
            openingCash,
            openingBank,
            openingBalance,
            cashInCash,
            cashInBank,
            totalCashIn,
            cashOutCash,
            cashOutBank,
            totalCashOut,
            netMovement,
            closingCash,
            closingBank,
            closingBalance,
          },
          kpis: {
            salesCount: dayBills.length,
            salesTotal,
            salesCollected,
            salesDue: Math.max(0, Number((salesTotal - salesCollected).toFixed(2))),
            purchaseCount: dayVendorBills.length,
            purchaseTotal,
            officeExpensesTotal: Number(officeExpensesTotal.toFixed(2)),
            transferCount: dayTransfers.length,
            transferTotal: Number(dayTransfers.reduce((acc, t) => acc + (Number(t.amount) || 0), 0).toFixed(2)),
          },
          attendance: null,
          expenseByCategory: Array.from(catMap.values()).sort((a, b) => b.total - a.total),
          cashInRows: dayCashIn,
          cashOutRows: dayCashOut,
          bills: dayBills,
          vendorBills: dayVendorBills,
          transfers: dayTransfers,
        });
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toastr.error('Failed to compute daily top sheet');
      },
    });
  }

  formatType(val?: string): string {
    if (!val) return 'Other';
    return String(val)
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  getCashInSource(r: any): string {
    if (r?.customerId?.name) return r.customerId.name;
    if (r?.customerId?.companyName) return r.customerId.companyName;
    if (r?.employeeId?.name) return r.employeeId.name;
    if (r?.receivedByName) return r.receivedByName;
    return this.formatType(r?.type);
  }

  getCashOutPayee(r: any): string {
    if (r?.vendorId?.name) return r.vendorId.name;
    if (r?.employeeId?.name) return r.employeeId.name;
    if (r?.recipientName) return r.recipientName;
    if (r?.receivedByName) return r.receivedByName;
    return '—';
  }

  printSheet(): void {
    window.print();
  }

  exportExcel(): void {
    const b = this.balances();
    const rows: any[] = [
      ['Opening Balance', '—', '—', 'Summary', b.openingBalance || 0],
      ['Total Cash In (+)', '—', '—', 'Summary', b.totalCashIn || 0],
      ['Total Cash Out (-)', '—', '—', 'Summary', b.totalCashOut || 0],
      ['Closing Balance', '—', '—', 'Summary', b.closingBalance || 0],
    ];

    for (const r of this.cashInRows()) {
      rows.push([
        'Cash In',
        r.receiptNumber || '—',
        this.getCashInSource(r),
        String(r.paymentMethod || 'cash').toUpperCase(),
        Number(r.amount) || 0,
      ]);
    }
    for (const r of this.cashOutRows()) {
      rows.push([
        `Cash Out (${this.formatType(r.type)})`,
        r.voucherNumber || '—',
        this.getCashOutPayee(r),
        String(r.paymentMethod || 'cash').toUpperCase(),
        -(Number(r.amount) || 0),
      ]);
    }

    this.exportService.exportToExcel({
      filename: `Daily_Top_Sheet_${this.selectedDate()}`,
      title: `Interior Counsel — Daily Top Sheet (${this.shortDateLabel()})`,
      subtitle: `Opening: BDT ${(b.openingBalance || 0).toLocaleString()} | In: BDT ${(b.totalCashIn || 0).toLocaleString()} | Out: BDT ${(b.totalCashOut || 0).toLocaleString()} | Closing: BDT ${(b.closingBalance || 0).toLocaleString()}`,
      headers: ['Section / Type', 'Voucher / Receipt #', 'Party / Source', 'Method', 'Amount (BDT)'],
      rows,
    });
  }

  exportPdf(): void {
    const b = this.balances();
    const rows: any[] = [
      ['Opening Balance', '—', `Cash: ৳${(b.openingCash || 0).toLocaleString()} | Bank: ৳${(b.openingBank || 0).toLocaleString()}`, '—', `৳${(b.openingBalance || 0).toLocaleString()}`],
      ...this.cashInRows().map((r) => [
        'Cash In',
        r.receiptNumber || '—',
        this.getCashInSource(r),
        String(r.paymentMethod || 'cash').toUpperCase(),
        `+৳${(Number(r.amount) || 0).toLocaleString()}`,
      ]),
      ...this.cashOutRows().map((r) => [
        this.formatType(r.type),
        r.voucherNumber || '—',
        this.getCashOutPayee(r),
        String(r.paymentMethod || 'cash').toUpperCase(),
        `-৳${(Number(r.amount) || 0).toLocaleString()}`,
      ]),
      ['Closing Balance', '—', `Cash: ৳${(b.closingCash || 0).toLocaleString()} | Bank: ৳${(b.closingBank || 0).toLocaleString()}`, '—', `৳${(b.closingBalance || 0).toLocaleString()}`],
    ];

    this.exportService.exportToPdf({
      filename: `Daily_Top_Sheet_${this.selectedDate()}`,
      title: `Daily Top Sheet — ${this.shortDateLabel()}`,
      subtitle: `Admin Executive Summary | Opening: ৳${(b.openingBalance || 0).toLocaleString()} | Closing: ৳${(b.closingBalance || 0).toLocaleString()}`,
      headers: ['Type', 'Voucher / Receipt', 'Party / Detail', 'Method', 'Amount (BDT)'],
      rows,
      orientation: 'portrait',
    });
  }
}
