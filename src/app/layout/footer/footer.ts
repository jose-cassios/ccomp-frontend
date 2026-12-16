import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';

@Component({
  selector: 'app-footer',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './footer.html',
  styleUrl: './footer.css',
})
export class Footer {
  readonly currentYear = signal(new Date().getFullYear());

  readonly quickLinks = [
    { label: 'Eventos', path: '/eventos' },
    { label: 'Notícias', path: '/noticias' },
    { label: 'Clubes', path: '/projetos/clubes' },
    { label: 'Sobre o curso', path: '/sobre/apresentacao' },
  ];
}
