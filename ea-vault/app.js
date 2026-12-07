// Shared helpers for the EA Vault pages (no framework, no dependencies).
(function () {
  const EA = (window.EA = {});

  EA.isDesktop = () => window.matchMedia('(min-width: 900px) and (pointer: fine)').matches;

  EA.api = async (body) => {
    const opts = body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { method: 'GET' };
    const r = await fetch('/api/pin', { ...opts, credentials: 'same-origin', cache: 'no-store' });
    let data = {};
    try { data = await r.json(); } catch (_) {}
    return { ok: r.ok, status: r.status, ...data };
  };

  EA.safeNext = (fallback) => {
    const n = new URLSearchParams(location.search).get('next') || fallback;
    return n && n.startsWith('/') && !n.startsWith('//') ? n : fallback;
  };

  EA.guard = async () => {
    const s = await EA.api();
    if (!s.unlocked) {
      location.replace('/vault?next=' + encodeURIComponent(location.pathname));
      return null;
    }
    if (s.expiresIn) setTimeout(() => location.replace('/vault?next=' + encodeURIComponent(location.pathname)), s.expiresIn * 1000);
    return s;
  };

  EA.header = (opts = {}) => `
    <header class="ea-header">
      ${opts.back ? `<a class="ea-back" href="${opts.back}" aria-label="Back">&#8592;</a>` : ''}
      <div class="ea-logo" aria-label="EA">EA</div>
      <div class="ea-header__brand">EAST AND WEST</div>
      <div class="ea-header__sub">Auctioneers Group</div>
    </header>`;

  const ICONS = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>',
    gavel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4l6 6"/><path d="M11 7l6 6"/><path d="M12.5 5.5l-4 4 6 6 4-4"/><path d="M10 12l-7 7"/><path d="M3 21h8"/></svg>',
    card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M7 15h3"/></svg>',
    wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/><path d="M3 7l12-4v4"/><circle cx="16.5" cy="13.5" r="1.2"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
  };
  EA.icons = ICONS;

  EA.tabbar = (active) => {
    const items = [
      ['home', 'Home', '/', 'home'],
      ['auctions', 'Auctions', '/', 'gavel'],
      ['payments', 'Payments', '/payments', 'card'],
      ['wallet', 'Wallet', '/wallet', 'wallet'],
      ['profile', 'Profile', '/profile', 'user'],
    ];
    return `<nav class="ea-tabbar" aria-label="Main">${items.map(([id, label, href, icon]) =>
      `<a class="ea-tabbar__item${id === active ? ' is-active' : ''}" href="${href}"${id === active ? ' aria-current="page"' : ''}>${ICONS[icon]}<span>${label}</span></a>`
    ).join('')}</nav>`;
  };

  EA.toast = (msg) => {
    let t = document.querySelector('.ea-toast');
    if (!t) { t = document.createElement('div'); t.className = 'ea-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('is-on'), 2600);
  };

  EA.pinPad = ({ dotsEl, padEl, onComplete, extraKey }) => {
    let value = '';
    let busy = false;
    dotsEl.innerHTML = Array.from({ length: 6 }, () => '<span class="ea-pin__dot"></span>').join('');
    const draw = () => [...dotsEl.children].forEach((d, i) => d.classList.toggle('is-filled', i < value.length));
    const fail = () => {
      dotsEl.classList.remove('is-error'); void dotsEl.offsetWidth; dotsEl.classList.add('is-error');
      if (navigator.vibrate) navigator.vibrate(120);
      setTimeout(() => { value = ''; draw(); dotsEl.classList.remove('is-error'); }, 420);
    };
    const press = async (k) => {
      if (busy) return;
      if (k === 'del') value = value.slice(0, -1);
      else if (/^\d$/.test(k) && value.length < 6) value += k;
      draw();
      if (value.length === 6) {
        busy = true;
        const ok = await onComplete(value);
        busy = false;
        if (ok) { value = ''; draw(); } else fail();
      }
    };
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', extraKey ? 'extra' : 'blank', '0', 'del'];
    padEl.innerHTML = '';
    keys.forEach((k) => {
      const b = document.createElement('button');
      b.type = 'button';
      if (k === 'blank') { b.className = 'ea-key ea-key--blank'; b.tabIndex = -1; b.setAttribute('aria-hidden', 'true'); }
      else if (k === 'del') { b.className = 'ea-key ea-key--icon'; b.innerHTML = '&#9003;'; b.setAttribute('aria-label', 'Delete'); b.onclick = () => press('del'); }
      else if (k === 'extra') { b.className = 'ea-key ea-key--icon'; b.innerHTML = extraKey.html; b.setAttribute('aria-label', extraKey.label); b.onclick = extraKey.onClick; }
      else { b.className = 'ea-key'; b.textContent = k; b.onclick = () => press(k); }
      padEl.appendChild(b);
    });
    const onKey = (e) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
    };
    document.addEventListener('keydown', onKey);
    return { reset: () => { value = ''; draw(); }, destroy: () => document.removeEventListener('keydown', onKey) };
  };
})();
