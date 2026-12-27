import {
  Component,
  ChangeDetectionStrategy,
  signal,
  inject,
  OnDestroy,
  effect,
  computed,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';
import { catchError, finalize, of, tap } from 'rxjs';

import { AttendanceService } from '../../core/services/attendance.service';
import { DateInputComponent } from '../../shared/components/date-input/date-input.component';
import { AuthService } from '../../core/services/auth.service';
import { ExportService } from '../../core/services/export.service';
import { ToastrService } from 'ngx-toastr';
import {
  DailyAttendanceRow,
  Attendance,
  AttendanceStatus,
} from '../../core/models/attendance.model';

@Component({
  selector: 'wfm-attendance-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DateInputComponent],
  templateUrl: './attendance-view.component.html',
})
export class AttendanceViewComponent implements OnDestroy {
  private attendanceService = inject(AttendanceService);
  private authService = inject(AuthService);
  private exportService = inject(ExportService);
  private toastr = inject(ToastrService);
  private destroy$ = new Subject<void>();

  readonly currentRole = this.authService.currentRole;

  // Tabs & state
  readonly activeTab = signal<'my' | 'daily' | 'monthly'>('daily');
  readonly loading = signal(false);
  readonly rows = signal<DailyAttendanceRow[]>([]);
  readonly date = signal(this.getToday());

  // Monthly Hour Targets
  readonly selectedMonth = signal(this.getCurrentMonthStr());
  readonly monthlyLoading = signal(false);
  readonly monthlyRows = signal<any[]>([]);

  readonly monthlyMetCount = computed(
    () => this.monthlyRows().filter((r) => r.shortfallHours <= 0).length,
  );
  readonly monthlyShortfallCount = computed(
    () => this.monthlyRows().filter((r) => r.shortfallHours > 0).length,
  );
  readonly monthlyTotalDeductions = computed(() =>
    this.monthlyRows().reduce((sum, r) => sum + (Number(r.estimatedHourlyDeduction) || 0), 0),
  );

  readonly totalEmployees = computed(() => this.rows().length);
  readonly totalPresent = computed(
    () => this.rows().filter((r) => r.status === 'On Time' || r.status === 'Late').length,
  );
  readonly totalLate = computed(() => this.rows().filter((r) => r.status === 'Late').length);
  readonly totalAbsent = computed(() => this.rows().filter((r) => r.status === 'Absent').length);

  // Self Check-in / Check-out (Available to ALL users)
  readonly todayStatus = signal<AttendanceStatus | null>(null);
  readonly checkingInOut = signal(false);
  readonly locationStatus = signal<string>('');
  readonly userProfile = signal<any | null>(null);

  readonly historyItems = signal<Attendance[]>([]);
  readonly historyTotal = signal(0);
  readonly historyPage = signal(1);
  readonly historyLoading = signal(false);

  private getToday(): string {
    return new Date().toISOString().split('T')[0];
  }

  private getCurrentMonthStr(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  getTodayDateString(): string {
    return new Date().toISOString();
  }

  switchTab(tab: 'my' | 'daily' | 'monthly') {
    this.activeTab.set(tab);
    if (tab === 'my') {
      this.loadTodayStatus();
      this.loadHistory();
    } else if (tab === 'daily') {
      this.loadDaily();
    } else if (tab === 'monthly' && this.monthlyRows().length === 0) {
      this.loadMonthlyHours();
    }
  }

  onMonthChange(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    if (value) {
      this.selectedMonth.set(value);
      this.loadMonthlyHours();
    }
  }

  loadMonthlyHours() {
    this.monthlyLoading.set(true);
    this.attendanceService
      .getMonthlyHours(this.selectedMonth())
      .pipe(
        tap((data) => this.monthlyRows.set(data || [])),
        catchError(() => {
          this.toastr.error('Failed to load monthly target hours');
          return of([]);
        }),
        finalize(() => this.monthlyLoading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  private loadedRole: string | null = null;

  constructor() {
    effect(
      () => {
        const role = this.currentRole();
        if (!role) {
          this.loadedRole = null;
          return;
        }
        if (role === this.loadedRole) return;
        this.loadedRole = role;

        // Every logged-in user can check in/out with GPS location
        this.loadTodayStatus();
        this.loadProfile();
        this.loadHistory();

        if (role === 'employee') {
          this.activeTab.set('my');
        } else {
          this.activeTab.set('daily');
          this.loadDaily();
        }
      },
      { allowSignalWrites: true },
    );
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadTodayStatus() {
    this.attendanceService
      .status()
      .pipe(
        tap((status) => this.todayStatus.set(status)),
        catchError((err) => {
          console.error('Failed to load today status', err);
          return of(null);
        }),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  loadProfile() {
    this.authService
      .getMe()
      .pipe(
        tap((profile) => this.userProfile.set(profile)),
        catchError((err) => {
          console.error('Failed to load profile', err);
          return of(null);
        }),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  loadHistory() {
    this.historyLoading.set(true);
    this.attendanceService
      .history({
        page: this.historyPage(),
        limit: 10,
      })
      .pipe(
        tap((res) => {
          this.historyItems.set(res.items);
          this.historyTotal.set(res.total);
        }),
        catchError((err) => {
          console.error('Failed to load history', err);
          return of({ items: [], total: 0 });
        }),
        finalize(() => this.historyLoading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  prevHistoryPage() {
    if (this.historyPage() > 1) {
      this.historyPage.update((p) => p - 1);
      this.loadHistory();
    }
  }

  nextHistoryPage() {
    const totalPages = Math.ceil(this.historyTotal() / 10) || 1;
    if (this.historyPage() < totalPages) {
      this.historyPage.update((p) => p + 1);
      this.loadHistory();
    }
  }

  checkIn() {
    this.checkingInOut.set(true);
    this.locationStatus.set('Acquiring GPS location...');
    this.getCoordinates()
      .then((coords) => {
        this.attendanceService
          .checkIn(coords)
          .pipe(
            tap(() => {
              this.toastr.success('Check-in recorded with GPS location', 'Success');
              this.loadTodayStatus();
              this.loadHistory();
              if (this.currentRole() !== 'employee') {
                this.loadDaily();
              }
            }),
            catchError((err) => {
              const msg = err.error?.message || 'Check-in failed. Please try again.';
              this.toastr.error(msg, 'Error');
              return of(null);
            }),
            finalize(() => {
              this.checkingInOut.set(false);
              this.locationStatus.set('');
            }),
            takeUntil(this.destroy$),
          )
          .subscribe();
      })
      .catch((err) => {
        this.toastr.error(err.message || 'Failed to get location', 'Location Error');
        this.checkingInOut.set(false);
        this.locationStatus.set('');
      });
  }

  checkOut() {
    this.checkingInOut.set(true);
    this.locationStatus.set('Acquiring GPS location...');
    this.getCoordinates()
      .then((coords) => {
        this.attendanceService
          .checkOut(coords)
          .pipe(
            tap(() => {
              this.toastr.success('Check-out recorded with GPS location', 'Success');
              this.loadTodayStatus();
              this.loadHistory();
              if (this.currentRole() !== 'employee') {
                this.loadDaily();
              }
            }),
            catchError((err) => {
              const msg = err.error?.message || 'Check-out failed. Please try again.';
              this.toastr.error(msg, 'Error');
              return of(null);
            }),
            finalize(() => {
              this.checkingInOut.set(false);
              this.locationStatus.set('');
            }),
            takeUntil(this.destroy$),
          )
          .subscribe();
      })
      .catch((err) => {
        this.toastr.error(err.message || 'Failed to get location', 'Location Error');
        this.checkingInOut.set(false);
        this.locationStatus.set('');
      });
  }

  private getCoordinates(): Promise<{ latitude: number; longitude: number; address?: string }> {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        this.locationStatus.set('GPS unavailable — using default office coordinates');
        return resolve({
          latitude: 23.8103,
          longitude: 90.4125,
          address: 'Default Location (Dhaka)',
        });
      }
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          let address: string | undefined;
          try {
            const res = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`,
            );
            const data = await res.json();
            address = data.display_name;
          } catch (e) {
            console.error('Reverse geocoding failed', e);
          }
          const finalAddress = address || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
          this.locationStatus.set('GPS location captured');
          resolve({
            latitude: lat,
            longitude: lon,
            address: finalAddress,
          });
        },
        () => {
          this.locationStatus.set('Location permission denied — fallback coordinates used');
          this.toastr.warning(
            'Browser GPS permission denied. Fallback coordinates were stored instead.',
            'Location Warning',
          );
          resolve({
            latitude: 23.8103,
            longitude: 90.4125,
            address: 'Location Permission Denied (Default Dhaka)',
          });
        },
        { enableHighAccuracy: true, timeout: 6000 },
      );
    });
  }

  // Admin daily logs
  loadDaily() {
    this.loading.set(true);
    this.attendanceService
      .daily(this.date())
      .pipe(
        tap((data) => this.rows.set(data)),
        catchError((err) => {
          console.error('Failed to load attendance', err);
          return of([]);
        }),
        finalize(() => this.loading.set(false)),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  onDateChange(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.onDateValueChange(value);
  }

  onDateValueChange(value: string) {
    if (value) {
      this.date.set(value);
      this.loadDaily();
    }
  }

  // Format helpers
  formatTime(isoString?: string): string {
    if (!isoString) return '—';
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return isoString;
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }

  formatDate(isoString?: string): string {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return isoString;
    return date.toLocaleDateString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  formatWorkingHours(minutes: number): string {
    if (!minutes) return '0h';
    const hrs = Math.floor(minutes / 60);
    const mins = minutes % 60;
    if (hrs === 0) return `${mins}m`;
    return `${hrs}h ${mins}m`;
  }

  hasCoords(location?: { latitude?: number; longitude?: number; address?: string }): boolean {
    return (
      typeof location?.latitude === 'number' &&
      Number.isFinite(location.latitude) &&
      typeof location?.longitude === 'number' &&
      Number.isFinite(location.longitude)
    );
  }

  formatCoords(location?: { latitude?: number; longitude?: number; address?: string }): string {
    if (!location) {
      return '';
    }
    if (location.address) {
      return location.address;
    }
    if (this.hasCoords(location)) {
      return `${location.latitude!.toFixed(5)}, ${location.longitude!.toFixed(5)}`;
    }
    return '';
  }

  format12Hour(timeStr?: string): string {
    if (!timeStr) return '';
    const parts = timeStr.split(':');
    if (parts.length !== 2) return timeStr;
    let hour = parseInt(parts[0], 10);
    const minute = parts[1];
    if (isNaN(hour)) return timeStr;
    const ampm = hour >= 12 ? 'PM' : 'AM';
    hour = hour % 12;
    hour = hour ? hour : 12;
    const strHour = hour < 10 ? `0${hour}` : `${hour}`;
    return `${strHour}:${minute} ${ampm}`;
  }

  exportExcel() {
    if (this.activeTab() === 'my' || this.currentRole() === 'employee') {
      const history = this.historyItems();
      if (!history || history.length === 0) {
        this.toastr.warning('No attendance history to export', 'Export Warning');
        return;
      }
      const rows = history.map((item) => [
        item.attendanceDate ? new Date(item.attendanceDate).toISOString().slice(0, 10) : '—',
        item.checkIn?.time ? new Date(item.checkIn.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
        this.formatCoords(item.checkIn?.location) || '—',
        item.checkOut?.time ? new Date(item.checkOut.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
        this.formatCoords(item.checkOut?.location) || '—',
        this.formatWorkingHours(item.workingMinutes),
      ]);
      this.exportService.exportToExcel({
        filename: `InteriorCounsel_My_Attendance_${this.getToday()}`,
        title: 'Personal Attendance Log (With GPS Locations)',
        subtitle: `Generated: ${new Date().toLocaleDateString()}`,
        headers: ['Date', 'Check-In', 'Check-In Location', 'Check-Out', 'Check-Out Location', 'Work Duration'],
        rows,
      });
      this.toastr.success('Attendance history exported to Excel', 'Export Complete');
    } else {
      const rows = this.rows();
      if (!rows || rows.length === 0) {
        this.toastr.warning('No daily attendance records to export', 'Export Warning');
        return;
      }
      const dataRows = rows.map((r) => [
        r.employeeCode || r.employeeId || '—',
        r.employeeName || '—',
        r.checkIn?.time ? new Date(r.checkIn.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
        this.formatCoords(r.checkIn?.location) || '—',
        r.checkOut?.time ? new Date(r.checkOut.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
        this.formatCoords(r.checkOut?.location) || '—',
        this.formatWorkingHours(r.workingMinutes),
        r.status || (r.checkIn ? 'Present' : 'Absent'),
      ]);
      this.exportService.exportToExcel({
        filename: `InteriorCounsel_Daily_Attendance_${this.date()}`,
        title: `Daily Attendance Log — ${this.date()}`,
        subtitle: `Total Staff: ${rows.length} | Present: ${this.totalPresent()} | Late: ${this.totalLate()} | Absent: ${this.totalAbsent()}`,
        headers: ['Emp ID', 'Employee Name', 'Check In', 'Check-In Location', 'Check Out', 'Check-Out Location', 'Work Hours', 'Status'],
        rows: dataRows,
      });
      this.toastr.success('Daily attendance sheet exported to Excel', 'Export Complete');
    }
  }

  exportPdf() {
    if (this.activeTab() === 'my' || this.currentRole() === 'employee') {
      const history = this.historyItems();
      if (!history || history.length === 0) {
        this.toastr.warning('No attendance history to export', 'Export Warning');
        return;
      }
      const rows = history.map((item) => [
        item.attendanceDate ? new Date(item.attendanceDate).toISOString().slice(0, 10) : '—',
        item.checkIn?.time ? new Date(item.checkIn.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
        this.formatCoords(item.checkIn?.location) || '—',
        item.checkOut?.time ? new Date(item.checkOut.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
        this.formatCoords(item.checkOut?.location) || '—',
        this.formatWorkingHours(item.workingMinutes),
      ]);
      this.exportService.exportToPdf({
        filename: `InteriorCounsel_My_Attendance_${this.getToday()}`,
        title: 'Personal Attendance Audit Log',
        subtitle: `Generated: ${new Date().toLocaleDateString()}`,
        headers: ['Date', 'Check-In', 'In Location', 'Check-Out', 'Out Location', 'Duration'],
        rows,
        orientation: 'landscape',
      });
      this.toastr.success('Attendance history exported to PDF', 'Export Complete');
    } else {
      const rows = this.rows();
      if (!rows || rows.length === 0) {
        this.toastr.warning('No daily attendance records to export', 'Export Warning');
        return;
      }
      const dataRows = rows.map((r) => [
        r.employeeCode || r.employeeId || '—',
        r.employeeName || '—',
        r.checkIn?.time ? new Date(r.checkIn.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
        this.formatCoords(r.checkIn?.location) || '—',
        r.checkOut?.time ? new Date(r.checkOut.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
        this.formatCoords(r.checkOut?.location) || '—',
        this.formatWorkingHours(r.workingMinutes),
        r.status || (r.checkIn ? 'Present' : 'Absent'),
      ]);
      this.exportService.exportToPdf({
        filename: `InteriorCounsel_Daily_Attendance_${this.date()}`,
        title: `Daily Attendance Sheet — ${this.date()}`,
        subtitle: `Total Staff: ${rows.length} | Present: ${this.totalPresent()} | Late: ${this.totalLate()} | Absent: ${this.totalAbsent()}`,
        headers: ['Emp ID', 'Employee Name', 'In', 'In Location', 'Out', 'Out Location', 'Hours', 'Status'],
        rows: dataRows,
        orientation: 'landscape',
      });
      this.toastr.success('Daily attendance sheet exported to PDF', 'Export Complete');
    }
  }
}
