/** Único sinal visível enquanto o Claude trabalha (modo minimalista). */
export function Thinking() {
  return (
    <p className="flex items-center gap-2 text-sm text-muted" data-testid="thinking">
      <span className="thinking-dot size-1.5 rounded-full bg-accent" />
      <span>
        Pensando
        <span className="thinking-ellipsis" aria-hidden />
      </span>
    </p>
  );
}
