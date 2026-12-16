import type { NoteTreeNode } from '@shared/knowledge';

/** Mantém notas cujo caminho contém o filtro (e as pastas que levam até elas). */
export function filterTree(nodes: NoteTreeNode[], q: string): NoteTreeNode[] {
  if (!q) return nodes;
  return nodes.flatMap((n) => {
    if (n.type === 'note') return n.path.toLowerCase().includes(q) ? [n] : [];
    const children = filterTree(n.children ?? [], q);
    return children.length ? [{ ...n, children }] : [];
  });
}
