import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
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
import { SalaryService, SalaryStructureEmployee } from '../../core/services/salary.service';
import { EmployeeService } from '../../core/services/employee.service';

@Component({
  selector: 'wfm-salary-structure',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, RouterLink, RouterLinkActive],
  templateUrl: './salary-structure.component.html',
})
export class SalaryStructureComponent implements OnInit, OnDestroy {
  private salaryService = inject(SalaryService);
  private employeeService = inject(EmployeeService);
  private toastr = inject(ToastrService);
  private destroy$ = new Subject<void>();

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly employees = signal<SalaryStructureEmployee[]>([]);
  readonly searchQuery = signal('');

  readonly selectedEmp = signal<SalaryStructureEmployee | null>(null);
  formState = {
    basic: 0,
    houseRent: 0,
    medical: 0,
    transport: 0,
    food: 0,
    otherAllowance: 0,
    providentFund: 0,
    tax: 0,
    yearlyLeaveAllowance: 20,
    monthlyTargetHours: 208,
    attendanceDeductionDays: 3,
    hourlyDeductionEnabled: true,
    unusedLeaveEncashmentEnabled: true,
    excessLeaveDeductionEnabled: true,
  };

  readonly filteredEmployees = computed(() => {
    const q = this.searchQuery().toLowerCase().trim();
    if (!q) return this.employees();
    return this.employees().filter(
      (e) =>
        e.name?.toLowerCase().includes(q) ||
        e.employeeId?.toLowerCase().includes(q) ||
        e.designation?.toLowerCase().includes(q) ||
        e.department?.toLowerCase().includes(q),
    );
  });

  readonly totalGrossPayroll = computed(() =>
    this.employees().reduce((sum, e) => sum + this.getGross(e), 0),
  );

  readonly avgTargetHours = computed(() => {
    const list = this.employees();
    if (!list.length) return 208;
    const total = list.reduce((s, e) => s + (e.monthlyTargetHours ?? 208), 0);
    return Math.round(total / list.length);
  });

  readonly avgYearlyLeave = computed(() => {
    const list = this.employees();
    if (!list.length) return 20;
    const total = list.reduce((s, e) => s + (e.yearlyLeaveAllowance ?? 20), 0);
    return Math.round(total / list.length);
  });

  ngOnInit() {
    this.loadStructures();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadStructures() {
    this.loading.set(true);
    this.salaryService
      .getSalaryStructures()
      .pipe(
        tap((data) => this.employees.set(data)),
        catchError(() => {
          this.toastr.error('Failed to load employee salary structures');
          return of([]);
        }),
        finalize(() => this.loading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  getBasic(e: SalaryStructureEmployee): number {
    return e.salaryStructure?.basic || e.salary || 0;
  }

  getAllowances(e: SalaryStructureEmployee): number {
    const s = e.salaryStructure;
    if (!s) return 0;
    return (s.houseRent || 0) + (s.medical || 0) + (s.transport || 0) + (s.food || 0) + (s.otherAllowance || 0);
  }

  getFixedDeductions(e: SalaryStructureEmployee): number {
    const s = e.salaryStructure;
    if (!s) return 0;
    return (s.providentFund || 0) + (s.tax || 0);
  }

  getGross(e: SalaryStructureEmployee): number {
    const s = e.salaryStructure;
    const sum =
      (s?.basic || 0) +
      (s?.houseRent || 0) +
      (s?.medical || 0) +
      (s?.transport || 0) +
      (s?.food || 0) +
      (s?.otherAllowance || 0);
    return sum > 0 ? sum : e.salary || 0;
  }

  getHourlyRate(e: SalaryStructureEmployee): number {
    const hrs = e.monthlyTargetHours ?? 208;
    if (hrs <= 0) return 0;
    return Number((this.getGross(e) / hrs).toFixed(2));
  }

  openConfigModal(emp: SalaryStructureEmployee) {
    this.selectedEmp.set(emp);
    const s = emp.salaryStructure;
    const gross = this.getGross(emp);
    this.formState = {
      basic: s?.basic ?? gross,
      houseRent: s?.houseRent ?? 0,
      medical: s?.medical ?? 0,
      transport: s?.transport ?? 0,
      food: s?.food ?? 0,
      otherAllowance: s?.otherAllowance ?? 0,
      providentFund: s?.providentFund ?? 0,
      tax: s?.tax ?? 0,
      yearlyLeaveAllowance: emp.yearlyLeaveAllowance ?? 20,
      monthlyTargetHours: emp.monthlyTargetHours ?? 208,
      attendanceDeductionDays: emp.attendanceDeductionDays ?? 3,
      hourlyDeductionEnabled: emp.hourlyDeductionEnabled !== false,
      unusedLeaveEncashmentEnabled: emp.unusedLeaveEncashmentEnabled !== false,
      excessLeaveDeductionEnabled: emp.excessLeaveDeductionEnabled !== false,
    };
  }

  closeModal() {
    this.selectedEmp.set(null);
  }

  get modalGross(): number {
    return (
      (Number(this.formState.basic) || 0) +
      (Number(this.formState.houseRent) || 0) +
      (Number(this.formState.medical) || 0) +
      (Number(this.formState.transport) || 0) +
      (Number(this.formState.food) || 0) +
      (Number(this.formState.otherAllowance) || 0)
    );
  }

  get modalFixedDed(): number {
    return (Number(this.formState.providentFund) || 0) + (Number(this.formState.tax) || 0);
  }

  get modalNetBase(): number {
    return Math.max(0, this.modalGross - this.modalFixedDed);
  }

  get modalDailyRate(): number {
    return Number((this.modalGross / 30).toFixed(2));
  }

  get modalHourlyRate(): number {
    const hrs = Number(this.formState.monthlyTargetHours) || 208;
    return hrs > 0 ? Number((this.modalGross / hrs).toFixed(2)) : 0;
  }

  saveStructure() {
    const emp = this.selectedEmp();
    if (!emp) return;
    this.saving.set(true);

    const payload = {
      salaryStructure: {
        basic: Number(this.formState.basic) || 0,
        houseRent: Number(this.formState.houseRent) || 0,
        medical: Number(this.formState.medical) || 0,
        transport: Number(this.formState.transport) || 0,
        food: Number(this.formState.food) || 0,
        otherAllowance: Number(this.formState.otherAllowance) || 0,
        providentFund: Number(this.formState.providentFund) || 0,
        tax: Number(this.formState.tax) || 0,
        grossSalary: this.modalGross,
      },
      yearlyLeaveAllowance: Number(this.formState.yearlyLeaveAllowance) || 20,
      monthlyTargetHours: Number(this.formState.monthlyTargetHours) || 208,
      attendanceDeductionDays: Number(this.formState.attendanceDeductionDays) || 3,
      hourlyDeductionEnabled: Boolean(this.formState.hourlyDeductionEnabled),
      unusedLeaveEncashmentEnabled: Boolean(this.formState.unusedLeaveEncashmentEnabled),
      excessLeaveDeductionEnabled: Boolean(this.formState.excessLeaveDeductionEnabled),
    };

    this.employeeService
      .updateSalaryStructure(emp._id, payload)
      .pipe(
        tap(() => {
          this.toastr.success(`Salary structure updated for ${emp.name}`);
          this.closeModal();
          this.loadStructures();
        }),
        catchError((err) => {
          this.toastr.error(err.error?.message || 'Failed to update salary structure');
          return of(null);
        }),
        finalize(() => this.saving.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }
}
