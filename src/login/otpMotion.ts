/**
 * Motion of the e-mail code step ("dots to code"): six dots leave the "send code" button, fly in an arc to the six
 * boxes and trace their borders; a correct code rolls the boxes into one dot that becomes a drawn ✓.
 *
 * Decoration only. Everything runs on a fixed layer, the code field is usable from the first frame, and every end
 * point is a timer (not an animation event), so a skipped or throttled animation can never hold up the sign-in.
 */
const FLIGHT = 480;
const STAGGER = 36;
const SPRING_SOFT = 'cubic-bezier(.22,1,.36,1)';
const DOTS = ['#FFEBA8', '#FFE07A', '#FFD24D', '#F7C531', '#F2B705', '#E0A800'];
const CONFETTI = ['#FFE07A', '#F7C531', '#34d399', '#6ee7b7', '#EDEAE3'];

/** From the server's "yes" until the ✓ is fully drawn: boxes 600, dot 230, tick .48 + .42 s. */
const DRAW_AT = 830;
export const SUCCESS_MS = DRAW_AT + 900;

export interface Point {
  x: number;
  y: number;
}

export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Where box `i` starts, in ms: the wave runs right to left. */
export const flightDelay = (i: number, count: number) => (count - 1 - i) * STAGGER;

function layer(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'otp-layer';
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  return el;
}

/** Fly the dots from `from` into `boxes`; `onFirst` = the first box (last in the wave) is there. Returns "finish now" (safe to call more than once). */
export function flyDots(from: Point, boxes: HTMLElement[], onFirst: () => void): () => void {
  const root = layer();
  const timers: number[] = [];
  const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
  boxes.forEach((box, i) => {
    const r = box.getBoundingClientRect();
    const start = { x: from.x + (i - (boxes.length - 1) / 2) * 17, y: from.y };
    const end = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const arc = Math.max(30, Math.min(76, Math.abs(dx) * 0.16 + 30));
    const delay = flightDelay(i, boxes.length);
    box.style.opacity = '0';

    const frame = document.createElement('div');
    frame.className = 'otp-frame';
    Object.assign(frame.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    frame.innerHTML = `<svg width="${r.width}" height="${r.height}"><rect x="1" y="1" width="${r.width - 2}" height="${r.height - 2}" rx="9" pathLength="100" stroke="${DOTS[i % DOTS.length]}"/></svg>`;
    const dot = document.createElement('div');
    dot.className = 'otp-dot';
    dot.style.background = DOTS[i % DOTS.length];
    root.append(frame, dot);

    const p = (x: number, y: number, sx: number, sy: number) => `translate(${x - 5.5}px,${y - 5.5}px) scale(${sx},${sy})`;
    dot.animate(
      [
        { transform: p(start.x, start.y, 1.2, 1.2), opacity: 1, offset: 0 },
        { transform: p(start.x + dx * 0.5, start.y + dy * 0.5 - arc, 1.34, 0.8), opacity: 1, offset: 0.52 },
        { transform: p(end.x, end.y, 1.06, 1.06), opacity: 1, offset: 0.86 },
        { transform: p(end.x, end.y + 2.5, 1.5, 0.52), opacity: 1, offset: 0.93 },
        { transform: p(end.x, end.y, 0.3, 0.3), opacity: 0, offset: 1 },
      ],
      { duration: FLIGHT, delay, easing: SPRING_SOFT, fill: 'both' },
    );
    at(delay + FLIGHT - 78, () => frame.classList.add('is-tracing'));
    at(delay + FLIGHT + 110, () => (box.style.opacity = ''));
    at(delay + FLIGHT + 300, () => frame.classList.add('is-gone'));
  });
  at(flightDelay(0, boxes.length) + FLIGHT + 110, onFirst);
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    timers.forEach((t) => window.clearTimeout(t));
    boxes.forEach((b) => (b.style.opacity = ''));
    onFirst();
    root.remove();
  };
  at(flightDelay(0, boxes.length) + FLIGHT + 620, finish);
  // The boxes move under the fixed layer when the window does (rotation, on-screen keyboard).
  window.addEventListener('resize', finish, { once: true });
  window.addEventListener('scroll', finish, { once: true, capture: true });
  return () => {
    window.removeEventListener('resize', finish);
    window.removeEventListener('scroll', finish, { capture: true });
    finish();
  };
}

/** Roll the boxes into the middle of the row; `check` (the ✓) gets `is-drawn` when they have merged. */
export function rollIntoCheck(row: HTMLElement, boxes: HTMLElement[], check: HTMLElement): () => void {
  const rr = row.getBoundingClientRect();
  const cx = rr.left + rr.width / 2;
  const mid = (boxes.length - 1) / 2;
  const rolls = boxes.map((box, i) => {
    const r = box.getBoundingClientRect();
    return box.animate(
      [
        { transform: 'none', opacity: 1 },
        { transform: `translateX(${cx - (r.left + r.width / 2)}px) rotate(${(i - mid) * 74}deg) scale(.14)`, opacity: 0 },
      ],
      { duration: 560, delay: (mid - Math.abs(i - mid)) * 56, easing: 'cubic-bezier(.55,-.08,.25,1)', fill: 'forwards' },
    );
  });
  const timers = [
    window.setTimeout(() => check.classList.add('is-merged'), 600),
    window.setTimeout(() => check.classList.add('is-drawn'), DRAW_AT),
  ];
  return () => {
    timers.forEach((t) => window.clearTimeout(t));
    rolls.forEach((a) => a.cancel());
    check.classList.remove('is-merged', 'is-drawn');
  };
}

/** Soft flash + a little confetti. Lives on its own layer, so it plays on while the app page is loading. */
export function burst(at: Point): void {
  const root = layer();
  const add = (cls: string, css: Partial<CSSStyleDeclaration>) => {
    const el = document.createElement('div');
    el.className = cls;
    Object.assign(el.style, { left: `${at.x}px`, top: `${at.y}px` }, css);
    root.append(el);
    return el;
  };
  add('otp-flash', {}).animate(
    [
      { transform: 'translate(-50%,-50%) scale(.35)', opacity: 0.95 },
      { transform: 'translate(-50%,-50%) scale(1.7)', opacity: 0 },
    ],
    { duration: 680, easing: SPRING_SOFT, fill: 'forwards' },
  );
  for (let i = 0; i < 18; i++) {
    const flat = i % 3 === 0;
    const size = 5 + Math.random() * 4;
    const angle = (i / 18) * Math.PI * 2 + Math.random() * 0.5;
    const dist = 64 + Math.random() * 78;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist - 58;
    const rot = Math.random() * 420 - 210;
    const move = (x: number, y: number, turn: number, scale: number) => `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) rotate(${turn}deg) scale(${scale})`;
    add('otp-confetti', {
      width: `${size}px`,
      height: `${flat ? size * 0.55 : size}px`,
      borderRadius: flat ? '2px' : '50%',
      background: CONFETTI[i % CONFETTI.length],
    }).animate(
      [
        { transform: move(0, 0, 0, 1), opacity: 1 },
        { transform: move(dx * 0.72, dy, rot * 0.6, 1), opacity: 1, offset: 0.55 },
        { transform: move(dx, dy + 158, rot, 0.7), opacity: 0 },
      ],
      { duration: 920 + Math.random() * 360, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'forwards' },
    );
  }
  window.setTimeout(() => root.remove(), 1400);
}
