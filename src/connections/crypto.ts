// Criptografia das credenciais das conexões: AES-256-GCM (node:crypto, sem biblioteca).
//
// - A chave mestra vem de CONNECTIONS_SECRET no .env (64 caracteres hex = 32 bytes).
// - Sem ela, geramos uma chave aleatória em .data/connections.key (fora do git),
//   para o projeto funcionar sem configurar nada.
// - GCM também AUTENTICA: se alguém mexer no texto cifrado no banco, decrypt() falha.
//
// Em produção a chave mestra fica num cofre (AWS KMS, Secrets Manager...), nunca no banco.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function loadMasterKey(secretHex = process.env.CONNECTIONS_SECRET, file = '.data/connections.key'): Buffer {
  if (secretHex) {
    const key = Buffer.from(secretHex, 'hex');
    if (key.length !== 32) throw new Error('CONNECTIONS_SECRET precisa ter 64 caracteres hexadecimais (32 bytes)');
    return key;
  }
  if (existsSync(file)) return Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  const key = randomBytes(32);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, key.toString('hex'), { mode: 0o600 });
  return key;
}

/** Devolve "iv.tag.cifrado", tudo em base64. Um IV novo a cada chamada. */
export function encrypt(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export function decrypt(payload: string, key: Buffer): string {
  const [iv, tag, data] = payload.split('.').map((p) => Buffer.from(p, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/** "sk-proj-abc...wxyz" → "••••wxyz": o que pode aparecer na tela. */
export function mask(secret: string) {
  return secret ? `••••${secret.slice(-4)}` : '';
}
