import {
  Component,
  ChangeDetectionStrategy,
  ElementRef,
  EventEmitter,
  Input,
  Output,
  ViewChild,
  forwardRef,
  signal,
  computed,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/**
 * Reusable DD/MM/YYYY date input component.
 * - Always displays and accepts dates in dd/mm/yyyy format (independent of OS/browser locale).
 * - Internally reads/writes standard ISO YYYY-MM-DD strings for API, ngModel, and FormControl compatibility.
 * - Includes an embedded calendar picker icon anchored to a hidden native date picker.
 */
@Component({
  selector: 'wfm-date-input',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => DateInputComponent),
      multi: true,
    },
  ],
  template: `
    <div class="relative w-full">
      <input
        type="text"
        [value]="displayValue()"
        [placeholder]="placeholder"
        [disabled]="isDisabled()"
        [attr.required]="required ? '' : null"
        inputmode="numeric"
        autocomplete="off"
        maxlength="10"
        (input)="onTextInput($event)"
        (blur)="onBlur()"
        [class]="computedInputClass()"
      />
      <input
        #nativePicker
        type="date"
        [value]="isoValue()"
        [attr.min]="min || null"
        [attr.max]="max || null"
        [disabled]="isDisabled()"
        (change)="onNativePick($event)"
        tabindex="-1"
        aria-hidden="true"
        class="absolute inset-0 w-full h-full opacity-0 pointer-events-none"
      />
      <button
        type="button"
        (click)="openPicker()"
        [disabled]="isDisabled()"
        title="Pick date (dd/mm/yyyy)"
        aria-label="Open calendar"
        class="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400 hover:text-amber-600 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      </button>
    </div>
  `,
})
export class DateInputComponent implements ControlValueAccessor {
  @ViewChild('nativePicker') private nativePicker?: ElementRef<HTMLInputElement>;

  @Input() placeholder = 'dd/mm/yyyy';
  @Input() min = '';
  @Input() max = '';
  @Input() required = false;

  private readonly _inputClass = signal<string>(
    'w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-amber-500 font-medium',
  );
  @Input() set inputClass(cls: string) {
    if (cls) this._inputClass.set(cls);
  }

  readonly computedInputClass = computed(() => {
    const base = this._inputClass();
    return base.includes('pr-') ? base : `${base} pr-9`;
  });

  readonly isoValue = signal<string>('');
  readonly displayValue = signal<string>('');
  readonly isDisabled = signal<boolean>(false);

  @Input() set value(v: string | null | undefined) {
    const iso = this.normalizeIncomingIso(v);
    this.isoValue.set(iso);
    this.displayValue.set(this.isoToDisplay(iso));
  }
  get value(): string {
    return this.isoValue();
  }

  @Input() set disabled(v: boolean) {
    this.isDisabled.set(Boolean(v));
  }

  @Output() valueChange = new EventEmitter<string>();

  private onChange: (value: string) => void = () => {};
  private onTouched: () => void = () => {};

  writeValue(v: string | null | undefined): void {
    const iso = this.normalizeIncomingIso(v);
    this.isoValue.set(iso);
    this.displayValue.set(this.isoToDisplay(iso));
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.isDisabled.set(isDisabled);
  }

  openPicker(): void {
    if (this.isDisabled()) return;
    const el = this.nativePicker?.nativeElement;
    if (!el) return;
    try {
      if (typeof (el as any).showPicker === 'function') {
        (el as any).showPicker();
        return;
      }
    } catch {}
    el.focus();
    el.click();
  }

  onNativePick(event: Event): void {
    const val = (event.target as HTMLInputElement).value || '';
    const iso = this.normalizeIncomingIso(val);
    this.isoValue.set(iso);
    this.displayValue.set(this.isoToDisplay(iso));
    this.onChange(iso);
    this.valueChange.emit(iso);
    this.onTouched();
  }

  onTextInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    this.displayValue.set(raw);

    const trimmed = raw.trim();
    if (!trimmed) {
      this.isoValue.set('');
      this.onChange('');
      this.valueChange.emit('');
      return;
    }

    const parsed = this.parseDisplayToIso(trimmed);
    if (parsed !== null) {
      this.isoValue.set(parsed);
      this.onChange(parsed);
      this.valueChange.emit(parsed);
    }
  }

  onBlur(): void {
    const trimmed = this.displayValue().trim();
    if (!trimmed) {
      this.isoValue.set('');
      this.displayValue.set('');
    } else {
      const parsed = this.parseDisplayToIso(trimmed);
      if (parsed) {
        this.isoValue.set(parsed);
        this.displayValue.set(this.isoToDisplay(parsed));
        this.onChange(parsed);
        this.valueChange.emit(parsed);
      } else {
        // Revert invalid partial input back to last valid ISO date
        this.displayValue.set(this.isoToDisplay(this.isoValue()));
      }
    }
    this.onTouched();
  }

  private normalizeIncomingIso(v: string | null | undefined): string {
    if (!v) return '';
    const s = String(v).trim();
    const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }
    const parsed = this.parseDisplayToIso(s);
    return parsed || '';
  }

  private isoToDisplay(iso: string): string {
    if (!iso) return '';
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  private parseDisplayToIso(text: string): string | null {
    // Support pasting YYYY-MM-DD
    const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) {
      const y = parseInt(isoMatch[1], 10);
      const mo = parseInt(isoMatch[2], 10);
      const d = parseInt(isoMatch[3], 10);
      if (this.isValidDate(y, mo, d)) {
        return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
      }
      return null;
    }

    // Support DD/MM/YYYY, D/M/YYYY, DD-MM-YYYY, DD.MM.YYYY
    const dmyMatch = text.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/);
    if (!dmyMatch) return null;
    const d = parseInt(dmyMatch[1], 10);
    const mo = parseInt(dmyMatch[2], 10);
    const y = parseInt(dmyMatch[3], 10);
    if (!this.isValidDate(y, mo, d)) return null;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  private isValidDate(year: number, month: number, day: number): boolean {
    if (year < 1900 || year > 2100) return false;
    if (month < 1 || month > 12) return false;
    if (day < 1 || day > 31) return false;
    const dt = new Date(year, month - 1, day);
    return dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day;
  }
}
