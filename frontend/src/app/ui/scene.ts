import {
  AfterViewInit,
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  input,
  OnDestroy,
} from '@angular/core';
import { Icon } from '../core/icon';

export type SceneVariant = 'careers' | 'auth' | 'company';

const COPY: Record<SceneVariant, { profile: [string, string]; offer: [string, string] }> = {
  careers: {
    profile: ['VOTRE TALENT', 'Une nouvelle dimension.'],
    offer: ['VOTRE AVENIR', 'La bonne rencontre.'],
  },
  auth: {
    profile: ['VOTRE ESPACE', 'Tout au même endroit.'],
    offer: ['VOS ÉQUIPES', 'Des décisions partagées.'],
  },
  company: {
    profile: ['L’ÉQUIPE', 'Des talents qui comptent.'],
    offer: ['LES OFFRES', 'Votre prochain poste.'],
  },
};

/**
 * TalentFlow's signature scene: native CSS 3D (no WebGL, no library), one light source,
 * one perspective. Paused off-screen or in a hidden tab, simplified on low-power devices.
 */
@Component({
  selector: 'tf-scene',
  imports: [Icon],
  host: {
    'aria-hidden': 'true',
    '[class.compact]': 'compact()',
    '[class]': '"variant-" + variant()',
    '[style.--scene-tint]': 'tint() || null',
  },
  styleUrl: '../../styles/scene.css',
  template: `
    <div class="scene-light"></div>
    <div class="scene-floor"></div>
    <div class="scene-perspective">
      <div class="scene-world">
        <div class="orbit orbit-one"></div>
        <div class="orbit orbit-two"></div>
        <div class="scene-plinth"></div>
        <div class="cube">
          <span class="face front"
            ><b>t<i>.</i></b></span
          >
          <span class="face back"></span>
          <span class="face right"></span>
          <span class="face left"></span>
          <span class="face top"><i class="cube-dot"></i></span>
          <span class="face bottom"></span>
        </div>
        <div class="glass-card profile-card">
          <span class="card-plinth"><tf-icon name="people" /></span>
          <div>
            <small>{{ copy().profile[0] }}</small
            ><strong>{{ copy().profile[1] }}</strong
            ><span class="scene-lines"><i></i><i></i></span>
          </div>
          <span class="scene-check"><tf-icon name="check" /></span>
        </div>
        <div class="glass-card offer-card">
          <span class="card-plinth"><tf-icon name="briefcase" /></span>
          <div>
            <small>{{ copy().offer[0] }}</small
            ><strong>{{ copy().offer[1] }}</strong
            ><span class="scene-tag">Talents & équipes <span>↗</span></span>
          </div>
        </div>
        <div class="token token-calendar"><tf-icon name="calendar" /></div>
        <div class="token token-leaf"><tf-icon name="leaf" /></div>
        <span class="node node-one"></span><span class="node node-two"></span
        ><span class="node node-three"></span>
      </div>
    </div>
    @if (!compact()) {
      <div class="scene-caption"><span></span> LES TALENTS PRENNENT UNE AUTRE DIMENSION</div>
    }
  `,
})
export class Scene implements AfterViewInit, OnDestroy {
  readonly variant = input<SceneVariant>('careers');
  readonly compact = input(false);
  /** Optional brand colour of a company page; falls back to the forest palette. */
  readonly tint = input<string | null>(null);
  readonly copy = computed(() => COPY[this.variant()]);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private frame = 0;
  private visible = true;
  private observer?: IntersectionObserver;
  private readonly onVisibility = () => this.sync();

  ngAfterViewInit() {
    const host = this.element.nativeElement;
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    if ((navigator.hardwareConcurrency ?? 8) <= 4 || nav.connection?.saveData) {
      host.classList.add('lite');
    }
    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver(([entry]) => {
        this.visible = entry.isIntersecting;
        this.sync();
      });
      this.observer.observe(host);
    }
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  private sync() {
    this.element.nativeElement.classList.toggle('scene-paused', !this.visible || document.hidden);
  }

  @HostListener('pointermove', ['$event']) move(event: PointerEvent) {
    if (
      event.pointerType !== 'mouse' ||
      !matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches
    )
      return;
    const rect = this.element.nativeElement.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
    const y = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      const style = this.element.nativeElement.style;
      style.setProperty('--scene-x', `${x * 7}deg`);
      style.setProperty('--scene-y', `${-y * 5}deg`);
      style.setProperty('--parallax-x', `${x * 12}px`);
      style.setProperty('--parallax-y', `${y * 12}px`);
    });
  }

  @HostListener('pointerleave') reset() {
    cancelAnimationFrame(this.frame);
    const style = this.element.nativeElement.style;
    for (const name of ['--scene-x', '--scene-y', '--parallax-x', '--parallax-y'])
      style.removeProperty(name);
  }

  ngOnDestroy() {
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
  }
}
