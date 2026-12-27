import { Component, ChangeDetectionStrategy, signal, inject, OnDestroy } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';
import { catchError, finalize, of, tap } from 'rxjs';
import { ToastrService } from 'ngx-toastr';

import { SettingsService } from '../../core/services/settings.service';
import { AuthService } from '../../core/services/auth.service';
import { DeleteConfirmModalComponent } from '../../shared/components/delete-confirm-modal/delete-confirm-modal.component';

@Component({
  selector: 'wfm-settings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DeleteConfirmModalComponent],
  templateUrl: './settings.component.html',
})
export class SettingsComponent implements OnDestroy {
  private settingsService = inject(SettingsService);
  private authService = inject(AuthService);
  private toastr = inject(ToastrService);
  private router = inject(Router);
  private destroy$ = new Subject<void>();

  readonly activeTab = signal('rules');
  readonly rules = signal<Record<string, any>>({});
  readonly company = signal<Record<string, any>>({});
  readonly savingRules = signal(false);
  readonly savingCompany = signal(false);
  readonly clearingDb = signal(false);
  readonly showResetAllConfirm = signal(false);
  readonly resettingAll = signal(false);
  readonly lastResetSummary = signal<Array<{ label: string; count: number }> | null>(null);

  readonly resetAllReminders = [
    'Permanently deletes ALL non-admin users/employees, attendance logs, leaves, policies, workflows, salaries, deductions, shifts, and holidays.',
    'Permanently deletes ALL customers, suppliers, projects, quotations, bills, vendor bills, products, cash in/out, bank transfers, financial records, petty cash, and shareholder wallets.',
    'Admin account(s) and core system settings (company, calendar, leave types, employee types, roles) will be preserved.',
  ];

  constructor() {
    this.loadCompany();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadCompany() {
    this.settingsService
      .getCompany()
      .pipe(
        tap((data: any) => this.company.set(data || {})),
        catchError(() => of(null)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  updateRule(key: string, value: any) {
    this.rules.update((r) => ({ ...r, [key]: value }));
  }

  onGracePeriodInput(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.updateRule('defaultGracePeriodMinutes', Number(value));
  }

  onTimezoneInput(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.updateRule('defaultTimezone', value);
  }

  saveRules() {
    this.savingRules.set(true);
    const payload = {
      defaultGracePeriodMinutes: this.rules()['defaultGracePeriodMinutes'] ?? 15,
      defaultTimezone: this.rules()['defaultTimezone'] ?? 'UTC+6',
    };
    this.settingsService
      .updateAttendanceRules(payload)
      .pipe(
        tap(() => {}),
        catchError((err) => {
          console.error('Failed to save rules', err);
          return of(null);
        }),
        finalize(() => this.savingRules.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  updateCompany(key: string, value: string) {
    this.company.update((c) => ({ ...c, [key]: value }));
  }

  onCompanyNameInput(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.updateCompany('name', value);
  }

  onLegalNameInput(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.updateCompany('legalName', value);
  }

  saveCompany() {
    this.savingCompany.set(true);
    this.settingsService
      .updateCompany(this.company())
      .pipe(
        tap(() => {}),
        catchError((err) => {
          console.error('Failed to save company', err);
          return of(null);
        }),
        finalize(() => this.savingCompany.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  confirmResetAllExceptAdmin() {
    if (this.resettingAll()) return;
    this.resettingAll.set(true);
    this.settingsService
      .resetAllExceptAdmin()
      .pipe(
        tap((res: any) => {
          try {
            localStorage.removeItem('ic_erp_manual_attendance');
          } catch {}
          const data = res?.data || res || {};
          const entries = Object.entries(data)
            .filter(([, v]) => typeof v === 'number' && v > 0)
            .map(([k, v]) => ({
              label: k.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase()),
              count: Number(v),
            }));
          this.lastResetSummary.set(entries);
          this.showResetAllConfirm.set(false);
          this.toastr.success('All data cleared successfully. Admin account(s) preserved.');
        }),
        catchError((err) => {
          console.error('Failed to clear all data', err);
          this.toastr.error(err.error?.message || err.message || 'Failed to clear data');
          return of(null);
        }),
        finalize(() => this.resettingAll.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  cleanDatabase() {
    const confirmed = confirm(
      'WARNING: Are you absolutely sure you want to completely wipe and reset the database?\n\nThis will delete all employees, shifts, attendance logs, and policies, then log you out. This action cannot be undone.',
    );
    if (!confirmed) return;

    this.clearingDb.set(true);
    this.settingsService
      .cleanDatabase()
      .pipe(
        tap(() => {
          this.authService.clearSession();
          alert(
            'Database successfully reset!\n\nPlease log in again using the default credentials:\nEmail: admin@attendly.com\nPassword: password123',
          );
          this.router.navigate(['/login']);
        }),
        catchError((err) => {
          console.error('Failed to clean database', err);
          alert(
            'Error resetting database: ' + (err.error?.message || err.message || 'Unknown error'),
          );
          return of(null);
        }),
        finalize(() => this.clearingDb.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }
}
