// Roadmap 113: versioned prompt templates. A template is code with an id and a version; its
// hash covers the exact text, so a silent edit without a version bump is visible.
import { createHash } from 'node:crypto';

export type PromptTemplate = {
  id: string;
  version: string;
  system: string;
  /** User message with `{{name}}` placeholders filled from the input. */
  user: string;
  temperature: number;
  maxOutputTokens: number;
  thinkingBudget: number;
  json: boolean;
};

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Canonical JSON: sorted keys, so equal data always hashes the same. */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + stableJson(v)).join(',') + '}';
}

export function definePrompt(
  template: Omit<PromptTemplate, 'temperature' | 'maxOutputTokens' | 'thinkingBudget' | 'json'> &
    Partial<PromptTemplate>,
): PromptTemplate & { hash: string } {
  if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(template.id)) throw new Error('invalid prompt id');
  if (!/^[0-9]+(\.[0-9]+){0,2}$/.test(template.version)) throw new Error('invalid prompt version');
  const full: PromptTemplate = {
    temperature: 0.4,
    maxOutputTokens: 4096,
    thinkingBudget: 1024,
    json: false,
    ...template,
  };
  return { ...full, hash: sha256(stableJson(full)) };
}

export function renderPrompt(
  prompt: PromptTemplate & { hash: string },
  input: Record<string, unknown>,
): { system: string; user: string; inputHash: string } {
  const missing: string[] = [];
  const user = prompt.user.replace(/\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g, (_, name: string) => {
    if (!(name in input)) {
      missing.push(name);
      return '';
    }
    const v = input[name];
    return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  });
  if (missing.length) throw new Error('missing prompt input: ' + missing.join(', '));
  return { system: prompt.system, user, inputHash: sha256(stableJson(input)) };
}
