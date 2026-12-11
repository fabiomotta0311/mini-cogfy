// Áudio: transcrição (áudio → texto) e voz (texto → áudio).
// No Cogfy: middleware "Transcribe audio" na ida e "Generate speech"/"Speaker" na volta.
// Sem chave, usamos versões falsas: a transcrição lê o "áudio" como texto
// e a voz gera um bipe WAV de verdade (dá para ouvir na tela).

export interface Transcriber {
  name: string;
  transcribe(audio: Buffer, mimeType: string): Promise<string>;
}

export interface Speaker {
  name: string;
  speak(text: string): Promise<{ audio: Buffer; mimeType: string }>;
}

export class OpenAITranscriber implements Transcriber {
  name = 'openai-whisper';
  constructor(private apiKey: string, private model = 'whisper-1') {}

  async transcribe(audio: Buffer, mimeType: string) {
    const form = new FormData(); // multipart/form-data, igual a um upload de arquivo
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), 'audio.' + (mimeType.split('/')[1] ?? 'ogg'));
    form.append('model', this.model);
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`transcrição ${res.status}: ${await res.text()}`);
    return ((await res.json()) as { text: string }).text;
  }
}

export class OpenAISpeaker implements Speaker {
  name = 'openai-tts';
  constructor(private apiKey: string, private model = 'tts-1', private voice = 'alloy') {}

  async speak(text: string) {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ model: this.model, voice: this.voice, input: text, response_format: 'mp3' }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`voz ${res.status}: ${await res.text()}`);
    return { audio: Buffer.from(await res.arrayBuffer()), mimeType: 'audio/mpeg' };
  }
}

/** "Transcreve" lendo os bytes como texto. A tela manda o texto digitado como se fosse áudio. */
export class FakeTranscriber implements Transcriber {
  name = 'transcricao-simulada';
  async transcribe(audio: Buffer) {
    return audio.toString('utf8');
  }
}

/** Gera um bipe curto em WAV (8 kHz, 8 bits). O tamanho do bipe acompanha o texto. */
export class FakeSpeaker implements Speaker {
  name = 'voz-simulada';
  async speak(text: string) {
    const rate = 8000;
    const samples = Math.min(rate * 2, rate * 0.2 + text.length * 40);
    const data = Buffer.alloc(samples);
    for (let i = 0; i < samples; i++) data[i] = 128 + Math.round(40 * Math.sin((2 * Math.PI * 440 * i) / rate));
    const header = Buffer.alloc(44);
    header.write('RIFF', 0); header.writeUInt32LE(36 + samples, 4); header.write('WAVE', 8);
    header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
    header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate, 28); header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34);
    header.write('data', 36); header.writeUInt32LE(samples, 40);
    return { audio: Buffer.concat([header, data]), mimeType: 'audio/wav' };
  }
}
