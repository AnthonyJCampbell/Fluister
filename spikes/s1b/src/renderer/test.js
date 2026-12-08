'use strict';
/* global spike */
const lines = document.getElementById('lines');
spike.onLine((line) => {
  lines.textContent = (line + '\n' + lines.textContent).slice(0, 20000);
});
for (const b of document.querySelectorAll('button[data-probe]')) {
  b.addEventListener('click', () => spike.run(b.dataset.probe));
}
const combo = document.getElementById('combo');
combo.addEventListener('change', async () => {
  const ok = await spike.run('setCombo', combo.value);
  document.getElementById('comboState').textContent = ok ? 'registered' : 'NOT registered (in use?)';
});
spike.run('setCombo', combo.value).then((ok) => {
  document.getElementById('comboState').textContent = ok ? 'registered' : 'NOT registered (in use?)';
});
