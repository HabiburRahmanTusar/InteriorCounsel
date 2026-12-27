import { Component, ChangeDetectionStrategy, signal, inject, OnDestroy } from '@angular/core';
import { Subject, of } from 'rxjs';
import { catchError, finalize, tap, takeUntil } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { CalendarService, HolidayRecord } from '../../core/services/calendar.service';
import { DeleteConfirmModalComponent } from '../../shared/components/delete-confirm-modal/delete-confirm-modal.component';
import { DateInputComponent } from '../../shared/components/date-input/date-input.component';

@Component({
  selector: 'wfm-holidays-settings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DeleteConfirmModalComponent, DateInputComponent],
  templateUrl: './holidays.component.html',
})
export class HolidaysSettingsComponent implements OnDestroy {
  private calendarService = inject(CalendarService);
  private toastr = inject(ToastrService);
  private destroy$ = new Subject<void>();

  readonly loading = signal(true);
  readonly submitting = signal(false);
  readonly showAddModal = signal(false);
  readonly holidays = signal<HolidayRecord[]>([]);
  readonly selectedHoliday = signal<HolidayRecord | null>(null);
  readonly showDeleteConfirm = signal(false);
  readonly deletingHoliday = signal(false);

  constructor() {
    this.loadHolidays();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadHolidays() {
    this.loading.set(true);
    this.calendarService
      .getHolidays()
      .pipe(
        tap((data) => this.holidays.set(data)),
        catchError((err) => {
          console.error('Failed to load holidays', err);
          this.toastr.error('Failed to load holidays', 'Error');
          return of([]);
        }),
        finalize(() => this.loading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    });
  }

  openAddModal() {
    this.showAddModal.set(true);
  }

  closeAddModal() {
    this.showAddModal.set(false);
  }

  submitHoliday(name: string, date: string) {
    if (!name.trim() || !date) {
      this.toastr.warning('Please enter all required fields', 'Warning');
      return;
    }
    this.submitting.set(true);
    this.calendarService
      .createHoliday(name, date)
      .pipe(
        tap((newHoliday) => {
          this.toastr.success('Holiday created successfully', 'Success');
          this.loadHolidays();
          this.closeAddModal();
        }),
        catchError((err) => {
          console.error('Failed to create holiday', err);
          this.toastr.error(err.error?.message || 'Failed to create holiday', 'Error');
          return of(null);
        }),
        finalize(() => this.submitting.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  openDetailsModal(holiday: HolidayRecord) {
    this.selectedHoliday.set(holiday);
  }

  closeDetailsModal() {
    this.selectedHoliday.set(null);
    this.showDeleteConfirm.set(false);
  }

  get holidayDeleteReminders(): string[] {
    const h = this.selectedHoliday();
    if (!h) return [];
    return [
      `Deleting holiday "${h.name}" (${this.formatDate(h.date)}) will trigger attendance and salary recalculation across connected payroll periods.`,
    ];
  }

  openDeleteWarning() {
    if (!this.selectedHoliday()) return;
    this.showDeleteConfirm.set(true);
  }

  confirmDeleteHoliday() {
    const holiday = this.selectedHoliday();
    if (!holiday || this.deletingHoliday()) return;
    this.deletingHoliday.set(true);
    this.calendarService
      .deleteHoliday(holiday._id)
      .pipe(
        tap(() => {
          this.deletingHoliday.set(false);
          this.closeDetailsModal();
          this.toastr.success('Holiday deleted successfully', 'Success');
          this.loadHolidays();
        }),
        catchError((err) => {
          this.deletingHoliday.set(false);
          console.error('Failed to delete holiday', err);
          this.toastr.error('Failed to delete holiday', 'Error');
          return of(null);
        }),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  deleteHoliday(holiday: HolidayRecord) {
    this.openDetailsModal(holiday);
    this.openDeleteWarning();
  }
}
