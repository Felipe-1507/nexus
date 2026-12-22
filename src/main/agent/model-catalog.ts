import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk';
import { effortSchema, type ModelCatalog, type ModelOption } from '@shared/models';
import { AsyncQueue } from './async-queue';
import { childEnv } from './child-env';
import type { CreateQuery } from './session-manager';

/** Descrições em pt-BR para os atalhos; versões fixas mostram só o nome. */
const ALIAS_DESCRIPTIONS: Record<string, string> = {
  opus: 'Para trabalho complexo e o dia a dia',
  sonnet: 'Mais eficiente para tarefas simples',
  fable: 'Para os desafios mais difíceis e longos',
  haiku: 'O mais rápido, para respostas rápidas',
};

const TIMEOUT_MS = 30_000;

/**
 * Algumas versões do Claude Code mandam só "Opus"/"Sonnet" no nome do atalho. Nesse caso a versão vem do modelo
 * resolvido (claude-opus-5-5 → "Opus 5.5"); nomes que já têm número ficam como estão.
 */
export function withVersion(displayName: string, resolvedModel: string | undefined | null): string {
  if (/\d/.test(displayName) || !resolvedModel) return displayName;
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(resolvedModel);
  if (!match || match[1]!.toLowerCase() !== displayName.trim().toLowerCase()) return displayName;
  return `${displayName.trim()} ${match[2]}${match[3] ? `.${match[3]}` : ''}`;
}

/** Converte a lista do Claude Code no catálogo do Nexus (atalhos primeiro, "default" à parte). */
export function toCatalog(models: ModelInfo[]): ModelCatalog {
  const toOption = (m: ModelInfo): ModelOption => {
    const alias = !m.value.startsWith('claude-');
    return {
      value: m.value,
      displayName: withVersion(m.displayName, m.resolvedModel),
      description: alias ? (ALIAS_DESCRIPTIONS[m.value] ?? m.description) : '',
      resolvedModel: m.resolvedModel ?? null,
      efforts: (m.supportedEffortLevels ?? []).filter((e) => effortSchema.safeParse(e).success),
      kind: alias ? 'alias' : 'version',
    };
  };
  const def = models.find((m) => m.value === 'default');
  const rest = models.filter((m) => m.value !== 'default').map(toOption);
  const defaultTarget = def && rest.find((m) => m.resolvedModel === def.resolvedModel && m.kind === 'alias');
  return {
    defaultModel: def
      ? {
          ...toOption(def),
          displayName: defaultTarget?.displayName ?? def.displayName,
          description: 'Padrão do Claude Code',
        }
      : null,
    models: [...rest.filter((m) => m.kind === 'alias'), ...rest.filter((m) => m.kind === 'version')],
  };
}

/**
 * Modelos disponíveis para a conta conectada. Abre um processo do Claude Code sem mandar mensagem (não consome
 * tokens), pergunta a lista e fecha. O resultado fica em cache até o usuário pedir para atualizar.
 */
export class ModelCatalogService {
  private cache: { cliPath: string; catalog: Promise<ModelCatalog> } | null = null;

  constructor(private readonly deps: { createQuery: CreateQuery; env: NodeJS.ProcessEnv; cwd: string }) {}

  get(cliPath: string, refresh = false): Promise<ModelCatalog> {
    if (!refresh && this.cache?.cliPath === cliPath) return this.cache.catalog;
    const catalog = this.fetch(cliPath);
    this.cache = { cliPath, catalog };
    catalog.catch(() => {
      if (this.cache?.catalog === catalog) this.cache = null;
    });
    return catalog;
  }

  private async fetch(cliPath: string): Promise<ModelCatalog> {
    const input = new AsyncQueue<never>();
    const query = this.deps.createQuery({
      prompt: input,
      options: {
        pathToClaudeCodeExecutable: cliPath,
        env: childEnv(this.deps.env),
        cwd: this.deps.cwd,
        persistSession: false,
      },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const models = await Promise.race([
        query.supportedModels(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('O Claude Code não informou os modelos a tempo.')), TIMEOUT_MS);
        }),
      ]);
      return toCatalog(models);
    } finally {
      clearTimeout(timer);
      input.close();
      query.close();
    }
  }
}

/** Família e versão de um modelo concreto (claude-opus-5-6 → opus, 5.6). */
function parseModel(id: string | null): { family: string; version: number } | null {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:[-[]|$)/.exec(id ?? '');
  return match && { family: match[1]!, version: Number(match[2]) * 100 + Number(match[3] ?? 0) };
}

/** Como um atalho fica gravado em "já visto": com o modelo para onde ele aponta, que muda a cada lançamento. */
const aliasKey = (m: ModelOption) => `${m.value}=${(m.resolvedModel ?? '').replace(/\[.*$/, '')}`;

/**
 * Modelos que o usuário ainda não viu. Sem lista anterior (primeiro uso), nada é novidade.
 *
 * Quando sai o Opus 5.6, o atalho `opus` passa a apontar para ele e o 5.5 entra na lista como versão fixa: a novidade
 * é o atalho, não a versão antiga que acabou de aparecer.
 */
export function newModels(catalog: ModelCatalog, seen: string[] | null): ModelOption[] {
  if (seen === null) return [];
  const known = new Set(seen);
  const aliases = catalog.models.filter((m) => m.kind === 'alias');
  /** Atalho da mesma família que já aponta para uma versão igual ou mais nova. */
  const supersededBy = (m: ModelOption) => {
    const model = parseModel(m.value);
    return aliases.find((a) => {
      const target = parseModel(a.resolvedModel);
      return model && target && target.family === model.family && target.version >= model.version;
    });
  };
  const unseenVersions = catalog.models.filter((m) => m.kind === 'version' && !known.has(m.value));
  return catalog.models.filter((m) => {
    if (m.kind === 'version') return !known.has(m.value) && !supersededBy(m);
    if (!known.has(m.value)) return true;
    if (!m.resolvedModel) return false;
    if (seen.some((v) => v.startsWith(`${m.value}=`))) return !known.has(aliasKey(m));
    // Lista gravada antes da 0.20.2, sem o destino do atalho: a versão antiga que surgiu mostra que ele mudou.
    return unseenVersions.some((v) => supersededBy(v) === m);
  });
}

/** O que fica gravado como "já visto": todos os modelos e, nos atalhos, também para onde apontam. */
export function modelValues(catalog: ModelCatalog): string[] {
  return catalog.models.flatMap((m) => (m.kind === 'alias' && m.resolvedModel ? [m.value, aliasKey(m)] : [m.value]));
}
