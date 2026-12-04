import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
  inject,
  OnDestroy,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';
import { catchError, finalize, of, tap } from 'rxjs';

import { ToastrService } from 'ngx-toastr';
import { EmployeeService } from '../../core/services/employee.service';
import { AuthService } from '../../core/services/auth.service';
import { ExportService } from '../../core/services/export.service';
import { Employee, UserStatus } from '../../core/models/employee.model';
import { DeleteConfirmModalComponent } from '../../shared/components/delete-confirm-modal/delete-confirm-modal.component';

@Component({
  selector: 'wfm-employee-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DeleteConfirmModalComponent],
  templateUrl: './employee-list.component.html',
})
export class EmployeeListComponent implements OnDestroy {
  private employeeService = inject(EmployeeService);
  private authService = inject(AuthService);
  private exportService = inject(ExportService);
  private toastr = inject(ToastrService);
  private destroy$ = new Subject<void>();

  readonly search = signal('');
  readonly status = signal('');
  readonly page = signal(1);
  readonly loading = signal(false);
  readonly selectedEmployee = signal<Employee | null>(null);
  readonly showDeleteConfirm = signal(false);
  readonly deletingEmployee = signal(false);

  readonly employees = signal<Employee[]>([]);
  readonly pagination = computed(() => ({
    data: this.employees(),
    pagination: {
      page: this.page(),
      limit: 10,
      total: this.employees().length,
      totalPages: Math.ceil(this.employees().length / 10) || 1,
    },
  }));

  readonly isAdmin = computed(() => this.authService.currentRole() === 'admin');
  readonly isAdminOrHr = computed(() => {
    const role = this.authService.currentRole();
    return role === 'admin' || role === 'hr';
  });

  constructor() {
    this.loadEmployees();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadEmployees() {
    this.loading.set(true);
    this.employeeService
      .list({
        page: this.page(),
        limit: 10,
        search: this.search() || undefined,
        status: this.status() as UserStatus | undefined,
      })
      .pipe(
        tap((result) => {
          this.employees.set(result.data);
        }),
        catchError((err) => {
          this.toastr.error('Failed to load employees', 'Error');
          return of(null);
        }),
        finalize(() => this.loading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  onSearch(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.search.set(value);
    this.page.set(1);
    this.loadEmployees();
  }

  onStatusChange(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    this.status.set(value);
    this.page.set(1);
    this.loadEmployees();
  }

  exportExcel() {
    const list = this.employees();
    if (!list || list.length === 0) {
      this.toastr.warning('No employees to export', 'Export Warning');
      return;
    }
    const rows = list.map((e) => [
      e.employeeId || '—',
      e.name || '—',
      e.email || '—',
      e.designation || '—',
      (e.role || 'employee').toUpperCase(),
      e.status === 'active' ? 'Active' : 'Inactive',
    ]);
    this.exportService.exportToExcel({
      filename: 'InteriorCounsel_Employees',
      title: 'Interior Counsel — Workforce Directory',
      subtitle: `Total Employees: ${rows.length}`,
      headers: ['Employee ID', 'Full Name', 'Email Address', 'Designation', 'System Role', 'Status'],
      rows,
    });
    this.toastr.success('Employee list exported to Excel', 'Export Complete');
  }

  exportPdf() {
    const list = this.employees();
    if (!list || list.length === 0) {
      this.toastr.warning('No employees to export', 'Export Warning');
      return;
    }
    const rows = list.map((e) => [
      e.employeeId || '—',
      e.name || '—',
      e.email || '—',
      e.designation || '—',
      (e.role || 'employee').toUpperCase(),
      e.status === 'active' ? 'Active' : 'Inactive',
    ]);
    this.exportService.exportToPdf({
      filename: 'InteriorCounsel_Employees',
      title: 'Interior Counsel — Workforce Directory',
      subtitle: `Total Personnel: ${rows.length}`,
      headers: ['Emp ID', 'Full Name', 'Email', 'Designation', 'Role', 'Status'],
      rows,
      orientation: 'landscape',
    });
    this.toastr.success('Employee list exported to PDF', 'Export Complete');
  }

  prevPage() {
    if (this.page() > 1) {
      this.page.update((p) => p - 1);
      this.loadEmployees();
    }
  }

  nextPage() {
    if (this.page() < this.pagination().pagination.totalPages) {
      this.page.update((p) => p + 1);
      this.loadEmployees();
    }
  }

  get employeeDeleteReminders(): string[] {
    const emp = this.selectedEmployee();
    if (!emp) return [];
    return [
      `Employee ID: ${emp.employeeId || '—'} (${emp.role}, Status: ${emp.status}).`,
      'Attendance logs, leave balances, and payroll/salary history linked to this employee may be affected.',
    ];
  }

  openDeleteWarning() {
    const emp = this.selectedEmployee();
    if (!emp) return;
    if (emp.role === 'admin') {
      this.toastr.error('Admin employees cannot be deleted.', 'Error');
      return;
    }
    this.showDeleteConfirm.set(true);
  }

  confirmDeleteEmployee() {
    const employee = this.selectedEmployee();
    if (!employee || this.deletingEmployee()) return;
    if (employee.role === 'admin') {
      this.toastr.error('Admin employees cannot be deleted.', 'Error');
      return;
    }
    this.deletingEmployee.set(true);
    this.employeeService
      .remove(employee.id)
      .pipe(
        tap(() => {
          this.deletingEmployee.set(false);
          this.showDeleteConfirm.set(false);
          this.selectedEmployee.set(null);
          this.toastr.success('Employee deleted successfully', 'Success');
          this.loadEmployees();
        }),
        catchError((err) => {
          this.deletingEmployee.set(false);
          console.error('Failed to delete employee', err);
          const msg = err.error?.message || 'Failed to delete employee. Please try again.';
          this.toastr.error(msg, 'Error');
          return of(null);
        }),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  deleteEmployee(employee: Employee) {
    this.viewEmployee(employee);
    this.openDeleteWarning();
  }

  toggleStatus(employee: Employee) {
    const nextStatus = employee.status === 'active' ? 'inactive' : 'active';
    this.employeeService
      .update(employee.id, { status: nextStatus })
      .pipe(
        tap(() => {
          this.toastr.success(`Employee status updated to ${nextStatus}`, 'Success');
          this.loadEmployees();
        }),
        catchError((err) => {
          console.error('Failed to toggle employee status', err);
          const msg = err.error?.message || 'Failed to toggle status. Please try again.';
          this.toastr.error(msg, 'Error');
          return of(null);
        }),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  viewEmployee(employee: Employee) {
    this.selectedEmployee.set(employee);
  }

  closeModal() {
    this.selectedEmployee.set(null);
    this.showDeleteConfirm.set(false);
  }

  getInitials(name?: string): string {
    return name ? name.charAt(0).toUpperCase() : 'E';
  }

  getShift(employee: any): any {
    return employee?.shiftId;
  }

  getEmployeeTypeLabel(type: any): string {
    if (!type) return '';
    return typeof type === 'object' ? type.label || '' : '';
  }

  formatTime(timeStr?: string): string {
    if (!timeStr) return '';
    const [hoursStr, minutesStr] = timeStr.split(':');
    const hours = parseInt(hoursStr, 10);
    const minutes = parseInt(minutesStr, 10);
    if (isNaN(hours) || isNaN(minutes)) return timeStr;
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const displayHours = hours % 12 || 12;
    const displayMinutes = minutes.toString().padStart(2, '0');
    return `${displayHours.toString().padStart(2, '0')}:${displayMinutes} ${ampm}`;
  }
}
