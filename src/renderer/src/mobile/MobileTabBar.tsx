import { FileText, House, MessageSquare, Orbit } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import { cn } from '@renderer/lib/cn';

export type Tab = 'home' | 'chats' | 'notes' | 'galaxy';
const TABS = [
  { id: 'home', label: 'Início', Icon: House },
  { id: 'chats', label: 'Conversas', Icon: MessageSquare },
  { id: 'notes', label: 'Notas', Icon: FileText },
  { id: 'galaxy', label: 'Galáxia', Icon: Orbit },
] as const;

/** Até aqui o dedo só tocou; passando disso, está arrastando. */
const DRAG_PX = 8;
/** Margem interna da barra (p-1). */
const PADDING = 4;

/** Barra flutuante: toque numa aba ou arraste a gota de vidro; a aba só troca quando o dedo solta. */
export function MobileTabBar({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const nav = useRef<HTMLElement>(null);
  const start = useRef<{ id: number; x: number } | null>(null);
  const dragged = useRef(false);
  /** Posição da gota em abas (1,5 = entre a segunda e a terceira), só durante o arraste. */
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag === null ? TABS.findIndex((t) => t.id === tab) : Math.round(drag);

  function position(clientX: number): number {
    const box = nav.current!.getBoundingClientRect();
    const width = (box.width - 2 * PADDING) / TABS.length;
    return Math.min(TABS.length - 1, Math.max(0, (clientX - box.left - PADDING) / width - 0.5));
  }

  function move(e: PointerEvent) {
    if (start.current?.id !== e.pointerId) return;
    if (!dragged.current) {
      if (Math.abs(e.clientX - start.current.x) < DRAG_PX) return;
      dragged.current = true;
      nav.current!.setPointerCapture(e.pointerId);
    }
    setDrag(position(e.clientX));
  }

  function end(e: PointerEvent, commit: boolean) {
    if (start.current?.id !== e.pointerId) return;
    start.current = null;
    setDrag(null);
    if (commit && dragged.current) onTab(TABS[Math.round(position(e.clientX))]!.id);
  }

  return (
    <nav
      ref={nav}
      aria-label="Áreas"
      className="tabbar glass absolute inset-x-4 z-5 mx-auto flex max-w-sm touch-none rounded-full p-1 select-none"
      onPointerDown={(e) => {
        if (!e.isPrimary) return;
        start.current = { id: e.pointerId, x: e.clientX };
        dragged.current = false;
      }}
      onPointerMove={move}
      onPointerUp={(e) => end(e, true)}
      onPointerCancel={(e) => end(e, false)}
      // O toque que termina um arraste não conta também como clique na aba em que começou.
      onClickCapture={(e) => {
        if (dragged.current && e.detail > 0) e.stopPropagation();
      }}
    >
      <span
        aria-hidden
        data-dragging={drag !== null}
        className="glass-lens absolute inset-y-1 left-1 rounded-full"
        style={{
          width: `calc((100% - ${2 * PADDING}px) / ${TABS.length})`,
          transform: `translateX(${(drag ?? shown) * 100}%)`,
        }}
      />
      {TABS.map(({ id, label, Icon }, i) => (
        <button
          key={id}
          type="button"
          aria-current={tab === id ? 'page' : undefined}
          onClick={() => onTab(id)}
          className={cn(
            'relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-medium transition-[color,scale] duration-200 active:scale-90',
            shown === i ? 'text-accent' : 'text-text/75',
          )}
        >
          <Icon size={20} />
          {label}
        </button>
      ))}
    </nav>
  );
}
