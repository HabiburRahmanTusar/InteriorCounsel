import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

export const BD_MOBILE_REGEX = /^(?:\+?88)?01[3-9]\d{8}$/;

export const MOBILE_ERROR_MESSAGE =
  'Enter a valid 11-digit mobile number (e.g. 01712345678 or +8801712345678).';

export function normalizeMobile(value: string | null | undefined): string {
  return (value || '').trim().replace(/[\s\-()]/g, '');
}

export function isValidBdMobile(value: string | null | undefined, required = false): boolean {
  const normalized = normalizeMobile(value);
  if (!normalized) {
    return !required;
  }
  return BD_MOBILE_REGEX.test(normalized);
}

export function bdMobileValidator(required = false): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const val = control.value;
    return isValidBdMobile(val, required) ? null : { invalidMobile: true };
  };
}
