import { Component, ChangeDetectionStrategy, OnInit, OnDestroy } from '@angular/core';
import { RouterOutlet } from '@angular/router';

@Component({
  selector: 'wfm-root',
  standalone: true,
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly handleWheel = (event: WheelEvent) => {
    const target = event.target as HTMLElement | null;
    const active = document.activeElement as HTMLElement | null;
    if (target instanceof HTMLInputElement && target.type === 'number') {
      target.blur();
    } else if (active instanceof HTMLInputElement && active.type === 'number') {
      active.blur();
    }
  };

  private readonly handleKeydown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (
      target instanceof HTMLInputElement &&
      target.type === 'number' &&
      (event.key === 'ArrowUp' || event.key === 'ArrowDown')
    ) {
      event.preventDefault();
    }
  };

  ngOnInit(): void {
    document.addEventListener('wheel', this.handleWheel, { passive: true });
    document.addEventListener('keydown', this.handleKeydown);
  }

  ngOnDestroy(): void {
    document.removeEventListener('wheel', this.handleWheel);
    document.removeEventListener('keydown', this.handleKeydown);
  }
}
