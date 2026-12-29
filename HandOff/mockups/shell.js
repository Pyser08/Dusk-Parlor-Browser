{
  const { to, set } = kit; const $$ = (s) => [...document.querySelectorAll(s)]; const figs = $$('figure'); const keys = figs.map((f) => f.dataset.k); const [r0, k0] = location.hash.slice(1).split('-');
  App.load(); App.now.r = ['ai', 'pocket', 'bard'].includes(r0) ? r0 : 'ai';
  const apps = figs.map((f) => App(f.querySelector('.phone'), f.dataset.k)); let on = keys.includes(k0) ? k0 : keys[0];
  const slide = (box, i, now) => { const b = box.querySelectorAll('button'); const p = box.querySelector('i'); p.style.width = 100 / b.length + '%'; b.forEach((x, k) => x.setAttribute('aria-pressed', k === i)); const x = p.offsetWidth * i; now ? set(p, { x }) : to(p, { x }, { dur: 0.35, bounce: 0.2 }); };
  const [rs, ks] = $$('nav .tabs'); const rk = ['ai', 'pocket', 'bard']; const url = () => history.replaceState(null, '', `#${App.now.r}-${on}`);
  // 글과 메신저를 바꿔도 읽던 자리가 그대로 이어진다
  const go = (k, still) => { const spot = !still && apps[keys.indexOf(on)].spot(); on = k; figs.forEach((f) => f.classList.toggle('on', f.dataset.k === k)); slide(ks, keys.indexOf(k), still); slide(rs, rk.indexOf(App.now.r), still); if (spot) apps[keys.indexOf(k)].spot(spot); };
  ks.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.dataset.k !== on) { go(b.dataset.k); url(); } });
  rs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.dataset.r !== App.now.r) { App.risu(b.dataset.r); slide(rs, rk.indexOf(b.dataset.r)); url(); } });
  addEventListener('hashchange', () => { const [r, k] = location.hash.slice(1).split('-'); if (rk.includes(r) && r !== App.now.r) App.risu(r); if (rk.includes(r) && keys.includes(k)) go(k); });
  new ResizeObserver(() => go(on, true)).observe(document.body); go(on, true); requestAnimationFrame(() => apps.forEach((a) => a.end()));
}
