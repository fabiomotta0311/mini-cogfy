// Eventos em tempo real. O servidor liga isto ao Socket.IO (como o Cogfy faz no chat).
// Nos testes, usamos o RecordingEvents, que só guarda o que foi emitido.

export interface Events {
  /** conversationId = null → evento geral (ex.: painel de atendimento). */
  emit(conversationId: string | null, event: string, payload: unknown): void;
}

export class RecordingEvents implements Events {
  emitted: { conversationId: string | null; event: string; payload: unknown }[] = [];
  emit(conversationId: string | null, event: string, payload: unknown) {
    this.emitted.push({ conversationId, event, payload });
  }
}
