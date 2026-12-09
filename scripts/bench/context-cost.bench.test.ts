import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, it } from 'vitest';
import { composeSystemPrompt, type ContextInput } from '../../src/main/core/context/context-composer';
import { buildIndex } from '../../src/main/core/knowledge/note-index';
import { Vault } from '../../src/main/core/knowledge/vault';

/**
 * Medição real do custo de entrada (gasta tokens): compara o prompt com o índice embutido ("antes") e com o índice sob
 * demanda ("depois"), com o mesmo modelo, esforço e tarefas. Só roda com NEXUS_BENCH=1.
 *
 *   NEXUS_BENCH=1 NEXUS_BENCH_ROOT=<pasta do Workspace> NEXUS_BENCH_CLI=<claude.exe> npx vitest run scripts/bench
 */
const ROOT = process.env.NEXUS_BENCH_ROOT ?? '';
const CLI = process.env.NEXUS_BENCH_CLI ?? '';
const MODEL = process.env.NEXUS_BENCH_MODEL ?? 'claude-opus-5-5';

const TASKS = {
  simples: 'Responda apenas: ok',
  notas:
    'Pelas notas do segundo cérebro: qual é a URL de saúde (health) que o Watchdog usa para a Central Difal? Responda só a URL.',
};

interface Usage {
  calls: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

async function run(append: string, prompt: string, cwd: string, extraDirs: string[]): Promise<Usage> {
  const perCall = new Map<string, { input: number; cacheRead: number; cacheWrite: number; output: number }>();
  const q = query({
    prompt,
    options: {
      pathToClaudeCodeExecutable: CLI,
      cwd,
      model: MODEL,
      effort: 'low',
      settingSources: ['user', 'project', 'local'],
      additionalDirectories: extraDirs,
      systemPrompt: { type: 'preset', preset: 'claude_code', append },
      persistSession: false,
      extraArgs: { 'system-prompt-snapshot': 'off' },
      // Só leitura: a tarefa não muda nada.
      canUseTool: async (tool, input) =>
        ['Read', 'Grep', 'Glob'].includes(tool)
          ? { behavior: 'allow', updatedInput: input }
          : { behavior: 'deny', message: 'somente leitura no teste' },
    },
  });
  for await (const msg of q as AsyncIterable<SDKMessage>) {
    if (msg.type !== 'assistant') continue;
    const u = msg.message.usage;
    perCall.set(msg.message.id, {
      input: u.input_tokens,
      cacheRead: u.cache_read_input_tokens ?? 0,
      cacheWrite: u.cache_creation_input_tokens ?? 0,
      output: u.output_tokens,
    });
  }
  const sum: Usage = { calls: perCall.size, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  for (const c of perCall.values()) {
    sum.input += c.input;
    sum.cacheRead += c.cacheRead;
    sum.cacheWrite += c.cacheWrite;
    sum.output += c.output;
  }
  return sum;
}

describe.runIf(process.env.NEXUS_BENCH === '1')('custo de entrada (real)', () => {
  it('antes x depois', { timeout: 900_000 }, async () => {
    const dir = path.join(ROOT, 'Conhecimentos');
    const index = await buildIndex(new Vault(dir));
    const indexFile = path.join(ROOT, '.nexus', 'indice-notas.md');
    const all = index.promptLines(Number.MAX_SAFE_INTEGER).lines;
    fs.writeFileSync(indexFile, ['# Índice das notas', '', ...all, ''].join('\n'));
    const base: ContextInput = {
      globalInstructions: '',
      workspaceName: 'Trabalho',
      workspaceInstructions: fs.readFileSync(path.join(ROOT, 'workspace.md'), 'utf8'),
      project: { name: 'nexus', path: 'C:\\dev\\nexus', instructions: '', knowledgeDir: dir },
      capabilities: 'full',
    };
    const before = composeSystemPrompt({ ...base, knowledge: { dir, ...index.promptLines() } });
    const after = composeSystemPrompt({ ...base, knowledge: { dir, file: indexFile } });
    const rows: string[] = [`prompt anexado: antes ${before.length} car., depois ${after.length} car.`];
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-bench-'));
    const dirs = [dir, path.join(ROOT, '.nexus')];
    for (const [task, prompt] of Object.entries(TASKS)) {
      // Alterna a ordem: quem roda depois aproveita o cache do pedaço fixo do Claude Code; a "entrada total" não depende disso.
      for (const [name, append] of task === 'simples'
        ? ([
            ['antes', before],
            ['depois', after],
          ] as const)
        : ([
            ['depois', after],
            ['antes', before],
          ] as const)) {
        const u = await run(append, prompt, cwd, dirs);
        const total = u.input + u.cacheRead + u.cacheWrite;
        rows.push(
          `${task.padEnd(8)} ${name.padEnd(7)} chamadas=${u.calls} entrada_total=${total} sem_cache=${u.input} cache_lido=${u.cacheRead} cache_gravado=${u.cacheWrite} saída=${u.output}`,
        );
      }
    }
    fs.writeFileSync(path.join(os.tmpdir(), 'nexus-bench.txt'), rows.join('\n'));
    console.log(rows.join('\n'));
  });
});
