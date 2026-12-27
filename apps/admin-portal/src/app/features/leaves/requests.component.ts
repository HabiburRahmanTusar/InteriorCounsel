import {
  Component,
  ChangeDetectionStrategy,
  signal,
  inject,
  OnInit,
  OnDestroy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Subject, of } from 'rxjs';
import { catchError, finalize, tap, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { LeaveService, LeaveRequest, LeaveBalance } from '../../core/services/leave.service';
import { AdminPolicyService, LeaveType } from '../../core/services/admin-policy.service';
import { EmployeeService } from '../../core/services/employee.service';
import { AuthService } from '../../core/services/auth.service';
import { ExportService } from '../../core/services/export.service';
import { DeleteConfirmModalComponent } from '../../shared/components/delete-confirm-modal/delete-confirm-modal.component';
import { DateInputComponent } from '../../shared/components/date-input/date-input.component';

@Component({
  selector: 'wfm-leave-requests',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, RouterLink, RouterLinkActive, DeleteConfirmModalComponent, DateInputComponent],
  templateUrl: './requests.component.html',
})
export class LeaveRequestsComponent implements OnInit, OnDestroy {
  private leaveService = inject(LeaveService);
  private adminPolicyService = inject(AdminPolicyService);
  private employeeService = inject(EmployeeService);
  private authService = inject(AuthService);
  private toastr = inject(ToastrService);
  private exportService = inject(ExportService);
  private destroy$ = new Subject<void>();

  loading = signal(true);
  saving = signal(false);
  actionBusy = signal(false);
  requests = signal<LeaveRequest[]>([]);
  employees = signal<any[]>([]);
  leaveTypes = signal<LeaveType[]>([]);
  balances = signal<LeaveBalance[]>([]);

  showCreateModal = signal(false);
  newRequest: any = {
    employeeId: '',
    startDate: '',
    endDate: '',
    leaveType: 'Annual',
    requestedDays: 1,
    halfDay: false,
    autoApprove: false,
    reason: '',
  };

  // Details & Approval Modal
  detailRequest = signal<LeaveRequest | null>(null);
  approverRemarks = '';
  showDeleteConfirm = signal(false);
  deletingRequest = signal(false);

  ngOnInit() {
    this.loadData();
    this.loadLookups();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadData() {
    this.loading.set(true);
    this.leaveService
      .getRequests()
      .pipe(
        tap((data) => this.requests.set(data)),
        catchError(() => {
          this.toastr.error('Failed to load leave requests');
          return of([]);
        }),
        finalize(() => this.loading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  loadLookups() {
    this.employeeService
      .list({ limit: 1000 })
      .pipe(
        tap((result) => this.employees.set(result.data)),
        catchError(() => of(null)),
        takeUntil(this.destroy$),
      )
      .subscribe();

    this.adminPolicyService
      .getLeaveTypes()
      .pipe(
        tap((types) => this.leaveTypes.set(types)),
        catchError(() => of([])),
        takeUntil(this.destroy$),
      )
      .subscribe();

    this.leaveService
      .getBalances(new Date().getFullYear())
      .pipe(
        tap((bals) => this.balances.set(bals)),
        catchError(() => of([])),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  openDetailsModal(req: LeaveRequest) {
    this.detailRequest.set(req);
    this.approverRemarks = '';
  }

  closeDetailsModal() {
    this.detailRequest.set(null);
    this.approverRemarks = '';
    this.showDeleteConfirm.set(false);
  }

  processApproval(status: 'Approved' | 'Rejected') {
    const req = this.detailRequest();
    if (!req?._id || this.actionBusy()) return;
    this.actionBusy.set(true);
    this.leaveService
      .updateRequestStatus(req._id, status, this.approverRemarks.trim())
      .pipe(
        tap(() => {
          this.toastr.success(`Leave request ${status.toLowerCase()}`);
          this.closeDetailsModal();
          this.loadData();
          this.loadLookups();
        }),
        catchError((err) => {
          this.toastr.error(err.error?.message || 'Failed to update status');
          return of(null);
        }),
        finalize(() => this.actionBusy.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  get requestDeleteReminders(): string[] {
    const r = this.detailRequest();
    if (!r) return [];
    const list = [
      `Leave request for "${r.employeeId?.name || 'Employee'}" (${r.requestedDays} day(s) of ${r.leaveType}).`,
    ];
    if (r.status === 'Approved') {
      list.push('This request is APPROVED — deleting it restores the employee leave balance and triggers payroll recalculation.');
    }
    return list;
  }

  openDeleteWarning() {
    if (!this.detailRequest()?._id) return;
    this.showDeleteConfirm.set(true);
  }

  confirmDeleteRequest() {
    const r = this.detailRequest();
    if (!r?._id || this.deletingRequest()) return;
    this.deletingRequest.set(true);
    this.leaveService
      .deleteRequest(r._id)
      .pipe(
        tap(() => {
          this.deletingRequest.set(false);
          this.closeDetailsModal();
          this.toastr.success('Leave request deleted');
          this.loadData();
          this.loadLookups();
        }),
        catchError((err) => {
          this.deletingRequest.set(false);
          this.toastr.error(err.error?.message || 'Failed to delete leave request');
          return of(null);
        }),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  isAdminOrHr(): boolean {
    const role = this.authService.currentUser()?.role?.toLowerCase() || '';
    return role === 'admin' || role === 'hr';
  }

  openCreateModal() {
    this.newRequest = {
      employeeId: '',
      startDate: '',
      endDate: '',
      leaveType: 'Annual',
      requestedDays: 1,
      halfDay: false,
      autoApprove: false,
      reason: '',
    };
    this.showCreateModal.set(true);
  }

  closeCreateModal() {
    this.showCreateModal.set(false);
  }

  recalcRequestedDays() {
    if (this.newRequest.halfDay) {
      this.newRequest.endDate = this.newRequest.startDate;
      this.newRequest.requestedDays = 0.5;
      return;
    }
    if (!this.newRequest.startDate || !this.newRequest.endDate) return;
    const s = new Date(this.newRequest.startDate);
    const e = new Date(this.newRequest.endDate);
    if (e < s) {
      this.newRequest.requestedDays = 0;
      return;
    }
    const diff = Math.floor((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    this.newRequest.requestedDays = Math.max(0, diff);
  }

  get selectedEmployeePreview(): {
    yearlyAllowance: number;
    totalUsed: number;
    remaining: number;
    paidDays: number;
    excessDays: number;
    estimatedDeduction: number;
  } | null {
    const empId = this.newRequest.employeeId;
    if (!empId) return null;
    const bal = this.balances().find(
      (b) => (b.employeeId?._id || b.employeeId?.id) === empId,
    );
    const emp = this.employees().find((e) => (e._id || e.id) === empId);
    const yearlyAllowance = bal?.yearlyAllowance ?? emp?.yearlyLeaveAllowance ?? 20;
    const totalUsed = bal?.totalUsed ?? 0;
    const remaining = Math.max(0, yearlyAllowance - totalUsed);
    const reqDays = Number(this.newRequest.requestedDays) || 0;
    const isUnpaidType = String(this.newRequest.leaveType).toLowerCase() === 'unpaid';
    const paidDays = isUnpaidType ? 0 : Math.min(reqDays, remaining);
    const excessDays = isUnpaidType ? reqDays : Math.max(0, reqDays - paidDays);
    const gross = emp?.salaryStructure?.grossSalary || emp?.salary || 0;
    const dailyRate = bal?.dailySalary || gross / 30;
    const estimatedDeduction = Number((excessDays * dailyRate).toFixed(2));
    return { yearlyAllowance, totalUsed, remaining, paidDays, excessDays, estimatedDeduction };
  }

  submitRequest() {
    if (!this.newRequest.employeeId || !this.newRequest.startDate || !this.newRequest.endDate) {
      this.toastr.warning('Please fill in required fields');
      return;
    }
    this.saving.set(true);
    this.leaveService
      .createRequest(this.newRequest)
      .pipe(
        tap(() => {
          this.toastr.success('Leave request created successfully');
          this.closeCreateModal();
          this.loadData();
          this.loadLookups();
        }),
        catchError((err) => {
          this.toastr.error(err.error?.message || 'Failed to create leave record');
          return of(null);
        }),
        finalize(() => this.saving.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  isApprover(req: LeaveRequest): boolean {
    if (req.status !== 'Pending') return false;
    const user = this.authService.currentUser();
    if (!user) return false;

    const role = user.role?.toLowerCase();
    if (role === 'admin') return true;

    const activeStage =
      req.approvalStages && req.approvalStages.length > 0
        ? req.approvalStages.find((s) => s.status === 'Pending')
        : null;

    if (!activeStage) {
      return role === 'hr';
    }

    if (activeStage.role === 'manager') {
      const reportsToId =
        req.employeeId && ((req.employeeId.reportsTo as any)?._id || (req.employeeId as any)?.reportsTo);
      if (reportsToId && reportsToId.toString() === user.id.toString()) {
        return true;
      }
      return !reportsToId && role === 'hr';
    }

    return role === activeStage.role?.toLowerCase();
  }

  exportExcel() {
    const list = this.requests();
    if (!list || list.length === 0) {
      this.toastr.warning('No leave requests to export', 'Export Warning');
      return;
    }
    const rows = list.map((r: any) => [
      r.employeeId?.employeeId || '—',
      r.employeeId?.name || 'Employee',
      r.leaveType || 'Annual',
      r.startDate ? new Date(r.startDate).toISOString().slice(0, 10) : '—',
      r.endDate ? new Date(r.endDate).toISOString().slice(0, 10) : '—',
      r.requestedDays || 1,
      r.paidDays ?? r.requestedDays ?? 0,
      r.unpaidExcessDays ?? 0,
      r.estimatedDeductionAmount ?? 0,
      r.status || 'Pending',
      r.reason || '—',
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_Leave_Requests',
      title: 'Employee Leave Applications & Requests',
      subtitle: 'Total Requests: ' + rows.length,
      headers: ['Emp ID', 'Staff Name', 'Leave Type', 'Start', 'End', 'Days', 'Paid', 'Excess', 'Est. Cut', 'Status', 'Reason'],
      rows,
    });
    this.toastr.success('Leave requests exported to Excel', 'Export Complete');
  }

  exportPdf() {
    const list = this.requests();
    if (!list || list.length === 0) {
      this.toastr.warning('No leave requests to export', 'Export Warning');
      return;
    }
    const rows = list.map((r: any) => [
      r.employeeId?.employeeId || '—',
      r.employeeId?.name || 'Employee',
      r.leaveType || 'Annual',
      r.startDate ? new Date(r.startDate).toISOString().slice(0, 10) : '—',
      r.endDate ? new Date(r.endDate).toISOString().slice(0, 10) : '—',
      (r.requestedDays || 1) + 'd',
      (r.unpaidExcessDays || 0) > 0 ? r.unpaidExcessDays + 'd cut' : 'Paid',
      r.status || 'Pending',
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_Leave_Requests',
      title: 'Employee Leave Requests Register',
      subtitle: 'Total Applications: ' + rows.length,
      headers: ['Emp ID', 'Name', 'Type', 'Start', 'End', 'Days', 'Deduction', 'Status'],
      rows,
      orientation: 'landscape',
    });
    this.toastr.success('Leave requests exported to PDF', 'Export Complete');
  }
}
