import type { ChatEvent } from '@shared/chat';
import type { LiveSnapshot } from '@shared/mobile';

/** Guarda as respostas em andamento, para o celular que se conecta no meio de uma delas ver tudo desde o começo. */
export class LiveTurns {
  private readonly turns = new Map<string, LiveSnapshot>();

  apply(event: ChatEvent): void {
    const id = event.conversationId;
    switch (event.type) {
      case 'turn-start':
      case 'spontaneous-start':
        this.turn(id, event.assistantMessageId);
        return;
      case 'text':
        this.turn(id, event.assistantMessageId).draft += event.text;
        return;
      case 'reset-draft':
        this.turn(id, event.assistantMessageId).draft = '';
        return;
      case 'activity':
        this.turn(id, event.assistantMessageId).activities.push(event.activity);
        return;
      case 'turn-end':
      case 'turn-discard':
        this.turns.delete(id);
        return;
      default:
        return;
    }
  }

  list(): LiveSnapshot[] {
    return [...this.turns.values()];
  }

  private turn(conversationId: string, assistantMessageId: string): LiveSnapshot {
    const current = this.turns.get(conversationId);
    if (current?.assistantMessageId === assistantMessageId) return current;
    const fresh: LiveSnapshot = {
      conversationId,
      assistantMessageId,
      draft: '',
      activities: [],
      startedAt: Date.now(),
    };
    this.turns.set(conversationId, fresh);
    return fresh;
  }
}
