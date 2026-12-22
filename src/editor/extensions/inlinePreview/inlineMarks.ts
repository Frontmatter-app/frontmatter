import { Range } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import { parseMarkdownLinkToken } from './markdown';
import { CheckboxWidget, ImageWidget } from './widgets';
import { BlockedRangeIndex, LineSpan, parseMarkdownImage, spansOverlap } from './markdownAnalysis';
export type { BlockedRangeIndex } from './markdownAnalysis';

export function handleHeading(builder: Range<Decoration>[], atomicBuilder: Range<Decoration>[], node: any, doc: any, isCurrentLineActive: boolean, lp: any) {
  if (!lp.headings) return;
  const level = parseInt(node.name.replace('ATXHeading', ''), 10);
  const fontSize = level === 1 ? '1.4em' : level === 2 ? '1.25em' : level === 3 ? '1.15em' : '1.1em';
  const raw = doc.sliceString(node.from, node.to);
  const marker = raw.match(/^#{1,6}\s+/);

  const markFrom = !isCurrentLineActive && lp.hideSyntax.headings && marker ? node.from + marker[0].length : node.from;
  const markTo = node.to;

  if (!isCurrentLineActive && lp.hideSyntax.headings && marker) {
    const hidden = Decoration.replace({}).range(node.from, markFrom);
    builder.push(hidden);
    atomicBuilder.push(hidden);
  }

  if (markFrom < markTo) {
    builder.push(Decoration.mark({
      attributes: {
        style: isCurrentLineActive
          ? 'font-weight:700;font-family:var(--editor-heading-font-family);color:var(--editor-heading-color)'
          : `font-size:${fontSize};font-weight:700;font-family:var(--editor-heading-font-family);color:var(--editor-heading-color)`,
      },
    }).range(markFrom, markTo));
  }
}

export function handleStrongEmphasis(builder: Range<Decoration>[], atomicBuilder: Range<Decoration>[], node: any, doc: any, isCurrentLineActive: boolean, lp: any) {
  if (!lp.bold) return;
  const raw = doc.sliceString(node.from, node.to);
  const marker = raw.length > 4 && raw.startsWith('**') && raw.endsWith('**')
    ? '**'
    : raw.length > 4 && raw.startsWith('__') && raw.endsWith('__')
      ? '__'
      : null;
  const hideSyntax = !isCurrentLineActive && lp.hideSyntax.bold && marker;
  const markFrom = hideSyntax ? node.from + marker!.length : node.from;
  const markTo = hideSyntax ? node.to - marker!.length : node.to;

  if (hideSyntax) {
    const before = Decoration.replace({}).range(node.from, markFrom);
    const after = Decoration.replace({}).range(markTo, node.to);
    builder.push(before, after);
    atomicBuilder.push(before, after);
  }

  if (markFrom < markTo) {
    builder.push(Decoration.mark({ attributes: { style: 'font-weight:700;color:var(--editor-strong-color)' } }).range(markFrom, markTo));
  }
}

export function handleEmphasis(builder: Range<Decoration>[], atomicBuilder: Range<Decoration>[], node: any, doc: any, isCurrentLineActive: boolean, lp: any) {
  if (!lp.italic) return;
  const raw = doc.sliceString(node.from, node.to);
  const marker = raw.length > 2 && raw.startsWith('*') && raw.endsWith('*')
    ? '*'
    : raw.length > 2 && raw.startsWith('_') && raw.endsWith('_')
      ? '_'
      : null;
  const hideSyntax = !isCurrentLineActive && lp.hideSyntax.italic && marker;
  const markFrom = hideSyntax ? node.from + marker!.length : node.from;
  const markTo = hideSyntax ? node.to - marker!.length : node.to;

  if (hideSyntax) {
    const before = Decoration.replace({}).range(node.from, markFrom);
    const after = Decoration.replace({}).range(markTo, node.to);
    builder.push(before, after);
    atomicBuilder.push(before, after);
  }

  if (markFrom < markTo) {
    builder.push(Decoration.mark({ attributes: { style: 'font-style:italic;color:var(--editor-emphasis-color)' } }).range(markFrom, markTo));
  }
}

export function handleStrikethrough(builder: Range<Decoration>[], atomicBuilder: Range<Decoration>[], node: any, doc: any, isCurrentLineActive: boolean, lp: any) {
  if (!lp.strikethrough) return;
  const raw = doc.sliceString(node.from, node.to);
  const hideSyntax = !isCurrentLineActive && lp.hideSyntax.strikethrough && raw.length > 4 && raw.startsWith('~~') && raw.endsWith('~~');
  const markFrom = hideSyntax ? node.from + 2 : node.from;
  const markTo = hideSyntax ? node.to - 2 : node.to;

  if (hideSyntax) {
    const before = Decoration.replace({}).range(node.from, markFrom);
    const after = Decoration.replace({}).range(markTo, node.to);
    builder.push(before, after);
    atomicBuilder.push(before, after);
  }

  if (markFrom < markTo) {
    builder.push(Decoration.mark({ attributes: { style: 'text-decoration:line-through;color:var(--editor-muted)' } }).range(markFrom, markTo));
  }
}

export function handleInlineCode(builder: Range<Decoration>[], atomicBuilder: Range<Decoration>[], node: any, doc: any, isCurrentLineActive: boolean, lp: any) {
  if (!lp.inlineCode) return;
  const raw = doc.sliceString(node.from, node.to);
  const marker = raw.match(/^(`+)([\s\S]*)\1$/)?.[1] ?? null;
  const hideSyntax = !isCurrentLineActive && lp.hideSyntax.inlineCode && marker && raw.length > marker.length * 2;
  const markFrom = hideSyntax ? node.from + marker!.length : node.from;
  const markTo = hideSyntax ? node.to - marker!.length : node.to;

  if (hideSyntax) {
    const before = Decoration.replace({}).range(node.from, markFrom);
    const after = Decoration.replace({}).range(markTo, node.to);
    builder.push(before, after);
    atomicBuilder.push(before, after);
  }

  if (markFrom < markTo) {
    builder.push(Decoration.mark({
      attributes: { style: 'font-family:monospace;background-color:var(--editor-inline-code-bg);color:var(--editor-inline-code-color);padding:2px 4px;border-radius:4px;font-size:0.9em' },
    }).range(markFrom, markTo));
  }
}

/**
 * Finds the closing `]` of a Markdown link label (`[label](url)` or `[label][ref]`),
 * accounting for nested images (`[![alt](img)](url)`), inline code (`` [`a]b`](url) ``),
 * and backslash escapes (`[a\]b](url)`).
 */
export function findLinkLabelEndOffset(node: any, raw: string): number {
  const syntaxNode = node?.node;
  if (syntaxNode?.firstChild) {
    let seenOpening = false;
    for (let child = syntaxNode.firstChild; child; child = child.nextSibling) {
      if (child.name === 'LinkMark') {
        const mark = raw.slice(child.from - node.from, child.to - node.from);
        if (!seenOpening && mark === '[') {
          seenOpening = true;
        } else if (seenOpening && mark === ']') {
          return child.from - node.from;
        }
      }
    }
  }

  if (!raw.startsWith('[')) return -1;
  let depth = 0;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      let ticks = 1;
      while (raw[i + ticks] === '`') ticks++;
      const fence = '`'.repeat(ticks);
      const close = raw.indexOf(fence, i + ticks);
      i = close !== -1 ? close + ticks : raw.length;
      continue;
    }
    if (ch === '[') {
      depth++;
      i++;
      continue;
    }
    if (ch === ']') {
      depth--;
      if (depth === 0) return i;
      // Skip `(url)` directly attached to a nested `![alt](url)` image inside the label.
      if (raw[i + 1] === '(') {
        let pDepth = 0;
        let p = i + 1;
        while (p < raw.length) {
          if (raw[p] === '\\') { p += 2; continue; }
          if (raw[p] === '(') pDepth++;
          else if (raw[p] === ')') {
            pDepth--;
            if (pDepth === 0) { i = p + 1; break; }
          }
          p++;
        }
        if (pDepth === 0) continue;
      }
    }
    i++;
  }
  return -1;
}

export interface LinkDecorationBounds {
  labelFrom: number;
  labelTo: number;
  /** Destination suffix range (`](url)` or `][ref]`) that must not be re-decorated by child rules or inline math. */
  tailFrom: number;
  tailTo: number;
  url?: string;
  title?: string;
}

export function handleLink(
  builder: Range<Decoration>[],
  atomicBuilder: Range<Decoration>[],
  node: any,
  doc: any,
  isCurrentLineActive: boolean,
  lp: any,
  references: any,
): LinkDecorationBounds | null {
  const raw = doc.sliceString(node.from, node.to);
  const labelEnd = findLinkLabelEndOffset(node, raw);
  const labelFrom = node.from + 1;
  const labelTo = labelEnd >= 1 ? node.from + labelEnd : -1;

  if (isCurrentLineActive || !lp.links) {
    return labelTo !== -1 ? { labelFrom, labelTo, tailFrom: labelTo, tailTo: node.to } : null;
  }

  const link = parseMarkdownLinkToken(raw, references);
  if (labelTo !== -1 && link?.url) {
    if (lp.hideSyntax.links) {
      const before = Decoration.replace({}).range(node.from, node.from + 1);
      builder.push(before);
      atomicBuilder.push(before);
      if (labelFrom < labelTo) {
        builder.push(Decoration.mark({
          tagName: 'a',
          attributes: {
            href: link.url,
            'data-inline-preview-link': link.url,
            title: link.title ? `${link.title} - Cmd/Ctrl-click to open` : 'Cmd/Ctrl-click to open',
            style: 'color:var(--editor-link-color);text-decoration:underline;cursor:pointer',
          },
        }).range(labelFrom, labelTo));
      }
      if (labelTo < node.to) {
        const after = Decoration.replace({}).range(labelTo, node.to);
        builder.push(after);
        atomicBuilder.push(after);
      }
    } else if (node.from < node.to) {
      builder.push(Decoration.mark({
        tagName: 'a',
        attributes: {
          href: link.url,
          'data-inline-preview-link': link.url,
          title: link.title ? `${link.title} - Cmd/Ctrl-click to open` : 'Cmd/Ctrl-click to open',
          style: 'color:var(--editor-link-color);text-decoration:underline;cursor:pointer',
        },
      }).range(node.from, node.to));
    }
    return { labelFrom, labelTo, tailFrom: labelTo, tailTo: node.to, url: link.url, title: link.title };
  }

  return null;
}

export function handleUrl(builder: Range<Decoration>[], node: any, lp: any) {
  if (lp.links && node.from < node.to) {
    builder.push(Decoration.mark({ attributes: { style: 'color:var(--editor-link-color);text-decoration:underline' } }).range(node.from, node.to));
  }
}

export function handleImage(
  builder: Range<Decoration>[],
  atomicBuilder: Range<Decoration>[],
  node: any,
  doc: any,
  isCurrentLineActive: boolean,
  lp: any,
  references: any,
  enclosingLink?: { url: string; title?: string },
) {
  if (isCurrentLineActive || !lp.images) return;

  const raw = doc.sliceString(node.from, node.to);
  const image = parseMarkdownImage(raw, references);
  if (image && doc.lineAt(node.from).text.trim() !== raw.trim()) {
    const widget = new ImageWidget(
      image.url,
      image.alt,
      true,
      node.from,
      node.to,
      enclosingLink?.url,
      enclosingLink?.title,
    );
    const decoration = lp.hideSyntax.images
      ? Decoration.replace({
          widget,
          block: false,
          inclusive: false,
        }).range(node.from, node.to)
      : Decoration.widget({
          widget,
          block: false,
          side: 1,
        }).range(node.to);
    builder.push(decoration);
    if (lp.hideSyntax.images) atomicBuilder.push(decoration);
  }
}

export function handleTaskMarker(builder: Range<Decoration>[], atomicBuilder: Range<Decoration>[], node: any, doc: any, isCurrentLineActive: boolean, lp: any) {
  if (isCurrentLineActive || !lp.checkboxes) return;

  const raw = doc.sliceString(node.from, node.to);
  const checked = raw.includes('x') || raw.includes('X');
  const decoration = lp.hideSyntax.checkboxes
    ? Decoration.replace({
        widget: new CheckboxWidget(checked, node.from),
        inclusive: false,
      }).range(node.from, node.to)
    : Decoration.widget({
        widget: new CheckboxWidget(checked, node.from),
        block: false,
        side: 1,
      }).range(node.to);
  builder.push(decoration);
  if (lp.hideSyntax.checkboxes) atomicBuilder.push(decoration);
}

export function handleFencedCode(builder: Range<Decoration>[], node: any, doc: any, blocked: BlockedRangeIndex, lp: any) {
  if (!lp.fencedCode) return;
  const startLine = doc.lineAt(node.from);
  if (/^(`{3,}|~{3,})\s*(?:sandbox|play)(?:\s|$)/i.test(startLine.text.trim())) return;
  const endLine = doc.lineAt(node.to);
  for (let lineNumber = startLine.number; lineNumber <= endLine.number; lineNumber++) {
    const line = doc.line(lineNumber);
    if (blocked.contains(line.from)) continue;
    const isFence = lineNumber === startLine.number || lineNumber === endLine.number;
    builder.push(Decoration.line({
      attributes: { class: isFence ? 'cm-fenced-code-fence' : 'cm-fenced-code-line' },
    }).range(line.from));
  }
}

export function handleBlockquote(builder: Range<Decoration>[], atomicBuilder: Range<Decoration>[], node: any, doc: any, activeSpans: readonly LineSpan[], blocked: BlockedRangeIndex, lp: any) {
  if (!lp.blockquotes) return;
  const startLine = doc.lineAt(node.from);
  const endLine = doc.lineAt(node.to);
  for (let lineNumber = startLine.number; lineNumber <= endLine.number; lineNumber++) {
    const line = doc.line(lineNumber);
    if (blocked.contains(line.from)) continue;
    const isLineActive = spansOverlap(activeSpans, lineNumber, lineNumber);
    const marker = line.text.match(/^\s{0,3}>\s?/);
    if (!isLineActive && lp.hideSyntax.blockquotes && marker) {
      const hidden = Decoration.replace({}).range(line.from, line.from + marker[0].length);
      builder.push(hidden);
      atomicBuilder.push(hidden);
    }
    builder.push(Decoration.line({ attributes: { class: 'cm-blockquote-line' } }).range(line.from));
  }
}
