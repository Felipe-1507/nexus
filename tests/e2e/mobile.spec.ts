import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, removeUserData, tempUserData } from './launch';

// Página do celular. Usa o Edge do Windows no tamanho do iPhone 16 Pro e o próprio computador no lugar do Tailscale.

const PASSWORD = 'senha-so-do-teste';
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/mobile-${name}.png` });

async function openPhone(): Promise<{ browser: Browser; phone: Page }> {
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({
    viewport: { width: 402, height: 874 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
  });
  return { browser, phone: await context.newPage() };
}

async function createWorkspace(page: Page, name: string): Promise<{ id: string; rootPath: string }> {
  const r = (await page.evaluate(
    (n) => window.nexus.invoke('workspaces:create', { name: n, color: 'violet', icon: 'layers' }),
    name,
  )) as { ok: true; data: { id: string; rootPath: string } };
  await page.reload();
  await page.getByTestId('chat-view').waitFor();
  return r.data;
}

async function turnOn(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Configurações' }).first().click();
  const section = page.getByTestId('mobile-settings');
  await expect(section.getByTestId('mobile-enabled')).toBeDisabled();
  await section.getByTestId('mobile-password').fill(PASSWORD);
  await section.getByRole('button', { name: 'Salvar senha' }).click();
  await section.getByTestId('mobile-enabled').click();
  await expect(section.getByTestId('mobile-enabled')).toBeChecked();
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/mobile-settings.png' });
  return (await section.getByTestId('mobile-url').textContent())!.trim();
}

async function enter(phone: Page, url: string): Promise<void> {
  await phone.goto(url);
  await phone.getByLabel('Senha').fill(PASSWORD);
  await phone.getByRole('button', { name: 'Entrar' }).click();
  await expect(phone.getByTestId('mobile-app')).toHaveAttribute('data-online', 'true');
}

test('liga nas Configurações, entra com a senha no celular e desconecta pelo computador', async () => {
  const { app, page, userData } = await launchApp(tempUserData(), { env: { NEXUS_MOBILE_HOST: '127.0.0.1' } });
  let browser: Browser | undefined;
  try {
    const ws = await createWorkspace(page, 'Pelo celular');
    const folder = path.join(ws.rootPath, 'Conhecimentos', 'Sistemas');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'Servidor.md'), '# Servidor\n\nVeja [[Backup]] e [[Inexistente]].\n');
    fs.writeFileSync(path.join(folder, 'Backup.md'), '# Backup\n\nRoda toda noite.\n');
    const project = await page.evaluate(
      (workspaceId) => window.nexus.invoke('projects:create', { workspaceId, kind: 'managed', name: 'Intranet' }),
      ws.id,
    );
    expect(project).toMatchObject({ ok: true });
    for (const [name, color, icon] of [
      ['Estudos', 'teal', 'book'],
      ['Casa', 'amber', 'home'],
      ['Experimentos', 'blue', 'flask'],
      ['Um nome de Workspace bem comprido', 'rose', 'rocket'],
    ])
      await page.evaluate((input) => window.nexus.invoke('workspaces:create', input as never), { name, color, icon });
    const url = await turnOn(page);
    let phone: Page;
    ({ browser, phone } = await openPhone());
    const problems: string[] = [];
    phone.on('pageerror', (e) => problems.push(e.message));
    phone.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('401') && !m.text().includes('ERR_CONNECTION_RESET'))
        problems.push(m.text());
    });

    await phone.goto(url);
    await phone.getByLabel('Senha').fill('errada-errada');
    await phone.getByRole('button', { name: 'Entrar' }).click();
    await expect(phone.getByRole('alert')).toHaveText('Senha incorreta.');
    await shot(phone, 'login');
    await enter(phone, url);

    // Início: saudação, planetas e cartões; tocar num Workspace entra nele.
    const home = phone.getByTestId('mobile-home');
    await expect(home.getByRole('heading', { level: 1 })).toHaveText(/^(Bom dia|Boa tarde|Boa noite)/);
    await expect(home.getByTestId('mobile-workspace')).toHaveCount(5);
    await phone.waitForTimeout(800);
    await shot(phone, 'start');
    // Rolando até o fim, o último cartão fica acima da barra flutuante.
    const bar = (await phone.getByRole('navigation', { name: 'Áreas' }).boundingBox())!;
    expect(874 - (bar.y + bar.height)).toBe(18);
    await home.evaluate((el) => el.scrollTo(0, el.scrollHeight / 4));
    await shot(phone, 'glass');
    await home.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const lastCard = (await home.getByTestId('mobile-workspace').last().boundingBox())!;
    expect(lastCard.y + lastCard.height).toBeLessThanOrEqual(bar.y);
    await home.evaluate((el) => el.scrollTo(0, 0));
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
    // O planeta está sempre em movimento: toca onde ele está agora, como um dedo.
    const planet = (await home.getByRole('button', { name: 'Ir para Estudos' }).boundingBox())!;
    await phone.touchscreen.tap(planet.x + planet.width / 2, planet.y + 22);
    await expect(phone.getByRole('button', { name: 'Estudos' })).toHaveAttribute('aria-current', 'true');
    await phone.getByRole('navigation', { name: 'Áreas' }).getByRole('button', { name: 'Início' }).click();
    await home.getByTestId('mobile-workspace').filter({ hasText: 'Pelo celular' }).click();

    await expect(phone.getByRole('list', { name: 'Workspaces' })).toContainText('Pelo celular');
    await expect(phone.getByTestId('mobile-folder')).toHaveCount(2);
    await phone.getByRole('button', { name: /^Intranet/ }).click();
    await shot(phone, 'home');
    await expect(phone.locator('meta[name="theme-color"]')).toHaveAttribute('content', /^#[0-9a-f]{6}$/i);
    const icon = await phone.request.get(`${url}/touch-icon.png`);
    expect(icon.ok()).toBe(true);
    fs.writeFileSync('test-results/mobile-touch-icon.png', await icon.body());
    await phone.getByRole('button', { name: 'Nova conversa em Intranet' }).click();
    await expect(phone.getByRole('textbox', { name: 'Mensagem' })).toBeVisible();
    await shot(phone, 'new');
    // Anexo grande com a conexão caindo no meio: continua de onde parou e chega inteiro.
    const big = Buffer.alloc(5 * 1024 * 1024 + 123, 'nexus');
    let requests = 0;
    await phone.route('**/api/upload/**', async (route) => {
      requests++;
      if (requests === 3) return route.abort('connectionreset');
      // Chegou ao computador, mas a resposta se perdeu.
      if (requests === 5) {
        await route.fetch();
        return route.abort('connectionreset');
      }
      // Chegou, foi respondido e a página nunca recebeu a resposta (o que o iPhone fazia).
      if (requests === 7) {
        await route.fetch();
        return;
      }
      return route.continue();
    });
    await phone
      .getByLabel('Escolher arquivos para anexar')
      .setInputFiles({ name: 'grande.txt', mimeType: 'text/plain', buffer: big });
    await expect(phone.getByRole('button', { name: 'Cancelar envio' })).toBeVisible();
    await shot(phone, 'uploading');
    await expect(phone.getByTestId('attachment')).toContainText('grande.txt', { timeout: 20_000 });
    await phone.unroute('**/api/upload/**');
    const stored = fs.readdirSync(path.join(ws.rootPath, '.nexus', 'anexos'));
    expect(stored).toHaveLength(1);
    expect(fs.readFileSync(path.join(ws.rootPath, '.nexus', 'anexos', stored[0]!)).equals(big)).toBe(true);
    await phone.getByRole('button', { name: 'Remover anexo grande.txt' }).click();
    await phone.getByRole('button', { name: 'Voltar' }).click();

    const areas = phone.getByRole('navigation', { name: 'Áreas' });
    // Arrastar a gota com o dedo: a aba só troca ao soltar.
    const tabs = (await areas.boundingBox())!;
    const y = tabs.y + tabs.height / 2;
    const at = (tab: number) => tabs.x + (tabs.width * (tab + 0.5)) / 4;
    const touch = await phone.context().newCDPSession(phone);
    const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
    await finger('touchStart', at(1));
    for (const step of [1.2, 1.5, 1.8, 2.1]) await finger('touchMove', at(step));
    await expect(areas.locator('[data-dragging="true"]')).toBeVisible();
    await expect(areas.getByRole('button', { name: 'Conversas' })).toHaveAttribute('aria-current', 'page');
    await shot(phone, 'drag');
    await finger('touchEnd');
    await expect(areas.getByRole('button', { name: 'Notas' })).toHaveAttribute('aria-current', 'page');
    // Depois de um arraste, o toque simples continua valendo.
    await areas.getByRole('button', { name: 'Conversas' }).tap();
    await expect(areas.getByRole('button', { name: 'Conversas' })).toHaveAttribute('aria-current', 'page');
    await areas.getByRole('button', { name: 'Notas' }).tap();
    await phone.getByRole('button', { name: 'Sistemas' }).click();
    await shot(phone, 'notes');
    await phone.getByRole('button', { name: 'Servidor' }).click();
    await phone.getByRole('link', { name: 'Inexistente' }).click();
    await expect(phone.getByRole('alert')).toContainText('ainda não existe');
    await phone.getByRole('link', { name: 'Backup' }).click();
    await expect(phone.getByTestId('mobile-note')).toContainText('Roda toda noite.');
    await shot(phone, 'note');
    // A nota muda no computador e o celular mostra sozinho.
    fs.writeFileSync(path.join(folder, 'Backup.md'), '# Backup\n\nRoda duas vezes por dia.\n');
    await expect(phone.getByTestId('mobile-note')).toContainText('Roda duas vezes por dia.', { timeout: 10_000 });
    await phone.getByRole('button', { name: 'Voltar' }).click();
    await phone.getByRole('button', { name: 'Voltar' }).click();

    await areas.getByRole('button', { name: 'Galáxia' }).click();
    await expect(phone.getByTestId('galaxy-canvas')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    await phone.getByLabel('Buscar nota na galáxia').fill('Servidor');
    await phone.getByTestId('search-note').first().tap();
    await expect(phone.getByRole('region', { name: 'Planeta selecionado' })).toContainText('Servidor');
    await expect(phone.getByRole('button', { name: 'Editar planeta' })).toHaveCount(0);
    await phone.waitForTimeout(2_000);
    await shot(phone, 'galaxy');
    await phone.getByRole('button', { name: 'Abrir nota' }).click();
    await expect(phone.getByTestId('mobile-note')).toBeVisible();
    await phone.getByRole('button', { name: 'Voltar' }).click();
    await areas.getByRole('button', { name: 'Conversas' }).click();
    // Nada passa da largura da tela.
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
    expect(problems).toEqual([]);

    await page.getByTestId('mobile-settings').getByRole('button', { name: 'Desconectar todos' }).click();
    await expect(phone.getByLabel('Senha')).toBeVisible({ timeout: 10_000 });
  } finally {
    await browser?.close();
    await app.close();
    removeUserData(userData);
  }
});

test.describe('com o Claude Code real', () => {
  test.skip(process.env.NEXUS_LIVE_TESTS !== '1', 'gasta cota do plano; rode com NEXUS_LIVE_TESTS=1');
  test.setTimeout(240_000);

  test('envia pelo celular, aprova a permissão e o computador mostra a mesma conversa', async () => {
    const userData = tempUserData();
    const { app, page } = await launchApp(userData, {
      claude: 'real',
      env: { NEXUS_CLAUDE_MODEL: 'haiku', NEXUS_MOBILE_HOST: '127.0.0.1' },
    });
    let browser: Browser | undefined;
    try {
      const ws = await createWorkspace(page, 'Pelo celular');
      await page.evaluate((id) => window.nexus.invoke('workspaces:setPermissionMode', { id, mode: 'ask' }), ws.id);
      const url = await turnOn(page);
      let phone: Page;
      ({ browser, phone } = await openPhone());
      await enter(phone, url);
      await phone.getByTestId('mobile-workspace').click();
      await phone.getByRole('button', { name: /Nova conversa/ }).click();
      await phone
        .getByRole('textbox', { name: 'Mensagem' })
        .fill('Crie o arquivo celular.txt com o texto "oi" usando a ferramenta Write. Depois responda só: PRONTO.');
      await phone.getByRole('button', { name: 'Enviar mensagem' }).click();
      await expect(phone.getByTestId('message-user')).toContainText('celular.txt');
      const allow = phone.getByRole('button', { name: /^Permitir/ }).first();
      await expect(allow).toBeVisible({ timeout: 120_000 });
      await expect(phone.getByRole('button', { name: /Sempre/ })).toHaveCount(0);
      await shot(phone, 'permission');

      // O iPhone derruba a conexão ao apagar a tela: ao reabrir, o pedido continua lá.
      await phone.reload();
      await expect(phone.getByText('Esperando você')).toBeVisible();
      await expect(phone.getByTestId('mobile-usage')).toBeVisible({ timeout: 30_000 });
      await shot(phone, 'start-live');
      await phone.getByTestId('mobile-conversation').first().click();
      await allow.click();
      await expect(phone.getByTestId('message-assistant').last()).toContainText('PRONTO', { timeout: 120_000 });
      await expect(phone.getByTestId('message-live')).toHaveCount(0);
      await shot(phone, 'answer');
      expect(fs.existsSync(path.join(ws.rootPath, 'celular.txt'))).toBe(true);
      await expect(page.getByRole('list', { name: 'Lista de conversas' }).getByRole('listitem')).toHaveCount(1);
    } finally {
      await browser?.close();
      await app.close();
      removeUserData(userData);
    }
  });
});
