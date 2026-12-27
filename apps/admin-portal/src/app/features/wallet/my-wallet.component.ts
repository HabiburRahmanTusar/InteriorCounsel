import { Component, ChangeDetectionStrategy, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ToastrService } from 'ngx-toastr';

import { AuthService } from '../../core/services/auth.service';
import { ExportService } from '../../core/services/export.service';

@Component({
  selector: 'wfm-my-wallet',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './my-wallet.component.html',
})
export class MyWalletComponent implements OnInit {
  private auth = inject(AuthService);
  private exportService = inject(ExportService);
  private toastr = inject(ToastrService);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly activeTab = signal<'ledger' | 'payslips' | 'loans'>('ledger');
  readonly ledgerFilter = signal<'all' | 'salary' | 'loan' | 'profit'>('all');
  readonly ledgerSearch = signal('');

  readonly walletData = signal<any | null>(null);
  readonly selectedPayslip = signal<any | null>(null);

  readonly user = computed(() => this.walletData()?.user || this.auth.currentUser() || null);
  readonly summary = computed(() => this.walletData()?.summary || {});
  readonly salaryRecords = computed<any[]>(() => this.walletData()?.salaryRecords || []);
  readonly loanTransactions = computed<any[]>(() => this.walletData()?.loanTransactions || []);
  readonly transactions = computed<any[]>(() => this.walletData()?.transactions || []);
  readonly isShareholder = computed(
    () => (this.summary()?.sharePercentage || 0) > 0 || this.auth.currentRole() === 'shareholder'
  );

  readonly filteredTransactions = computed(() => {
    const f = this.ledgerFilter();
    const q = this.ledgerSearch().trim().toLowerCase();
    return this.transactions().filter((tx) => {
      const matchGroup = f === 'all' || tx.group === f;
      const matchQuery =
        !q ||
        String(tx.category || '').toLowerCase().includes(q) ||
        String(tx.reference || '').toLowerCase().includes(q) ||
        String(tx.notes || '').toLowerCase().includes(q) ||
        String(tx.paymentMethod || '').toLowerCase().includes(q);
      return matchGroup && matchQuery;
    });
  });

  readonly loanRepaidPercent = computed(() => {
    const taken = Number(this.summary()?.totalLoanTaken || 0);
    const repaid = Number(this.summary()?.totalLoanRepaid || 0);
    if (taken <= 0) return 0;
    return Math.min(100, Math.round((repaid / taken) * 100));
  });

  ngOnInit(): void {
    this.loadWallet();
  }

  loadWallet(): void {
    this.loading.set(true);
    this.error.set(null);
    this.auth.getMyWallet().subscribe({
      next: (data) => {
        this.walletData.set(data || null);
        this.loading.set(false);
      },
      error: (err) => {
        console.error('Failed to load wallet', err);
        this.error.set(err?.error?.message || 'Unable to load wallet summary. Please try again.');
        this.loading.set(false);
      },
    });
  }

  openPayslip(record: any): void {
    this.selectedPayslip.set(record);
  }

  closePayslip(): void {
    this.selectedPayslip.set(null);
  }

  formatDate(val?: string): string {
    if (!val) return '—';
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  exportLedgerExcel(): void {
    const items = this.filteredTransactions();
    if (!items.length) {
      this.toastr.info('No wallet transactions to export');
      return;
    }
    const name = this.user()?.name || 'User';
    this.exportService.exportToExcel({
      filename: `My_Wallet_Ledger_${name.replace(/\s+/g, '_')}`,
      title: `My Wallet Ledger — ${name}`,
      subtitle: `Net Wallet Balance: BDT ${Number(this.summary()?.netWalletBalance || 0).toLocaleString()}`,
      headers: ['#', 'Date', 'Category', 'Reference', 'Method', 'Notes', 'Direction', 'Amount (BDT)'],
      rows: items.map((t, i) => [
        i + 1,
        this.formatDate(t.date),
        t.category || '—',
        t.reference || '—',
        String(t.paymentMethod || 'cash').toUpperCase(),
        t.notes || '—',
        t.direction === 'in' ? 'Credit (+)' : 'Debit (-)',
        Number(t.amount || 0),
      ]),
    });
  }

  exportLedgerPdf(): void {
    const items = this.filteredTransactions();
    if (!items.length) {
      this.toastr.info('No wallet transactions to export');
      return;
    }
    const name = this.user()?.name || 'User';
    this.exportService.exportToPdf({
      filename: `My_Wallet_Ledger_${name.replace(/\s+/g, '_')}`,
      title: `My Wallet Ledger — ${name}`,
      subtitle: `Net Balance: ৳${Number(this.summary()?.netWalletBalance || 0).toLocaleString()} | Loan Due: ৳${Number(this.summary()?.loanOutstanding || 0).toLocaleString()}`,
      headers: ['#', 'Date', 'Category', 'Reference', 'Method', 'Amount (BDT)'],
      rows: items.map((t, i) => [
        i + 1,
        this.formatDate(t.date),
        t.category || '—',
        t.reference || '—',
        String(t.paymentMethod || 'cash').toUpperCase(),
        `${t.direction === 'in' ? '+' : '-'}৳${Number(t.amount || 0).toLocaleString()}`,
      ]),
    });
  }
}
