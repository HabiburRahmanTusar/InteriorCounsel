import { Component, ChangeDetectionStrategy, signal, inject } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { catchError, finalize, of, tap } from 'rxjs';

import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'wfm-login',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, FormsModule, RouterLink],
  templateUrl: './login.component.html',
})
export class LoginComponent {
  private fb = inject(FormBuilder);
  private auth = inject(AuthService);
  private router = inject(Router);

  readonly hide = signal(true);
  readonly loading = signal(false);
  readonly errorMessage = signal<string | null>(null);

  // Two-Factor Authentication step state
  readonly requiresTwoFactor = signal(false);
  readonly twoFactorTempToken = signal('');
  readonly twoFactorEmail = signal('');
  twoFactorCode = '';

  readonly form = this.fb.nonNullable.group({
    email: ['admin@attendly.com', [Validators.required]],
    password: ['password123', [Validators.required, Validators.minLength(6)]],
    rememberMe: [true],
  });

  fillAdminDemo() {
    this.requiresTwoFactor.set(false);
    this.form.patchValue({
      email: 'admin@attendly.com',
      password: 'password123',
      rememberMe: true,
    });
  }

  fillShareholderDemo() {
    this.requiresTwoFactor.set(false);
    this.form.patchValue({
      email: 'partner@interiorcounsel.com',
      password: 'password123',
      rememberMe: true,
    });
  }

  private routeByRole(): void {
    const role = this.auth.currentRole();
    if (role === 'shareholder') {
      this.router.navigate(['/shareholder/portal']);
    } else if (role === 'employee') {
      this.router.navigate(['/attendance']);
    } else {
      this.router.navigate(['/dashboard']);
    }
  }

  submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.errorMessage.set(null);
    this.loading.set(true);
    const { email, password, rememberMe } = this.form.getRawValue();
    this.auth
      .login({ email: email.trim(), password, rememberMe })
      .pipe(
        tap((res: any) => {
          if (res?.requiresTwoFactor && res?.tempToken) {
            this.twoFactorTempToken.set(res.tempToken);
            this.twoFactorEmail.set(res.email || email);
            this.twoFactorCode = '';
            this.requiresTwoFactor.set(true);
            return;
          }
          this.routeByRole();
        }),
        catchError((err) => {
          this.errorMessage.set(err.error?.message || 'Invalid credentials.');
          console.error('Login failed', err);
          return of(null);
        }),
        finalize(() => this.loading.set(false)),
      )
      .subscribe();
  }

  submitTwoFactor() {
    const code = (this.twoFactorCode || '').trim();
    if (!code) {
      this.errorMessage.set('Please enter your 6-digit authenticator code or backup code.');
      return;
    }
    this.errorMessage.set(null);
    this.loading.set(true);
    this.auth
      .verifyTwoFactorLogin({
        tempToken: this.twoFactorTempToken(),
        code,
        rememberMe: this.form.getRawValue().rememberMe,
      })
      .pipe(
        tap(() => this.routeByRole()),
        catchError((err) => {
          this.errorMessage.set(err.error?.message || 'Invalid two-factor authentication code.');
          return of(null);
        }),
        finalize(() => this.loading.set(false)),
      )
      .subscribe();
  }

  backToLogin() {
    this.requiresTwoFactor.set(false);
    this.twoFactorTempToken.set('');
    this.twoFactorCode = '';
    this.errorMessage.set(null);
  }
}
