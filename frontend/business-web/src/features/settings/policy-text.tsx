// The text of a policy as the server sends it (Markdown subset of the legal texts: headings, paragraphs, lists, bold
// and backslash escapes; trimmed from pwa/src/features/legal/markdown.ts). It is always rendered as text, so markup in
// the source can never reach the page.
import { Fragment } from 'react';

export interface Run {
  text: string;
  strong: boolean;
}
export type PolicyBlock =
  { kind: 'heading'; inline: Run[] } | { kind: 'paragraph'; inline: Run[] } | { kind: 'list'; ordered: boolean; items: Run[][] };

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!|>~]/;

function parseRuns(src: string): Run[] {
  const out: Run[] = [];
  const push = (text: string, strong: boolean) => {
    const last = out[out.length - 1];
    if (!text) return;
    if (last && last.strong === strong) last.text += text;
    else out.push({ text, strong });
  };
  let text = '';
  let strong = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === '\\' && ESCAPABLE.test(src[i + 1] ?? '')) text += src[++i];
    else if (c === '*' && src[i + 1] === '*') {
      push(text, strong);
      text = '';
      strong = !strong;
      i++;
    } else text += c;
  }
  // An unclosed ** is literal text.
  if (strong) push(`**${text}`, false);
  else push(text, false);
  return out;
}

const HEADING = /^#{1,6}\s+(.*)$/;
const BULLET = /^\s*[-*]\s+/;
const NUMBER = /^\s*\d+\.\s+/;

export function parsePolicy(src: string): PolicyBlock[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const starts = (l: string) => HEADING.test(l) || BULLET.test(l) || NUMBER.test(l);
  const blocks: PolicyBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    if (!line.trim()) i++;
    else if (heading) {
      blocks.push({ kind: 'heading', inline: parseRuns(heading[1]!.trim()) });
      i++;
    } else if (starts(line)) {
      const marker = NUMBER.test(line) ? NUMBER : BULLET;
      const items: Run[][] = [];
      while (i < lines.length && marker.test(lines[i]!)) items.push(parseRuns(lines[i++]!.replace(marker, '').trim()));
      blocks.push({ kind: 'list', ordered: marker === NUMBER, items });
    } else {
      const text: string[] = [];
      while (i < lines.length && lines[i]!.trim() && !starts(lines[i]!)) text.push(lines[i++]!.trim());
      blocks.push({ kind: 'paragraph', inline: parseRuns(text.join(' ')) });
    }
  }
  return blocks;
}

const Runs = ({ runs }: { runs: readonly Run[] }) =>
  runs.map((r, i) => (r.strong ? <strong key={i}>{r.text}</strong> : <Fragment key={i}>{r.text}</Fragment>));

/** A text in its own language and direction, which may differ from the page's when no translation exists. */
export function PolicyBody({ text, locale }: { text: string; locale: string }) {
  return (
    <div className="cpw-set-policy" lang={locale} dir={locale === 'fa' ? 'rtl' : 'ltr'}>
      {parsePolicy(text).map((b, i) => {
        if (b.kind === 'heading')
          return (
            <h4 key={i} className="cpw-label">
              <Runs runs={b.inline} />
            </h4>
          );
        if (b.kind === 'paragraph')
          return (
            <p key={i} className="cpw-text">
              <Runs runs={b.inline} />
            </p>
          );
        const List = b.ordered ? 'ol' : 'ul';
        return (
          <List key={i} className="cpw-text">
            {b.items.map((item, j) => (
              <li key={j}>
                <Runs runs={item} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
