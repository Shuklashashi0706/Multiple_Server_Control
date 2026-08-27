// Masks obvious secrets in log lines before they leave the dashboard host.
// Conservative by design: it keeps the key NAME so you can tell what was there,
// and replaces only the value. Pure, no dependencies; used on every log line.

const MASK = '«redacted»';

const RULES: Array<[RegExp, string]> = [
  // URLs with embedded credentials: scheme://user:pass@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s\/:@]+):([^\s@]+)@/gi, `$1$2:${MASK}@`],
  // Authorization headers / bearer tokens
  [/(\bbearer\s+)[A-Za-z0-9._~+\/=-]{8,}/gi, `$1${MASK}`],
  [/(\bbasic\s+)[A-Za-z0-9+\/=]{8,}/gi, `$1${MASK}`],
  // JWTs
  [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g, MASK],
  // Well-known token shapes
  [/\bAKIA[0-9A-Z]{16}\b/g, MASK], // AWS access key id
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, MASK], // GitHub
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, MASK],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, MASK], // Slack
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, MASK], // OpenAI / Stripe-style secret keys
  [/\bsk_(?:live|test)_[A-Za-z0-9]{10,}\b/g, MASK], // Stripe
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, MASK], // Google API key
  [/\b-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, MASK],
  // KEY=value style: anything whose name says secret/token/password/key, in env dumps, JSON or query
  // strings. Group 2 swallows the key's closing quote, the separator and the value's opening quote.
  // "Bearer"/"Basic" are never treated as the value (the header rules above handle those).
  [/\b((?:[A-Za-z0-9_.-]*?)(?:secret|token|passw(?:or)?d|api[_-]?key|private[_-]?key|access[_-]?key|auth|credential|session[_-]?id|cookie)[A-Za-z0-9_.-]*)(["']?\s*[=:]\s*["']?)(?!(?:bearer|basic)\b)(?!«)([^\s"',;&]{4,})/gi, `$1$2${MASK}`],
];

export interface RedactResult {
  text: string;
  hits: number;
}

export function redactLine(line: string): RedactResult {
  let hits = 0;
  let text = line;
  for (const [re, rep] of RULES) {
    text = text.replace(re, (...m) => {
      hits++;
      // Rebuild the replacement with capture groups.
      return rep.replace(/\$(\d)/g, (_s, i: string) => (m[Number(i)] as string | undefined) ?? '');
    });
  }
  return { text, hits };
}

export function redactLines(lines: string[]): { lines: string[]; hits: number } {
  let hits = 0;
  const out = lines.map((l) => {
    const r = redactLine(l);
    hits += r.hits;
    return r.text;
  });
  return { lines: out, hits };
}
