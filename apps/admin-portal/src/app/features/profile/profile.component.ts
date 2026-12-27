import { Component, ChangeDetectionStrategy, signal, computed, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, finalize, of, tap } from 'rxjs';
import { ToastrService } from 'ngx-toastr';

import { AuthService } from '../../core/services/auth.service';
import { processSignatureImageFile } from '../../core/utils/signature-upload.util';
import { DateInputComponent } from '../../shared/components/date-input/date-input.component';

export interface ProfileEducationRow {
  degree: string;
  institution: string;
  passingYear: string;
  result: string;
}

@Component({
  selector: 'wfm-profile',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent],
  templateUrl: './profile.component.html',
})
export class ProfileComponent implements OnInit {
  private auth = inject(AuthService);
  private route = inject(ActivatedRoute);
  private toastr = inject(ToastrService);

  readonly profile = signal<any | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly savingProfile = signal(false);
  readonly uploadingSignature = signal(false);
  readonly highlightTwoFactor = signal(false);

  // Two-Factor Authentication (2FA) signals & fields
  readonly twoFactorLoading = signal(false);
  readonly twoFactorSetupData = signal<{ secret: string; otpauthUrl: string; accountName: string } | null>(null);
  readonly twoFactorBackupCodes = signal<string[] | null>(null);
  readonly showDisableTwoFactor = signal(false);
  twoFactorVerifyCode = '';
  twoFactorDisablePassword = '';
  twoFactorDisableCode = '';

  readonly isAdmin = computed(() => (this.profile()?.role || this.auth.currentRole()) === 'admin');

  editModel: {
    phone: string;
    dob: string;
    gender: string;
    bloodGroup: string;
    nid: string;
    passport: string;
    maritalStatus: string;
    religion: string;
    nationality: string;
    fatherName: string;
    fatherMobile: string;
    motherName: string;
    motherMobile: string;
    spouseName: string;
    spouseMobile: string;
    childrenNamesText: string;
    previousExperience: string;
    presentAddress: string;
    permanentAddress: string;
    city: string;
    district: string;
    division: string;
    postalCode: string;
    emergencyContact: {
      name: string;
      relationship: string;
      phone: string;
      email: string;
      address: string;
    };
    education: ProfileEducationRow[];
  } = this.createEmptyModel();

  ngOnInit() {
    this.route.queryParamMap.subscribe((params) => {
      if (params.get('section') === '2fa' && !this.loading()) {
        this.scrollToTwoFactor();
      }
    });

    this.auth
      .getMe()
      .pipe(
        tap((res) => {
          this.profile.set(res);
          this.populateForm(res);
        }),
        catchError((err) => {
          console.error('Failed to load profile', err);
          this.error.set('Failed to load profile details. Please try again.');
          return of(null);
        }),
        finalize(() => {
          this.loading.set(false);
          if (this.route.snapshot.queryParamMap.get('section') === '2fa') {
            this.scrollToTwoFactor();
          }
        }),
      )
      .subscribe();
  }

  private scrollToTwoFactor(): void {
    setTimeout(() => {
      const el = document.getElementById('two-factor-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        this.highlightTwoFactor.set(true);
        setTimeout(() => this.highlightTwoFactor.set(false), 2000);
      }
    }, 120);
  }

  private createEmptyModel() {
    return {
      phone: '',
      dob: '',
      gender: '',
      bloodGroup: '',
      nid: '',
      passport: '',
      maritalStatus: '',
      religion: '',
      nationality: '',
      fatherName: '',
      fatherMobile: '',
      motherName: '',
      motherMobile: '',
      spouseName: '',
      spouseMobile: '',
      childrenNamesText: '',
      previousExperience: '',
      presentAddress: '',
      permanentAddress: '',
      city: '',
      district: '',
      division: '',
      postalCode: '',
      emergencyContact: {
        name: '',
        relationship: '',
        phone: '',
        email: '',
        address: '',
      },
      education: [],
    };
  }

  private populateForm(p: any): void {
    const ec = p?.emergencyContact || {};
    const eduList = Array.isArray(p?.education) ? p.education : [];
    const children = Array.isArray(p?.childrenNames) ? p.childrenNames : [];

    this.editModel = {
      phone: p?.phone || '',
      dob: p?.dob ? String(p.dob).slice(0, 10) : '',
      gender: p?.gender || '',
      bloodGroup: p?.bloodGroup || '',
      nid: p?.nid || '',
      passport: p?.passport || '',
      maritalStatus: p?.maritalStatus || '',
      religion: p?.religion || '',
      nationality: p?.nationality || '',
      fatherName: p?.fatherName || '',
      fatherMobile: p?.fatherMobile || '',
      motherName: p?.motherName || '',
      motherMobile: p?.motherMobile || '',
      spouseName: p?.spouseName || '',
      spouseMobile: p?.spouseMobile || '',
      childrenNamesText: children.join(', '),
      previousExperience: p?.previousExperience || '',
      presentAddress: p?.presentAddress || '',
      permanentAddress: p?.permanentAddress || '',
      city: p?.city || '',
      district: p?.district || '',
      division: p?.division || '',
      postalCode: p?.postalCode || '',
      emergencyContact: {
        name: ec.name || '',
        relationship: ec.relationship || '',
        phone: ec.phone || '',
        email: ec.email || '',
        address: ec.address || '',
      },
      education: eduList.map((row: any) => ({
        degree: row?.degree || '',
        institution: row?.institution || '',
        passingYear: row?.passingYear || '',
        result: row?.result || '',
      })),
    };
  }

  addEducationRow(): void {
    this.editModel.education.push({
      degree: '',
      institution: '',
      passingYear: '',
      result: '',
    });
  }

  removeEducationRow(index: number): void {
    this.editModel.education.splice(index, 1);
  }

  saveProfile(): void {
    this.savingProfile.set(true);
    const m = this.editModel;
    const payload = {
      phone: (m.phone || '').trim(),
      dob: (m.dob || '').trim(),
      gender: (m.gender || '').trim(),
      bloodGroup: (m.bloodGroup || '').trim(),
      nid: (m.nid || '').trim(),
      passport: (m.passport || '').trim(),
      maritalStatus: (m.maritalStatus || '').trim(),
      religion: (m.religion || '').trim(),
      nationality: (m.nationality || '').trim(),
      fatherName: (m.fatherName || '').trim(),
      fatherMobile: (m.fatherMobile || '').trim(),
      motherName: (m.motherName || '').trim(),
      motherMobile: (m.motherMobile || '').trim(),
      spouseName: (m.spouseName || '').trim(),
      spouseMobile: (m.spouseMobile || '').trim(),
      childrenNames: (m.childrenNamesText || '')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
      previousExperience: (m.previousExperience || '').trim(),
      presentAddress: (m.presentAddress || '').trim(),
      permanentAddress: (m.permanentAddress || '').trim(),
      city: (m.city || '').trim(),
      district: (m.district || '').trim(),
      division: (m.division || '').trim(),
      postalCode: (m.postalCode || '').trim(),
      emergencyContact: {
        name: (m.emergencyContact.name || '').trim(),
        relationship: (m.emergencyContact.relationship || '').trim(),
        phone: (m.emergencyContact.phone || '').trim(),
        email: (m.emergencyContact.email || '').trim(),
        address: (m.emergencyContact.address || '').trim(),
      },
      education: (m.education || [])
        .map((row) => ({
          degree: (row.degree || '').trim(),
          institution: (row.institution || '').trim(),
          passingYear: (row.passingYear || '').trim(),
          result: (row.result || '').trim(),
        }))
        .filter((row) => row.degree || row.institution),
    };

    this.auth
      .updateMyProfile(payload)
      .pipe(
        tap((updated) => {
          this.profile.set(updated);
          this.populateForm(updated);
          this.toastr.success('Profile details updated successfully');
        }),
        catchError((err) => {
          this.toastr.error(err?.error?.message || 'Failed to update profile details');
          return of(null);
        }),
        finalize(() => this.savingProfile.set(false)),
      )
      .subscribe();
  }

  userInitial(): string {
    const name = this.profile()?.name || '';
    return name ? name.charAt(0).toUpperCase() : 'U';
  }

  getShift(): any {
    return this.profile()?.shiftId;
  }

  getEmployeeTypeLabel(): string {
    const et = this.profile()?.employeeType;
    if (!et) return '—';
    return typeof et === 'object' ? et.label || et.name || '—' : String(et);
  }

  getReportsToLabel(): string {
    const r = this.profile()?.reportsTo;
    if (!r) return '—';
    return typeof r === 'object' ? `${r.name}${r.employeeId ? ' (' + r.employeeId + ')' : ''}` : String(r);
  }

  formatDisplayDate(val?: string): string {
    if (!val) return '—';
    const d = new Date(val);
    if (isNaN(d.getTime())) return val;
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  money(val?: number): string {
    if (val === undefined || val === null) return '৳0';
    return '৳' + Number(val).toLocaleString('en-US');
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

  async onSignatureSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;

    this.uploadingSignature.set(true);
    try {
      const dataUrl = await processSignatureImageFile(file);
      this.auth
        .updateMySignature(dataUrl)
        .pipe(
          tap((updated) => {
            this.profile.set(updated);
            this.toastr.success('Signature uploaded successfully');
          }),
          catchError((err) => {
            this.toastr.error(err?.error?.message || 'Failed to save signature');
            return of(null);
          }),
          finalize(() => this.uploadingSignature.set(false)),
        )
        .subscribe();
    } catch (err: any) {
      this.toastr.error(err?.message || 'Failed to process signature image');
      this.uploadingSignature.set(false);
    } finally {
      if (input) input.value = '';
    }
  }

  removeSignature(): void {
    this.uploadingSignature.set(true);
    this.auth
      .updateMySignature('')
      .pipe(
        tap((updated) => {
          this.profile.set(updated);
          this.toastr.success('Signature removed');
        }),
        catchError((err) => {
          this.toastr.error(err?.error?.message || 'Failed to remove signature');
          return of(null);
        }),
        finalize(() => this.uploadingSignature.set(false)),
      )
      .subscribe();
  }

  // ---- Two-Factor Authentication (2FA) ----
  getTwoFactorQrUrl(otpauthUrl: string): string {
    return `https://api.qrserver.com/v1/create-qr-code/?size=200x200&ecc=M&data=${encodeURIComponent(otpauthUrl)}`;
  }

  startTwoFactorSetup(): void {
    this.twoFactorLoading.set(true);
    this.twoFactorBackupCodes.set(null);
    this.twoFactorVerifyCode = '';
    this.auth
      .setupTwoFactor()
      .pipe(
        tap((data) => this.twoFactorSetupData.set(data)),
        catchError((err) => {
          this.toastr.error(err?.error?.message || 'Failed to start 2FA setup');
          return of(null);
        }),
        finalize(() => this.twoFactorLoading.set(false)),
      )
      .subscribe();
  }

  cancelTwoFactorSetup(): void {
    this.twoFactorSetupData.set(null);
    this.twoFactorVerifyCode = '';
  }

  confirmEnableTwoFactor(): void {
    const code = (this.twoFactorVerifyCode || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      this.toastr.warning('Please enter the 6-digit code from your authenticator app');
      return;
    }
    this.twoFactorLoading.set(true);
    this.auth
      .enableTwoFactor(code)
      .pipe(
        tap((res) => {
          this.twoFactorSetupData.set(null);
          this.twoFactorVerifyCode = '';
          this.twoFactorBackupCodes.set(res.backupCodes || []);
          this.profile.update((curr) => (curr ? { ...curr, twoFactorEnabled: true } : curr));
          this.toastr.success('Two-factor authentication enabled!');
        }),
        catchError((err) => {
          this.toastr.error(err?.error?.message || 'Invalid verification code');
          return of(null);
        }),
        finalize(() => this.twoFactorLoading.set(false)),
      )
      .subscribe();
  }

  copyTwoFactorSecret(secret: string): void {
    navigator.clipboard?.writeText(secret).then(
      () => this.toastr.success('Secret key copied'),
      () => this.toastr.info(secret),
    );
  }

  copyAllBackupCodes(): void {
    const codes = this.twoFactorBackupCodes() || [];
    if (!codes.length) return;
    navigator.clipboard?.writeText(codes.join('\n')).then(
      () => this.toastr.success('Backup recovery codes copied'),
      () => this.toastr.info('Select and copy the codes manually'),
    );
  }

  confirmDisableTwoFactor(): void {
    if (!this.twoFactorDisablePassword || !this.twoFactorDisableCode.trim()) {
      this.toastr.warning('Enter your current password and a valid 2FA/backup code');
      return;
    }
    this.twoFactorLoading.set(true);
    this.auth
      .disableTwoFactor({
        password: this.twoFactorDisablePassword,
        code: this.twoFactorDisableCode.trim(),
      })
      .pipe(
        tap(() => {
          this.profile.update((curr) => (curr ? { ...curr, twoFactorEnabled: false } : curr));
          this.showDisableTwoFactor.set(false);
          this.twoFactorDisablePassword = '';
          this.twoFactorDisableCode = '';
          this.twoFactorBackupCodes.set(null);
          this.toastr.success('Two-factor authentication disabled');
        }),
        catchError((err) => {
          this.toastr.error(err?.error?.message || 'Failed to disable 2FA');
          return of(null);
        }),
        finalize(() => this.twoFactorLoading.set(false)),
      )
      .subscribe();
  }
}
