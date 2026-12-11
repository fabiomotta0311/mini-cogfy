// Áudio na pilha, como no vídeo do Cogfy:
// - transcribe (IDA): áudio vira texto. O resto da pilha nem sabe que era áudio.
// - speaker (VOLTA): depois que a resposta existe, gera a voz.
//   mode "merge" = manda só o áudio; "append" = texto + áudio.

import type { Middleware } from '../engine/types';

export function transcribe(): Middleware {
  return {
    name: 'transcribe',
    async run(ctx, next, step) {
      if (ctx.incoming.type !== 'audio' || ctx.state.transcribed) {
        // (transcribed: o Routing Agents roda a pilha de outro assistente; não transcreve 2 vezes)
        step.output = ctx.state.transcribed ? 'já transcrito' : 'mensagem de texto: nada a fazer';
        return next();
      }
      const t0 = performance.now();
      const text = await ctx.services.transcriber.transcribe(ctx.incoming.audio, ctx.incoming.mimeType);
      ctx.input = text;
      ctx.state.transcribed = true;
      // A mensagem do usuário passa a ter o texto transcrito (e a marca de que era áudio).
      ctx.newMessages[0] = { role: 'user', content: text, meta: { audio: true } };
      ctx.services.events.emit(ctx.conversationId, 'messageTranscribed', { messageId: ctx.messageId, text });
      step.input = { mimeType: ctx.incoming.mimeType, bytes: ctx.incoming.audio.length, motor: ctx.services.transcriber.name };
      step.output = { texto: text, ms: Math.round(performance.now() - t0) };
      await next();
    },
  };
}

export function speaker(opts: { mode: 'merge' | 'append'; when: 'always' | 'userSentAudio' }): Middleware {
  return {
    name: `speaker(${opts.mode})`,
    async run(ctx, next, step) {
      await next(); // tudo acontece na volta

      const shouldSpeak = opts.when === 'always' || ctx.incoming.type === 'audio';
      if (!shouldSpeak || !ctx.reply || ctx.outgoing.audio) {
        // (outgoing.audio já existe quando o assistente encaminhado gerou a voz antes)
        step.output = 'sem voz nesta rodada';
        return;
      }
      const { audio, mimeType } = await ctx.services.speaker.speak(ctx.reply);
      ctx.outgoing.audio = { base64: audio.toString('base64'), mimeType };
      ctx.outgoing.audioMode = opts.mode;
      step.output = { motor: ctx.services.speaker.name, mimeType, bytes: audio.length, modo: opts.mode };
    },
  };
}
