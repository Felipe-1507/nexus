import { expect, test } from '@playwright/test';
import { launchApp, removeUserData, tempUserData } from './launch';

test('janela de 5 horas: horário escolhido, salvo e mantido ao reabrir', async () => {
  const userData = tempUserData();
  // Sem Claude Code: nada é enviado de verdade.
  const env = { NEXUS_CLAUDE_CLI: 'C:\\nao-existe\\claude.exe' };
  try {
    const first = await launchApp(userData, { env });
    await first.page.getByRole('button', { name: 'Configurações' }).first().click();
    const section = first.page.getByTestId('usage-window-settings');
    await expect(section.getByTestId('usage-window-enabled')).not.toBeChecked();
    await expect(section.getByLabel('Das')).toHaveValue('07:00');
    await section.getByLabel('Das').fill('07:30');
    await section.getByLabel('Das').blur();
    await section.getByTestId('usage-window-enabled').click();
    await expect(section.getByTestId('usage-window-enabled')).toBeChecked();
    await section.getByTestId('usage-window-start').click();
    await expect(section.getByRole('alert')).toContainText('não está disponível');
    await section.scrollIntoViewIfNeeded();
    await first.page.screenshot({ path: 'test-results/usage-window.png' });
    await first.app.close();

    const second = await launchApp(userData, { env });
    await second.page.getByRole('button', { name: 'Configurações' }).first().click();
    const again = second.page.getByTestId('usage-window-settings');
    await expect(again.getByTestId('usage-window-enabled')).toBeChecked();
    await expect(again.getByLabel('Das')).toHaveValue('07:30');
    await second.app.close();
  } finally {
    removeUserData(userData);
  }
});

test('com o Claude Code real: com a janela em andamento, só informa o reinício', async () => {
  test.skip(process.env.NEXUS_LIVE_TESTS !== '1', 'usa a instalação real; rode com NEXUS_LIVE_TESTS=1');
  const { app, page, userData } = await launchApp(tempUserData(), { claude: 'real' });
  try {
    const r = await page.evaluate(() => window.nexus.invoke('usageWindow:start', undefined));
    console.log(JSON.stringify(r));
    expect(r).toMatchObject({ ok: true, data: { problem: null, resetsAt: expect.any(String) } });
  } finally {
    await app.close();
    removeUserData(userData);
  }
});
