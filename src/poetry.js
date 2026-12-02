// Reading controls are isolated from calculator and saved-meal state.
(() => {
  const select = document.querySelector('#poem-select');
  const poems = [...document.querySelectorAll('#poem-reader > article')];
  select.addEventListener('change', () => {
    poems.forEach(poem => { poem.hidden = poem.id !== `poem-${select.value}`; });
    document.querySelector('#poem-status').textContent = `Poem ${select.selectedIndex + 1} of ${poems.length}`;
  });
})();
