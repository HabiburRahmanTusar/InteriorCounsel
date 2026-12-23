import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
  inject,
  OnDestroy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Subject, of } from 'rxjs';
import { catchError, finalize, tap, takeUntil } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { SalaryService, SalaryOverviewRecord } from '../../core/services/salary.service';
import { ExportService } from '../../core/services/export.service';

@Component({
  selector: 'wfm-salary-overview',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, RouterLink, RouterLinkActive],
  templateUrl: './overview.component.html',
})
export class SalaryOverviewComponent implements OnDestroy {
  private salaryService = inject(SalaryService);
  private toastr = inject(ToastrService);
  private exportService = inject(ExportService);
  private destroy$ = new Subject<void>();

  readonly selectedMonth = signal<string>(this.getCurrentMonthStr());
  readonly includeLeaveEncashment = signal<boolean>(new Date().getMonth() === 11);
  readonly loading = signal(true);
  readonly recalculating = signal(false);
  readonly payingId = signal<string | null>(null);
  readonly togglingEncashId = signal<string | null>(null);
  readonly salaryRecords = signal<SalaryOverviewRecord[]>([]);
  readonly detailRecord = signal<SalaryOverviewRecord | null>(null);

  readonly totalPayout = computed(() => {
    return this.salaryRecords().reduce((sum, r) => sum + (r.finalPayableSalary || 0), 0);
  });

  readonly totalDeductions = computed(() => {
    return this.salaryRecords().reduce((sum, r) => sum + (r.deductionAmount || 0), 0);
  });

  readonly totalEncashment = computed(() => {
    return this.salaryRecords().reduce((sum, r) => sum + (r.leaveEncashmentAmount || 0), 0);
  });

  readonly paidCount = computed(() => {
    return this.salaryRecords().filter((r) => r.status === 'Paid').length;
  });

  constructor() {
    this.loadOverview();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  getCurrentMonthStr(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  onMonthChange(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    if (value) {
      this.selectedMonth.set(value);
      this.includeLeaveEncashment.set(value.endsWith('-12'));
      this.loadOverview();
    }
  }

  loadOverview() {
    this.loading.set(true);
    this.salaryService
      .getOverview(this.selectedMonth())
      .pipe(
        tap((data) => this.salaryRecords.set(data)),
        catchError((err) => {
          console.error('Failed to load salary overview', err);
          this.toastr.error('Failed to load salary overview', 'Error');
          return of([]);
        }),
        finalize(() => this.loading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  recalculate() {
    this.recalculating.set(true);
    this.salaryService
      .recalculate(this.selectedMonth(), this.includeLeaveEncashment())
      .pipe(
        tap((data) => {
          this.salaryRecords.set(data);
          this.toastr.success('Payroll recalculated successfully', 'Success');
        }),
        catchError((err) => {
          console.error('Recalculation failed', err);
          this.toastr.error('Failed to recalculate payroll', 'Error');
          return of(null);
        }),
        finalize(() => this.recalculating.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  openDetailsModal(record: SalaryOverviewRecord) {
    this.detailRecord.set(record);
  }

  closeDetailsModal() {
    this.detailRecord.set(null);
  }

  toggleRecordEncashment(record: SalaryOverviewRecord, include: boolean) {
    this.togglingEncashId.set(record._id);
    this.salaryService
      .toggleEncashment(record._id, include)
      .pipe(
        tap((updated) => {
          this.salaryRecords.update((list) =>
            list.map((r) => (r._id === updated._id ? updated : r)),
          );
          this.detailRecord.set(updated);
          this.toastr.success(
            include ? 'Due leave encashment included in payslip' : 'Due leave encashment excluded from payslip',
          );
        }),
        catchError((err) => {
          this.toastr.error(err.error?.message || 'Failed to update encashment');
          return of(null);
        }),
        finalize(() => this.togglingEncashId.set(null)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  markPaid(record: SalaryOverviewRecord) {
    if (
      confirm(
        `Are you sure you want to mark ${record.employeeId?.name}'s salary as Paid? This will lock the record against future modifications.`,
      )
    ) {
      this.payingId.set(record._id);
      this.salaryService
        .pay(record._id)
        .pipe(
          tap((updatedRecord) => {
            this.salaryRecords.update((records) =>
              records.map((r) => (r._id === updatedRecord._id ? updatedRecord : r)),
            );
            if (this.detailRecord()?._id === updatedRecord._id) {
              this.detailRecord.set(updatedRecord);
            }
            this.toastr.success('Salary marked as Paid successfully', 'Success');
          }),
          catchError((err) => {
            console.error('Payment confirmation failed', err);
            this.toastr.error('Failed to process payment', 'Error');
            return of(null);
          }),
          finalize(() => this.payingId.set(null)),
          takeUntil(this.destroy$),
        )
        .subscribe();
    }
  }

  exportExcel() {
    const list = this.salaryRecords();
    if (!list || list.length === 0) {
      this.toastr.warning('No salary records to export', 'Export Warning');
      return;
    }
    const rows = list.map((r) => [
      r.employeeId?.employeeId || '—',
      r.employeeId?.name || '—',
      r.baseSalary || 0,
      r.workedHours ?? 0,
      r.monthlyTargetHours ?? 208,
      r.hourlyDeductionAmount ?? 0,
      r.excessLeaveDeductionAmount ?? 0,
      r.deductionAmount || 0,
      r.leaveEncashmentAmount || 0,
      r.finalPayableSalary || 0,
      r.status || 'Draft',
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_Payroll_' + this.selectedMonth(),
      title: 'Staff Salary Disbursement Sheet — ' + this.selectedMonth(),
      subtitle: 'Total Payout: Tk ' + this.totalPayout().toLocaleString() + ' | Disbursed: ' + this.paidCount() + '/' + list.length,
      headers: ['Emp ID', 'Name', 'Gross', 'Worked Hrs', 'Target Hrs', 'Hourly Cut', 'Excess Leave Cut', 'Total Ded.', 'Leave Encashment', 'Net Payable', 'Status'],
      rows,
    });
    this.toastr.success('Salary sheet exported to Excel', 'Export Complete');
  }

  exportPdf() {
    const list = this.salaryRecords();
    if (!list || list.length === 0) {
      this.toastr.warning('No salary records to export', 'Export Warning');
      return;
    }
    const rows = list.map((r) => [
      r.employeeId?.employeeId || '—',
      r.employeeId?.name || '—',
      (r.baseSalary || 0).toLocaleString(),
      `${r.effectiveHours ?? r.workedHours ?? 0}/${r.monthlyTargetHours ?? 208}h`,
      (r.deductionAmount || 0).toLocaleString(),
      (r.leaveEncashmentAmount || 0).toLocaleString(),
      (r.finalPayableSalary || 0).toLocaleString(),
      r.status || 'Draft',
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_Payroll_' + this.selectedMonth(),
      title: 'Workforce Payroll Register — ' + this.selectedMonth(),
      subtitle: 'Total Payroll: Tk ' + this.totalPayout().toLocaleString() + ' | Interior Counsel HR & Finance',
      headers: ['Emp ID', 'Staff Name', 'Gross (Tk)', 'Hours', 'Deductions (Tk)', 'Encashment (Tk)', 'Net Payable (Tk)', 'Status'],
      rows,
      orientation: 'landscape',
    });
    this.toastr.success('Salary sheet exported to PDF', 'Export Complete');
  }
}
