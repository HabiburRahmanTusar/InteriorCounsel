import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';

@Component({
  selector: 'wfm-delete-confirm-modal',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (open) {
      <div
        class="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        (click)="cancel.emit()"
      >
        <div
          class="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-md border border-slate-200 dark:border-slate-700 overflow-hidden"
          (click)="$event.stopPropagation()"
        >
          <div class="px-6 py-4 border-b border-rose-100 dark:border-rose-900/40 bg-rose-50/70 dark:bg-rose-950/30 flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-900/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                <line x1="12" y1="9" x2="12" y2="13"></line>
                <line x1="12" y1="17" x2="12.01" y2="17"></line>
              </svg>
            </div>
            <div>
              <h3 class="text-base font-bold text-slate-900 dark:text-white">{{ title }}</h3>
              <p class="text-[11px] text-rose-600 dark:text-rose-400 font-medium">{{ subtitle }}</p>
            </div>
          </div>

          <div class="p-6 space-y-4 text-xs">
            @if (itemLabel) {
              <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                <span class="font-semibold text-slate-500 dark:text-slate-400">Selected Record:</span>
                <span class="font-bold ml-1 text-slate-900 dark:text-white">{{ itemLabel }}</span>
              </div>
            }

            @if (description) {
              <p class="text-slate-600 dark:text-slate-300 leading-relaxed">
                {{ description }}
              </p>
            }

            @if (blocked) {
              <div class="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 space-y-1.5">
                <div class="font-bold flex items-center gap-1.5">
                  <span>⛔</span>
                  <span>{{ blockedTitle }}</span>
                </div>
                <p class="leading-relaxed text-[11px]">
                  {{ blockedMessage }}
                </p>
              </div>
            } @else {
              @if (reminders.length > 0) {
                <div class="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 space-y-1.5">
                  <div class="font-bold flex items-center gap-1.5">
                    <span>⚠️</span>
                    <span>Connected Transaction Reminder</span>
                  </div>
                  <ul class="list-disc pl-4 space-y-1 text-[11px] leading-relaxed">
                    @for (r of reminders; track r) {
                      <li>{{ r }}</li>
                    }
                  </ul>
                </div>
              }
              <p class="text-slate-500 dark:text-slate-400 text-[11px]">
                This action is permanent and cannot be undone. Are you sure you want to delete this record?
              </p>
            }
          </div>

          <div class="px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex justify-end gap-2">
            <button
              type="button"
              (click)="cancel.emit()"
              [disabled]="deleting"
              class="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              {{ blocked ? 'Close' : 'Cancel' }}
            </button>
            @if (!blocked) {
              <button
                type="button"
                (click)="confirm.emit()"
                [disabled]="deleting"
                class="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-50 transition"
              >
                {{ deleting ? 'Deleting...' : confirmLabel }}
              </button>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class DeleteConfirmModalComponent {
  @Input() open = false;
  @Input() title = 'Delete Confirmation';
  @Input() subtitle = 'Please review before deleting this record';
  @Input() itemLabel = '';
  @Input() description = '';
  @Input() blocked = false;
  @Input() blockedTitle = 'Cannot Delete Yet';
  @Input() blockedMessage = '';
  @Input() reminders: string[] = [];
  @Input() deleting = false;
  @Input() confirmLabel = 'Yes, Delete Permanently';

  @Output() cancel = new EventEmitter<void>();
  @Output() confirm = new EventEmitter<void>();
}
