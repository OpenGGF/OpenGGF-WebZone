import gsap from 'gsap';
import { prefersReducedMotion } from '../lib/motion';

export function initAnimations(): void {
  if (prefersReducedMotion()) return; // static render; hero video stays paused → poster shows
  // Show a title card and run its intro. S2 uses the GSAP timeline below; the others use
  // scoped CSS keyframes, which start (or restart) whenever their variant is displayed.
  // Markup omits `autoplay`, so reduced-motion users never start a video, and only the
  // visible card's plays. S1/CD/S3K reveal it with a CSS cover fade; S2 by its planes.
  // The videos are preload="none", so only a card that is shown ever downloads its reel.
  playCard();
  document.addEventListener('ogf:card', playCard);
  const pause = document.querySelector<HTMLButtonElement>('.rtc-pause');
  if (!pause) return;
  pause.hidden = false;
  const reels = [...document.querySelectorAll<HTMLVideoElement>('.promo-video')];
  // Starting a feature clip also pauses the title reel.
  for (const reel of reels) {
    const sync = () => {
      if (reel.getClientRects().length) pause.textContent = reel.paused ? 'Play' : 'Pause';
    };
    reel.addEventListener('pause', sync);
    reel.addEventListener('play', sync);
  }
  pause.addEventListener('click', () => {
    const v = reels.find((el) => el.getClientRects().length > 0);
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  });
}

let intro: gsap.core.Timeline | undefined;
function playCard(): void {
  document.querySelectorAll<HTMLVideoElement>('.promo-video').forEach((v) => {
    if (v.getClientRects().length > 0) v.play().catch(() => {});
    else v.pause();
  });
  const pause = document.querySelector('.rtc-pause');
  if (pause) pause.textContent = 'Pause';
  intro?.revert();
  intro = undefined;

  const s2 = document.querySelector<HTMLElement>('[data-hero="s2"]');
  if (s2 && s2.getClientRects().length > 0) {
    // Sonic 2 title-card SLIDE-IN, translated from the engine (TitleCardElement /
    // s2.asm Obj34_TitleCardData). As in the S1/S3K cards, what carries over is each
    // element's authored DELAY and ARRIVAL, not its raw velocity — the planes are sized
    // in percentages so they scale with the viewport, and `ease: 'none'` keeps the
    // constant-velocity feel without pinning px/frame to a 320-wide frame.
    //   delays (frames): blue 0 · yellow 8 · red 21 · zone 27 · tagline/version 28
    //   travel (frames): blue 10 · yellow 20 · red 8 · zone 18 · tagline/version 18
    // Last element lands at frame 46. SPF is the single dial, shared with the --s1-spf /
    // --s3k-spf tokens in the two CSS cards — keep the three in step.
    const q = (sel: string) => s2.querySelector(sel);
    const SPF = 0.020;
    const f = (frames: number) => frames * SPF;
    const W = () => window.innerWidth;
    const tl = intro = gsap.timeline({ defaults: { ease: 'none' } });
    tl.from(q('[data-tc="blue"]'),   { yPercent: -100, duration: f(10) }, f(0))
      .from(q('[data-tc="yellow"]'), { xPercent: 130, duration: f(20) }, f(8))
      .from(q('[data-tc="ctas"]'),   { xPercent: 160, opacity: 0, duration: f(20) }, f(12))
      .from(q('[data-tc="red"]'),    { xPercent: -170, duration: f(8) }, f(21))
      .from(q('[data-tc="zone"]'),   { x: () => W(), opacity: 0, duration: f(18) }, f(27))
      .from(q('[data-tc="bar"]'),    { x: () => -W() * 0.5, opacity: 0, duration: f(18) }, f(28))
      // slide-in done: the planes now fully cover the frame, so drop the black pane that
      // was hiding the video during the assembly (invisible — planes are over it).
      .set(q('[data-tc="black"]'),   { autoAlpha: 0 })
      // After a short beat the title card disassembles like the game: the coloured
      // planes slide off (blue up, yellow out right, red out left — retracing how they
      // entered), revealing the full-screen video. Wordmark, version, tagline & CTAs
      // stay. The planes start clearing at ~1.4s, matching the S1/S3K cover fades; the
      // engine's own post-arrival hold covers level loading and has no analogue here.
      .to(q('[data-tc="blue"]'),     { yPercent: -100, duration: .45, ease: 'power2.in' }, '+=.48')
      .to(q('[data-tc="yellow"]'),   { xPercent: 130,  duration: .45, ease: 'power2.in' }, '<')
      .to(q('[data-tc="red"]'),      { xPercent: -130, duration: .45, ease: 'power2.in' }, '<');
    // GSAP has set the start state (immediateRender) — now reveal (it was hidden to
    // avoid a rest-state flash on load).
    s2.style.visibility = 'visible';
  }
}

/** The "See its title card" buttons on the home page. */
export function initCardPicker(): void {
  const root = document.documentElement;
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-show-card]')];
  const mark = () => buttons.forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.showCard === root.dataset.titlecard)));
  buttons.forEach((b) => {
    b.hidden = false;
    b.addEventListener('click', () => {
      const card = b.dataset.showCard!;
      // Go to the hero first, so the arrival plays in view. Hiding every card for one
      // layout pass restarts the CSS intros, also when this card was already showing.
      scrollTo({ top: 0, behavior: 'instant' });
      root.dataset.titlecard = '';
      void root.offsetHeight;
      root.dataset.titlecard = card;
      try {
        sessionStorage.setItem('ogf-card', card);
        sessionStorage.setItem('ogf-card-picked', '1'); // the home page stops redrawing
      } catch { /* storage blocked */ }
      mark();
      document.dispatchEvent(new Event('ogf:card'));
      const hero = document.querySelector<HTMLElement>(`[data-hero="${card}"]`);
      hero?.setAttribute('tabindex', '-1');
      hero?.focus({ preventScroll: true });
    });
  });
  mark();
}
document.addEventListener('DOMContentLoaded', () => { initAnimations(); initCardPicker(); });
