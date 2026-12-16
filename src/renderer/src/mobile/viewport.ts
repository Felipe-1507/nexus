/** No iPhone o teclado cobre a página em vez de encolhê-la: a altura útil vem do `visualViewport`. */
export function followKeyboard(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    const root = document.documentElement;
    root.style.setProperty('--app-height', `${viewport.height}px`);
    root.dataset.keyboard = window.innerHeight - viewport.height > 120 ? 'open' : 'closed';
    // O Safari rola a página para mostrar o campo; com a altura certa isso só deixaria um vão embaixo.
    window.scrollTo(0, 0);
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  update();
}
