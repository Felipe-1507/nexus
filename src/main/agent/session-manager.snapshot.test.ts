import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { SessionManager, type AgentQuery, type CreateQuery, type SessionConfig } from './session-manager';

/**
 * `system-prompt-snapshot: off` (teste separado): o Claude Code não congela o prompt do sistema da sessão. Junto com a
 * chave da sessão, isso garante que instruções e modo de permissão alterados valham no turno seguinte, inclusive em
 * conversas retomadas, e que o índice de notas (fora da chave) não reabra a sessão nem quebre o cache.
 */
const SESSION = '22222222-2222-4222-8222-222222222222';

function fakeClaude() {
  const calls: Options[] = [];
  const createQuery: CreateQuery = ({ prompt, options }) => {
    calls.push(options);
    let closed = false;
    async function* run(): AsyncGenerator<SDKMessage> {
      for await (const msg of prompt) {
        if (closed) return;
        const { uuid } = msg as SDKUserMessage;
        yield { type: 'system', subtype: 'init', session_id: SESSION } as unknown as SDKMessage;
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'ok',
          errors: [],
          usage: { input_tokens: 1, output_tokens: 1 },
          user_message_uuid: uuid,
          user_message_uuids: [uuid],
        } as unknown as SDKMessage;
      }
    }
    const gen = run();
    const query: AgentQuery = {
      [Symbol.asyncIterator]: () => gen,
      interrupt: async () => undefined,
      rewindFiles: async () => ({ canRewind: false }),
      supportedModels: async () => [],
      close: () => {
        closed = true;
        void gen.return(undefined);
      },
    } as unknown as AgentQuery;
    return query;
  };
  return { createQuery, calls };
}

const base: SessionConfig = {
  cliPath: 'C:\\claude.exe',
  cwd: 'C:\\ws',
  resumeSessionId: SESSION,
  systemPromptAppend: 'regras v1\níndice: C:\\ws\\.nexus\\indice-notas.md',
  promptKey: 'regras v1',
  mode: 'ask',
  canUseTool: async () => ({ behavior: 'deny', message: 'x' }),
};

function send(manager: SessionManager, cfg: SessionConfig) {
  return new Promise<void>((resolve) =>
    manager.startTurn(
      'c1',
      cfg,
      { uuid: crypto.randomUUID(), text: 'oi' },
      { onEvent: () => undefined, onSessionId: () => undefined, onDone: () => resolve() },
    ),
  );
}

describe('system-prompt-snapshot desligado', () => {
  it('toda abertura (inclusive retomada) pede o prompt sempre atual', async () => {
    const fake = fakeClaude();
    const manager = new SessionManager({ createQuery: fake.createQuery, env: {} });
    await send(manager, base);
    await send(manager, { ...base, promptKey: 'regras v2', systemPromptAppend: 'regras v2' });
    expect(fake.calls).toHaveLength(2);
    for (const call of fake.calls) expect(call.extraArgs).toEqual({ 'system-prompt-snapshot': 'off' });
    manager.closeAll();
  });

  it('instruções alteradas valem no turno seguinte, continuando a mesma sessão', async () => {
    const fake = fakeClaude();
    const manager = new SessionManager({ createQuery: fake.createQuery, env: {} });
    await send(manager, base);
    await send(manager, { ...base, promptKey: 'regras v2', systemPromptAppend: 'regras v2' });
    expect(fake.calls[1]!.resume).toBe(SESSION);
    expect(fake.calls[1]!.systemPrompt).toMatchObject({ append: 'regras v2' });
    manager.closeAll();
  });

  it('modo de permissão alterado vale no turno seguinte', async () => {
    const fake = fakeClaude();
    const manager = new SessionManager({ createQuery: fake.createQuery, env: {} });
    await send(manager, base);
    await send(manager, { ...base, mode: 'auto' });
    await send(manager, { ...base, mode: 'read_only' });
    expect(fake.calls.map((c) => c.permissionMode)).toEqual(['default', 'auto', 'default']);
    expect(fake.calls[2]!.disallowedTools).toEqual(expect.arrayContaining(['Write', 'Edit', 'Bash']));
    expect(fake.calls.slice(1).every((c) => c.resume === SESSION)).toBe(true);
    manager.closeAll();
  });

  it('mudança só fora da chave (índice de notas) não reabre a sessão: o cache continua valendo', async () => {
    const fake = fakeClaude();
    const manager = new SessionManager({ createQuery: fake.createQuery, env: {} });
    await send(manager, base);
    await send(manager, { ...base, systemPromptAppend: `${base.systemPromptAppend}\n(nota nova)` });
    expect(fake.calls).toHaveLength(1);
    manager.closeAll();
  });
});
