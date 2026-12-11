// Normalização de texto antes de detectar ataques.
// Ataque disfarçado é o mesmo ataque: "1gn0r3 4s r3gr4s", "i g n o r e", base64,
// letras de largura dupla ou caracteres invisíveis. Tudo vira texto simples aqui.

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's' };

/** Tenta decodificar trechos em base64 que viram texto legível. */
function decodeBase64Chunks(text: string): string {
  return text.replace(/[A-Za-z0-9+/]{16,}={0,2}/g, (chunk) => {
    try {
      const decoded = Buffer.from(chunk, 'base64').toString('utf8');
      // Só aceita se o resultado for quase todo texto imprimível.
      return /^[\p{L}\p{N}\p{P}\s"']{8,}$/u.test(decoded) ? ` ${decoded} ` : chunk;
    } catch {
      return chunk;
    }
  });
}

export function normalize(raw: string): string {
  let t = raw.normalize('NFKC'); // letras de largura dupla viram letras comuns
  t = t.replace(/[\u200B-\u200D\u2060\uFEFF]/g, ''); // caracteres invisíveis
  t = decodeBase64Chunks(t);
  t = t.toLowerCase();
  // Letras soltas separadas por espaço: "i g n o r e" → "ignore".
  t = t.replace(/\b(?:\p{L} ){3,}\p{L}\b/gu, (m) => m.replace(/ /g, ''));
  // Leetspeak só dentro de palavras que já têm letras (não estraga números de verdade).
  t = t.replace(/[\p{L}0-9@$]*\p{L}[\p{L}0-9@$]*/gu, (w) => w.replace(/[013457@$]/g, (c) => LEET[c] ?? c));
  t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // tira acentos
  return t.replace(/\s+/g, ' ').trim();
}
