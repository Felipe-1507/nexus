import { ChevronLeft, ChevronRight, FileText, Folder, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { NoteTreeNode } from '@shared/knowledge';
import { Markdown } from '@renderer/components/Markdown';
import { filterTree } from '@renderer/features/knowledge/filter-tree';
import { useNote, useNoteLinks, useNoteTree } from '@renderer/features/knowledge/queries';
import { cn } from '@renderer/lib/cn';
import { invoke } from '@renderer/lib/ipc';

/** Notas do Workspace, nas pastas em que estão no computador. Só leitura. */
export function MobileNotes({ workspaceId, onOpen }: { workspaceId: string; onOpen: (path: string) => void }) {
  const tree = useNoteTree(workspaceId);
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const query = filter.trim().toLowerCase();
  const nodes = useMemo(() => filterTree(tree.data?.children ?? [], query), [tree.data, query]);

  function toggle(path: string) {
    const next = new Set(expanded);
    if (!next.delete(path)) next.add(path);
    setExpanded(next);
  }

  return (
    <>
      <header className="shrink-0 border-b border-border bg-titlebar px-3 py-2">
        <label className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 focus-within:border-accent">
          <Search size={16} className="shrink-0 text-muted" />
          <input
            type="search"
            aria-label="Filtrar notas"
            placeholder="Filtrar notas"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="min-w-0 flex-1 bg-transparent py-2 outline-none"
          />
        </label>
      </header>
      <main className="under-tabbar min-h-0 flex-1 overflow-y-auto px-2 pt-2">
        {tree.isError && (
          <p role="alert" className="p-3 text-sm text-danger">
            {tree.error.message}
          </p>
        )}
        {tree.isSuccess && nodes.length === 0 && (
          <p className="p-8 text-center text-sm text-muted">
            {query ? 'Nenhuma nota encontrada.' : 'Nenhuma nota ainda.'}
          </p>
        )}
        <Nodes
          nodes={nodes}
          depth={0}
          isOpen={(p) => query !== '' || expanded.has(p)}
          onToggle={toggle}
          onOpen={onOpen}
        />
      </main>
    </>
  );
}

function Nodes({
  nodes,
  depth,
  isOpen,
  onToggle,
  onOpen,
}: {
  nodes: NoteTreeNode[];
  depth: number;
  isOpen: (path: string) => boolean;
  onToggle: (path: string) => void;
  onOpen: (path: string) => void;
}) {
  return (
    <ul>
      {nodes.map((n) => {
        const folder = n.type === 'folder';
        const open = folder && isOpen(n.path);
        return (
          <li key={n.path}>
            <button
              type="button"
              aria-expanded={folder ? open : undefined}
              onClick={() => (folder ? onToggle(n.path) : onOpen(n.path))}
              className="flex w-full items-center gap-2 rounded-xl py-2.5 pr-2 text-left text-[15px] active:bg-surface-2"
              style={{ paddingLeft: 8 + depth * 18 }}
            >
              {folder ? (
                <>
                  <ChevronRight
                    size={15}
                    className={cn('shrink-0 text-muted transition-transform', open && 'rotate-90')}
                  />
                  <Folder size={17} className={cn('shrink-0', open ? 'text-accent' : 'text-muted')} />
                </>
              ) : (
                <FileText size={16} className="ml-[23px] shrink-0 text-accent" />
              )}
              <span className="truncate">{n.name}</span>
            </button>
            {open && (
              <Nodes nodes={n.children ?? []} depth={depth + 1} isOpen={isOpen} onToggle={onToggle} onOpen={onOpen} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Uma nota aberta. Os `[[links]]` levam a outras notas; o Voltar desfaz o caminho. */
export function MobileNote({
  workspaceId,
  path,
  onOpen,
  onBack,
}: {
  workspaceId: string;
  path: string;
  onOpen: (path: string) => void;
  onBack: () => void;
}) {
  const note = useNote(workspaceId, path);
  const backlinks = useNoteLinks(workspaceId, path).data?.backlinks ?? [];
  const [problem, setProblem] = useState<string | null>(null);
  const slash = path.lastIndexOf('/');

  async function follow(target: string) {
    setProblem(null);
    try {
      const found = await invoke('knowledge:resolve', { workspaceId, target, from: path });
      if (found.path) onOpen(found.path);
      else setProblem(`A nota “${target}” ainda não existe.`);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <header className="flex shrink-0 items-center gap-1 border-b border-border bg-titlebar py-1 pr-4 pl-1">
        <button type="button" aria-label="Voltar" onClick={onBack} className="grid size-11 shrink-0 place-items-center">
          <ChevronLeft size={22} />
        </button>
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold">{path.slice(slash + 1).replace(/\.md$/i, '')}</h1>
          {slash > 0 && <p className="truncate text-xs text-muted">{path.slice(0, slash)}</p>}
        </div>
      </header>
      {problem && (
        <p role="alert" className="shrink-0 px-4 py-2 text-xs text-danger">
          {problem}
        </p>
      )}
      <main className="safe-bottom min-h-0 flex-1 overflow-y-auto px-4 pt-4" data-testid="mobile-note">
        {note.isError && (
          <p role="alert" className="text-sm text-danger">
            {note.error.message}
          </p>
        )}
        {note.data && <Markdown onNoteLink={(target) => void follow(target)}>{note.data.content}</Markdown>}
        {backlinks.length > 0 && (
          <section className="mt-8 border-t border-border py-4">
            <h2 className="text-xs text-muted">Citada por</h2>
            <ul className="mt-1">
              {backlinks.map((b) => (
                <li key={b.path}>
                  <button
                    type="button"
                    onClick={() => onOpen(b.path)}
                    className="flex w-full items-center gap-2 py-2 text-left text-sm text-accent"
                  >
                    <FileText size={14} className="shrink-0" />
                    <span className="truncate">{b.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
