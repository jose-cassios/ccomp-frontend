import { Component, computed, effect, inject, signal } from '@angular/core';
import { EventNotificationsService } from '../../features/events-page/services/event-notifications.service';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ADMIN_PANEL_ROLES } from '../../features/auth/config/auth.config';
import { AuthService } from '../../features/auth/services/auth.service';

@Component({
  selector: 'app-header',
  imports: [RouterModule],
  templateUrl: './header.html',
  styleUrl: './header.css',
})
export class Header {
  private readonly authService = inject(AuthService);

  constructor(private router: Router) {
    router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event instanceof NavigationEnd) this.menuOpen.set(false);
    });
  }

  readonly menuOpen = signal(false);
  readonly notices = inject(EventNotificationsService);
  private readonly refreshNotices = effect(onCleanup => {
    const user = this.currentUser();
    this.notices.unread.set(0);
    if (!user || !this.isAuthenticated() || typeof window === 'undefined') return;
    const request = this.notices.count().subscribe({
      next: count => this.notices.unread.set(count), error: () => this.notices.unread.set(0),
    });
    onCleanup(() => request.unsubscribe());
  });

  closeMenu(toggle: HTMLButtonElement): void {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    toggle.focus();
  }

  readonly canAccessAdministration = computed(() =>
    this.authService.hasAnyRole(ADMIN_PANEL_ROLES),
  );
  readonly currentUser = this.authService.currentUserState;
  readonly isAuthenticated = this.authService.isAuthenticatedState;
  readonly isLoggingOut = signal(false);
  readonly userInitials = computed(() => {
    const name = this.currentUser()?.name?.trim();
    return name ? name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() : 'US';
  });


  logout(): void {
    if (this.isLoggingOut()) return;
    this.isLoggingOut.set(true);
    this.authService.logoutRemote().subscribe({
      next: () => this.router.navigate(['/']),
      error: () => {
        this.isLoggingOut.set(false);
        this.router.navigate(['/']);
      },
      complete: () => this.isLoggingOut.set(false),
    });
  }

  onSearch(term: string) {
    const query = term.trim();
    if (!query) return;
    void this.router.navigate(['/busca'], { queryParams: { q: query } });
  }
}
