import './styles/site.css';

// Mark the current section in the top bar.
{
  const path = location.pathname;
  const key = path.startsWith('/projects') || path.startsWith('/gaming')
    ? 'projects'
    : path.startsWith('/background')
      ? 'background'
      : 'home';
  document.querySelector(`[data-nav="${key}"]`)?.setAttribute('aria-current', 'page');
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Portrait: fall back to initials if the image is missing.
document.querySelectorAll<HTMLImageElement>('.avatar img').forEach((img) => {
  const fail = () => img.parentElement?.classList.add('is-missing');
  if (img.complete && img.naturalWidth === 0) fail();
  img.addEventListener('error', fail, { once: true });
});

// Before/after compare slider, with one gentle sweep when first seen.
document.querySelectorAll<HTMLElement>('[data-compare]').forEach((fig) => {
  const range = fig.querySelector<HTMLInputElement>('input[type=range]');
  if (!range) return;
  const set = (v: number) => fig.style.setProperty('--pos', `${v}%`);
  set(Number(range.value));
  range.addEventListener('input', () => set(Number(range.value)));

  if (reduceMotion || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      let touched = false;
      range.addEventListener('pointerdown', () => (touched = true), { once: true });
      const t0 = performance.now();
      const step = (t: number) => {
        if (touched) return;
        const p = Math.min(1, (t - t0) / 2200);
        const v = 50 + 30 * Math.sin(p * Math.PI * 2) * (1 - p);
        range.value = String(v);
        set(v);
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
    { threshold: 0.5 },
  );
  io.observe(fig);
});

// Paginate long lists (e.g. publications). Without JS every item stays visible.
document.querySelectorAll<HTMLOListElement>('ol[data-paginate]').forEach((list) => {
  const size = Number(list.dataset.paginate) || 5;
  const items = Array.from(list.children) as HTMLElement[];
  const pages = Math.ceil(items.length / size);
  if (pages < 2) return;

  const nav = document.createElement('nav');
  nav.className = 'pager';
  nav.setAttribute('aria-label', `${list.getAttribute('aria-label') ?? 'List'} pages`);
  const mk = (label: string, aria: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-label', aria);
    nav.append(b);
    return b;
  };
  const prev = mk('‹ Previous', 'Previous page');
  const nums = Array.from({ length: pages }, (_, i) => mk(String(i + 1), `Page ${i + 1}`));
  const next = mk('Next ›', 'Next page');
  list.closest('.box')?.after(nav);

  let page = 0;
  const show = (p: number, scroll = false) => {
    page = Math.max(0, Math.min(pages - 1, p));
    items.forEach((li, i) => (li.hidden = Math.floor(i / size) !== page));
    nums.forEach((b, i) => (i === page ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    prev.disabled = page === 0;
    next.disabled = page === pages - 1;
    if (scroll) list.closest('section')?.scrollIntoView({ block: 'start' });
  };
  prev.addEventListener('click', () => show(page - 1, true));
  next.addEventListener('click', () => show(page + 1, true));
  nums.forEach((b, i) => b.addEventListener('click', () => show(i, true)));
  show(0);
});

document.querySelectorAll('[data-year]').forEach((el) => (el.textContent = String(new Date().getFullYear())));

// Card images open a larger view with the card's description below.
{
  const triggers = document.querySelectorAll<HTMLElement>('.card__img, .repo__img:not(.repo__img--empty)');
  if (triggers.length) {
    const dlg = document.createElement('dialog');
    dlg.className = 'lightbox';
    dlg.setAttribute('aria-labelledby', 'lightbox-title');
    dlg.innerHTML =
      '<button type="button" class="lightbox__close" aria-label="Close">×</button>' +
      '<div class="lightbox__media"></div>' +
      '<div class="lightbox__body"><h3 id="lightbox-title"></h3><p class="lightbox__text"></p><p class="lightbox__links"></p></div>';
    document.body.append(dlg);
    const media = dlg.querySelector<HTMLElement>('.lightbox__media')!;
    const title = dlg.querySelector<HTMLElement>('#lightbox-title')!;
    const text = dlg.querySelector<HTMLElement>('.lightbox__text')!;
    const links = dlg.querySelector<HTMLElement>('.lightbox__links')!;
    let opener: HTMLElement | null = null;

    const open = (el: HTMLElement) => {
      const card = el.closest<HTMLElement>('.card, .repo');
      if (!card) return;
      const pic = el.querySelector('picture') ?? el.querySelector('img');
      media.replaceChildren();
      if (pic) {
        const c = pic.cloneNode(true) as HTMLElement;
        c.querySelectorAll('img').forEach((i) => i.removeAttribute('loading'));
        media.append(c);
      }
      media.classList.toggle('is-contain', el.classList.contains('repo__img--contain'));
      title.textContent = card.querySelector('.card__head h3, .repo__name')?.textContent?.trim() ?? '';
      const desc = card.querySelector('.card__text') ?? card.querySelector('.repo__head ~ p:not([class])');
      text.innerHTML = desc?.innerHTML ?? '';
      const ln = card.querySelector('.card__link, .repo__links');
      links.innerHTML = ln?.innerHTML ?? '';
      links.hidden = !ln;
      opener = el;
      dlg.showModal();
    };

    triggers.forEach((el) => {
      const label = el.closest('.card, .repo')?.querySelector('.card__head h3, .repo__name')?.textContent?.trim();
      el.removeAttribute('aria-hidden');
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', `Enlarge image${label ? `: ${label}` : ''}`);
      el.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return; // let modified clicks open the link
        e.preventDefault();
        open(el);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open(el);
        }
      });
    });

    dlg.querySelector('.lightbox__close')!.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close(); // backdrop
    });
    dlg.addEventListener('close', () => {
      media.replaceChildren();
      opener?.focus();
    });
  }
}
