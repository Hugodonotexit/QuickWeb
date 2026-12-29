// The search, and the buttons. QuickWeb says which of the extensions here it has, and what it is doing, in the
// data-quickweb-store attribute of the page. Other browsers don't set it.
'use strict';
{
  const $ = id => document.getElementById(id);
  const root = document.documentElement;

  const PROBLEMS = {
    offline: "It couldn't be downloaded. Check your connection and try again.",
    missing: "Your QuickWeb can't find it in the store. Update QuickWeb in Settings > About, and try again.",
    failed: "It couldn't be added. Try again later.",
  };

  function showButton(button, state) {
    const id = button.dataset.id, now = state.items?.[id], has = now === 'on' || now === 'off';
    button.hidden = Boolean(state.private);
    button.textContent = now === 'busy' ? 'Adding…' : has ? 'Remove from QuickWeb' : 'Add to QuickWeb';
    button.classList.toggle('btn--main', !has);
    if (now === 'busy') {
      button.removeAttribute('href');
      button.setAttribute('role', 'link');
      button.setAttribute('aria-disabled', 'true');
    } else {
      button.href = `/store/${has ? 'remove' : 'add'}/${id}`;
      button.removeAttribute('role');
      button.removeAttribute('aria-disabled');
    }
    let text = '';
    if (state.private) text = "Extensions can't be added from this window. Open the store in a normal window.";
    else if (now === 'on') text = 'QuickWeb has this extension.';
    else if (now === 'off') text = 'QuickWeb has this extension, but it is turned off. To turn it on, open the menu, then Extensions > Manage extensions.';
    else if (now !== 'busy' && state.problem?.id === id) text = PROBLEMS[state.problem.reason] ?? PROBLEMS.failed;
    if ($('status').textContent !== text) $('status').textContent = text;
    $('status').classList.toggle('status--bad', !now && Boolean(state.problem));
  }

  function show() {
    if (!root.dataset.quickwebStore) return;
    const state = JSON.parse(root.dataset.quickwebStore);
    if ($('button')) showButton($('button'), state);
    for (const card of document.querySelectorAll('[data-item]')) {
      const now = state.items?.[card.dataset.item], mark = card.querySelector('.card__state');
      mark.hidden = !now;
      mark.textContent = {on: 'Added', off: 'Added, turned off', busy: 'Adding…'}[now] ?? '';
    }
  }
  new MutationObserver(show).observe(root, {attributeFilter: ['data-quickweb-store']});
  show();

  const search = $('search');
  if (search) {
    const filter = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      let found = 0;
      for (const card of document.querySelectorAll('.card')) {
        card.hidden = !words.every(word => card.dataset.words.includes(word));
        found += !card.hidden;
      }
      for (const group of document.querySelectorAll('.group')) group.hidden = !group.querySelector('.card:not([hidden])');
      $('chips').hidden = words.length > 0;
      $('empty').textContent = found ? '' : `Nothing here matches "${search.value.trim()}".`;
    };
    search.hidden = false;
    search.addEventListener('input', filter);
    filter();  // the browser may have kept what was typed before
  }
}
