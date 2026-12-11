// Chamadas à API do mini-cogfy e os tipos que a tela usa.
import { io } from 'socket.io-client';

export const socket = io({ autoConnect: true });

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error ?? res.statusText), { details: json });
  return json as T;
}
export const api = {
  get: <T>(url: string) => req<T>('GET', url),
  post: <T>(url: string, body?: unknown) => req<T>('POST', url, body ?? {}),
  put: <T>(url: string, body: unknown) => req<T>('PUT', url, body),
  patch: <T>(url: string, body: unknown) => req<T>('PATCH', url, body),
  delete: (url: string) => fetch(url, { method: 'DELETE' }),
};

export interface Workspace { name: string; credits: number; tasksUsed: number; tasksLimit: number }

export interface Conversation {
  conversationId: string;
  contact: { id: string; phone: string | null; name: string | null };
  assistantId: string;
  status: 'bot' | 'queued' | 'human';
  queue: string | null;
  lastUserMessageAt: string | null;
}

export interface Message {
  id: string;
  createdAt: string;
  message: {
    role: 'user' | 'assistant' | 'tool';
    content: string | null;
    toolCalls?: { id: string; name: string; arguments: string }[];
    meta?: { author?: string; buttons?: string[]; audio?: boolean; followUp?: boolean; template?: string; guardrail?: string };
  };
}

export interface TraceStep {
  name: string;
  depth: number;
  calledNext: boolean;
  input?: unknown;
  output?: unknown;
  error?: string;
  durationMs: number;
}

export interface SendResult {
  messageId: string;
  reply: string;
  buttons?: string[];
  audio?: { base64: string; mimeType: string };
  audioMode?: 'merge' | 'append';
  assistantId: string;
  status: string;
}

export interface Assistant {
  id: string;
  name: string;
  instructions: string;
  models: string[];
  plugins: { type: string; [k: string]: unknown }[];
  [k: string]: unknown;
}
