import { Component, ChangeDetectionStrategy, signal, computed, inject, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';
import { catchError, finalize, of, tap } from 'rxjs';
import { ToastrService } from 'ngx-toastr';

import { EmployeeService } from '../../core/services/employee.service';
import { ShiftService } from '../../core/services/shift.service';
import { Shift } from '../../core/models/shift.model';
import { AdminPolicyService, EmployeeType } from '../../core/services/admin-policy.service';
import { ApprovalWorkflowService } from '../../core/services/approval-workflow.service';
import { bdMobileValidator, MOBILE_ERROR_MESSAGE } from '../../core/utils/mobile-validation.util';
import { processSignatureImageFile } from '../../core/utils/signature-upload.util';
import { DateInputComponent } from '../../shared/components/date-input/date-input.component';

@Component({
  selector: 'wfm-employee-form',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, CommonModule, DateInputComponent],
  templateUrl: './employee-form.component.html',
})
export class EmployeeFormComponent implements OnDestroy {
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private employeeService = inject(EmployeeService);
  private shiftService = inject(ShiftService);
  private adminPolicyService = inject(AdminPolicyService);
  private approvalWorkflowService = inject(ApprovalWorkflowService);
  private toastr = inject(ToastrService);
  private destroy$ = new Subject<void>();

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly shiftsLoading = signal(true);
  readonly shifts = signal<Shift[]>([]);
  readonly employeeTypesLoading = signal(true);
  readonly employeeTypes = signal<EmployeeType[]>([]);
  readonly managers = signal<any[]>([]);
  readonly isEdit = signal(false);
  readonly employeeId = signal<string | null>(null);
  readonly roles = signal<string[]>([]);
  readonly mobileErrorMsg = MOBILE_ERROR_MESSAGE;
  readonly signatureProcessing = signal(false);
  readonly signaturePreview = signal<string>('');
  readonly createdCredentials = signal<{
    employeeId: string;
    name: string;
    email: string;
    username: string;
    password: string;
  } | null>(null);

  // Live computed salary summary signals updated on form changes
  readonly liveGrossSalary = signal(0);
  readonly liveFixedDeductions = signal(0);
  readonly liveDailyRate = signal(0);
  readonly liveHourlyRate = signal(0);
  readonly liveNetBase = computed(() => Math.max(0, this.liveGrossSalary() - this.liveFixedDeductions()));

  capitalize(val: string): string {
    if (!val) return '';
    return val.charAt(0).toUpperCase() + val.slice(1);
  }

  readonly form = this.fb.nonNullable.group({
    employeeId: [''],
    name: ['', Validators.required],
    username: [''],
    password: [''],
    email: ['', [Validators.required, Validators.email]],
    phone: ['', [bdMobileValidator(false)]],
    designation: [''],
    department: [''],
    salary: [0],
    role: ['employee'],
    customRole: [''],
    shiftId: [''],
    employeeType: [''],
    reportsTo: [''],
    status: ['active'],
    joiningDate: [''],
    resignationDate: [''],
    signatureUrl: [''],
    // Per-employee Salary Structure
    salaryBasic: [0],
    salaryHouseRent: [0],
    salaryMedical: [0],
    salaryTransport: [0],
    salaryFood: [0],
    salaryOtherAllowance: [0],
    salaryProvidentFund: [0],
    salaryTax: [0],
    // Per-employee dynamic HR rules
    yearlyLeaveAllowance: [20],
    monthlyTargetHours: [208],
    attendanceDeductionDays: [3],
    hourlyDeductionEnabled: [true],
    unusedLeaveEncashmentEnabled: [true],
    excessLeaveDeductionEnabled: [true],
  });

  constructor() {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) {
      this.employeeId.set(id);
      this.isEdit.set(true);
    }

    this.form.valueChanges.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.recomputeSummary();
    });

    this.loadLookups();
    this.loadEmployee();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  recomputeSummary() {
    const v = this.form.getRawValue();
    const earnings =
      (Number(v.salaryBasic) || 0) +
      (Number(v.salaryHouseRent) || 0) +
      (Number(v.salaryMedical) || 0) +
      (Number(v.salaryTransport) || 0) +
      (Number(v.salaryFood) || 0) +
      (Number(v.salaryOtherAllowance) || 0);
    const gross = earnings > 0 ? earnings : Number(v.salary) || 0;
    const fixedDed = (Number(v.salaryProvidentFund) || 0) + (Number(v.salaryTax) || 0);
    const targetHrs = Number(v.monthlyTargetHours) || 208;

    this.liveGrossSalary.set(gross);
    this.liveFixedDeductions.set(fixedDed);
    this.liveDailyRate.set(Number((gross / 30).toFixed(2)));
    this.liveHourlyRate.set(targetHrs > 0 ? Number((gross / targetHrs).toFixed(2)) : 0);

    if (earnings > 0 && Number(v.salary) !== earnings) {
      this.form.controls.salary.setValue(earnings, { emitEvent: false });
    }
  }

  onDirectSalaryInput() {
    const v = this.form.getRawValue();
    const otherEarnings =
      (Number(v.salaryHouseRent) || 0) +
      (Number(v.salaryMedical) || 0) +
      (Number(v.salaryTransport) || 0) +
      (Number(v.salaryFood) || 0) +
      (Number(v.salaryOtherAllowance) || 0);
    if (otherEarnings === 0) {
      this.form.controls.salaryBasic.setValue(Number(v.salary) || 0, { emitEvent: false });
    }
    this.recomputeSummary();
  }

  loadLookups() {
    this.shiftService
      .list()
      .pipe(
        tap((shifts) => this.shifts.set(shifts)),
        catchError(() => of([])),
        finalize(() => this.shiftsLoading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();

    this.adminPolicyService
      .getEmployeeTypes()
      .pipe(
        tap((types) => this.employeeTypes.set(types)),
        catchError(() => of([])),
        finalize(() => this.employeeTypesLoading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();

    this.employeeService
      .list({ limit: 500 })
      .pipe(
        tap((res) => {
          const currentId = this.employeeId();
          this.managers.set((res.data || []).filter((e: any) => (e._id || e.id) !== currentId));
        }),
        catchError(() => of(null)),
        takeUntil(this.destroy$),
      )
      .subscribe();

    this.approvalWorkflowService
      .getRoles()
      .pipe(
        tap((roles) => this.roles.set(roles)),
        catchError(() => of([])),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  loadEmployee() {
    const id = this.employeeId();
    if (!id) {
      this.loading.set(false);
      this.recomputeSummary();
      return;
    }
    this.employeeService
      .getById(id)
      .pipe(
        tap((emp) => {
          const isStandard = ['employee', 'manager', 'hr', 'admin'].includes(emp.role?.toLowerCase());
          const s = emp.salaryStructure;
          const gross = emp.salary ?? s?.grossSalary ?? 0;
          this.form.patchValue({
            employeeId: emp.employeeId,
            username: emp.username || '',
            password: '',
            name: emp.name,
            email: emp.email,
            phone: emp.phone || '',
            designation: emp.designation || '',
            department: emp.department || '',
            salary: gross,
            role: isStandard ? emp.role : 'custom',
            customRole: isStandard ? '' : emp.role,
            shiftId: (emp.shiftId as any)?._id || emp.shiftId || '',
            employeeType: (emp.employeeType as any)?._id || emp.employeeType || '',
            reportsTo: (emp.reportsTo as any)?._id || emp.reportsTo || '',
            status: emp.status,
            joiningDate: emp.joiningDate ? emp.joiningDate.split('T')[0] : '',
            resignationDate: emp.resignationDate ? emp.resignationDate.split('T')[0] : '',
            signatureUrl: emp.signatureUrl || '',
            salaryBasic: s?.basic ?? gross,
            salaryHouseRent: s?.houseRent ?? 0,
            salaryMedical: s?.medical ?? 0,
            salaryTransport: s?.transport ?? 0,
            salaryFood: s?.food ?? 0,
            salaryOtherAllowance: s?.otherAllowance ?? 0,
            salaryProvidentFund: s?.providentFund ?? 0,
            salaryTax: s?.tax ?? 0,
            yearlyLeaveAllowance: emp.yearlyLeaveAllowance ?? 20,
            monthlyTargetHours: emp.monthlyTargetHours ?? 208,
            attendanceDeductionDays: emp.attendanceDeductionDays ?? 3,
            hourlyDeductionEnabled: emp.hourlyDeductionEnabled !== false,
            unusedLeaveEncashmentEnabled: emp.unusedLeaveEncashmentEnabled !== false,
            excessLeaveDeductionEnabled: emp.excessLeaveDeductionEnabled !== false,
          });
          this.signaturePreview.set(emp.signatureUrl || '');
          this.recomputeSummary();
        }),
        catchError((err) => {
          console.error('Failed to load employee', err);
          this.toastr.error('Failed to load employee details');
          return of(null);
        }),
        finalize(() => this.loading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.toastr.warning('Please complete all required employee fields');
      return;
    }
    this.saving.set(true);
    const raw = this.form.getRawValue();

    const basic = Number(raw.salaryBasic) || 0;
    const houseRent = Number(raw.salaryHouseRent) || 0;
    const medical = Number(raw.salaryMedical) || 0;
    const transport = Number(raw.salaryTransport) || 0;
    const food = Number(raw.salaryFood) || 0;
    const otherAllowance = Number(raw.salaryOtherAllowance) || 0;
    const providentFund = Number(raw.salaryProvidentFund) || 0;
    const tax = Number(raw.salaryTax) || 0;
    const earningsSum = basic + houseRent + medical + transport + food + otherAllowance;
    const grossSalary = earningsSum > 0 ? earningsSum : Number(raw.salary) || 0;

    const payload: any = {
      employeeId: raw.employeeId,
      username: (raw.username || '').trim().toLowerCase(),
      name: raw.name,
      email: raw.email,
      phone: raw.phone,
      designation: raw.designation,
      department: raw.department,
      salary: grossSalary,
      salaryStructure: {
        basic: earningsSum > 0 ? basic : grossSalary,
        houseRent,
        medical,
        transport,
        food,
        otherAllowance,
        providentFund,
        tax,
        grossSalary,
      },
      yearlyLeaveAllowance: Number(raw.yearlyLeaveAllowance) || 20,
      monthlyTargetHours: Number(raw.monthlyTargetHours) || 208,
      attendanceDeductionDays: Number(raw.attendanceDeductionDays) || 3,
      hourlyDeductionEnabled: Boolean(raw.hourlyDeductionEnabled),
      unusedLeaveEncashmentEnabled: Boolean(raw.unusedLeaveEncashmentEnabled),
      excessLeaveDeductionEnabled: Boolean(raw.excessLeaveDeductionEnabled),
      role: raw.role === 'custom' ? (raw.customRole || 'employee').toLowerCase().trim() : raw.role,
      shiftId: raw.shiftId || null,
      employeeType: raw.employeeType || null,
      reportsTo: raw.reportsTo || null,
      status: raw.status,
      joiningDate: raw.joiningDate || null,
      resignationDate: raw.resignationDate || null,
      signatureUrl: raw.signatureUrl || '',
    };

    if (!this.isEdit()) {
      delete payload.employeeId;
    }
    if (raw.password && raw.password.trim()) {
      payload.password = raw.password.trim();
    }

    const request$ = this.isEdit()
      ? this.employeeService.update(this.employeeId()!, payload)
      : this.employeeService.create(payload);

    request$
      .pipe(
        tap((res: any) => {
          if (this.isEdit()) {
            this.toastr.success('Employee updated successfully');
            this.router.navigate(['/employees']);
            return;
          }
          const created = res || {};
          this.toastr.success('Employee created successfully');
          this.createdCredentials.set({
            employeeId: created.employeeId || '',
            name: created.name || raw.name,
            email: created.email || raw.email,
            username: created.username || (raw.username || '').trim().toLowerCase(),
            password: created.initialPassword || (raw.password || '').trim() || created.employeeId || '',
          });
        }),
        catchError((err) => {
          console.error('Save failed', err);
          this.toastr.error(err.error?.message || 'Failed to save employee');
          return of(null);
        }),
        finalize(() => this.saving.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  formatTime(timeStr: string): string {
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

  async onSignatureFileSelected(event: Event) {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;

    this.signatureProcessing.set(true);
    try {
      const dataUrl = await processSignatureImageFile(file);
      this.form.controls.signatureUrl.setValue(dataUrl);
      this.signaturePreview.set(dataUrl);
      this.toastr.success('Signature loaded. Save the employee to apply.');
    } catch (err: any) {
      this.toastr.error(err?.message || 'Failed to process signature image');
    } finally {
      this.signatureProcessing.set(false);
      if (input) input.value = '';
    }
  }

  removeSignature() {
    this.form.controls.signatureUrl.setValue('');
    this.signaturePreview.set('');
  }

  copyCreatedCredentials() {
    const c = this.createdCredentials();
    if (!c) return;
    const text = [
      `Name: ${c.name}`,
      `Employee ID: ${c.employeeId}`,
      `Email: ${c.email}`,
      c.username ? `Username: ${c.username}` : '',
      `Password: ${c.password}`,
    ]
      .filter(Boolean)
      .join('\n');
    navigator.clipboard?.writeText(text).then(
      () => this.toastr.success('Login credentials copied'),
      () => this.toastr.info('Copy the credentials manually'),
    );
  }

  closeCredentialsModal() {
    this.createdCredentials.set(null);
    this.router.navigate(['/employees']);
  }

  cancel() {
    this.router.navigate(['/employees']);
  }
}
