/** No iPhone o teclado cobre a página em vez de encolhê-la: a altura útil vem do `visualViewport`. */
export function followKeyboard(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    const root = document.documentElement;
    const covered = window.innerHeight - viewport.height;
    // Sem teclado vale a altura da tela (CSS): no app da Tela de Início o `visualViewport` pode vir menor do que ela.
    if (covered > 1) root.style.setProperty('--app-height', `${viewport.height}px`);
    else root.style.removeProperty('--app-height');
    root.dataset.keyboard = covered > 120 ? 'open' : 'closed';
    // O Safari rola a página para mostrar o campo; com a altura certa isso só deixaria um vão embaixo.
    window.scrollTo(0, 0);
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  update();
}

/** As faixas do relógio e do tracinho ficam fora da página: o iPhone as pinta com esta cor, a mesma do cabeçalho. */
export function colorSystemBars(): void {
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  document.head.append(meta);
  const update = () => {
    meta.content = getComputedStyle(document.documentElement).getPropertyValue('--titlebar').trim();
  };
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', update);
  update();
}
