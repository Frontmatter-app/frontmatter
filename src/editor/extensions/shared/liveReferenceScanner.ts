import { Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { ObjectSearchResult } from '../../../types';
import { scanMarkers } from './transclusionUtils';

// Compact synchronous SHA-256 matching `sha2::Sha256` in `src-tauri/src/commands/indexer.rs`
// so live in-memory `content_hash` values match SQLite-persisted hashes bit-for-bit.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export type ReferenceableKind = 'Table' | 'MathBlock' | 'Diagram' | 'Image';

export interface LiveReferenceBlock {
  kind: ReferenceableKind;
  name: string;
  refId: string | null;
  documentPath: string;
  /** 1-indexed start line of the block itself. */
  startLine: number;
  /** 1-indexed end line of the block itself (excluding any standalone trailing `{ref=...}` line). */
  endLine: number;
  /** 1-indexed line carrying a standalone trailing `{ref=...}` attribute, if present. */
  trailingAttrLine: number | null;
  content: string;
  contentHash: string;
}

const CODE_FENCE_RE = /^```(\w+)(.*?)$/;
const CODE_FENCE_END_RE = /^```\s*$/;
const IMAGE_LINE_RE = /^!\[([^\]]*)\]\(([^)]+)\)(.*)$/;
const TABLE_ROW_RE = /^\|?(\s*[^|]+\s*\|)+\s*[^|]*\s*$/;
const TABLE_SEP_RE = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
const INLINE_ATTRS_RE = /\{([^}]*)\}\s*$/;
const STANDALONE_ATTR_LINE_RE = /^\s*\{([^}]*)\}\s*$/;
const META_PAIR_RE = /(\w+)\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|(\S+))/g;

export function parseRefFromMetaPairs(meta: string): string | null {
  META_PAIR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = META_PAIR_RE.exec(meta)) !== null) {
    const key = match[1];
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    if ((key === 'ref' || key === 'rid') && val) return val;
  }
  return null;
}

export function parseRefFromInlineAttrs(line: string): string | null {
  const m = INLINE_ATTRS_RE.exec(line);
  if (!m) return null;
  return parseRefFromMetaPairs(m[1]);
}

function isStandaloneRefAttrLine(line: string): string | null {
  const m = STANDALONE_ATTR_LINE_RE.exec(line);
  if (!m) return null;
  return parseRefFromMetaPairs(m[1]);
}

function lineOffsets(lines: string[]): number[] {
  const offsets: number[] = [];
  let pos = 0;
  for (let i = 0; i < lines.length; i++) {
    offsets.push(pos);
    pos += lines[i].length + 1;
  }
  return offsets;
}

/**
 * Scans a markdown string for referenceable blocks (`Table`, `MathBlock`,
 * `Diagram`, `Image`) outside `<!-- ref: ... -->` transclusion wrappers.
 */
export function scanLiveReferenceBlocks(
  markdown: string,
  documentPath: string,
): LiveReferenceBlock[] {
  const lines = markdown.split(/\r?\n/);
  const offsets = lineOffsets(lines);
  const transclusions = scanMarkers(markdown).ranges;
  const isInsideTransclusion = (lineIdx0: number): boolean => {
    const off = offsets[lineIdx0] ?? 0;
    return transclusions.some((r) => off >= r.startPos && off < r.endPos);
  };

  const blocks: LiveReferenceBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    if (isInsideTransclusion(i)) {
      i++;
      continue;
    }

    const line = lines[i];
    const lineNum = i + 1;

    // 1. Fenced blocks (Mermaid diagrams are referenceable; skip other code fences)
    const fence = CODE_FENCE_RE.exec(line);
    if (fence) {
      const lang = fence[1] ?? '';
      const meta = (fence[2] ?? '').trim();
      let endIdx = i;
      for (let j = i + 1; j < lines.length; j++) {
        if (CODE_FENCE_END_RE.test(lines[j])) {
          endIdx = j;
          break;
        }
      }

      let trailingAttrLine: number | null = null;
      let trailingRef: string | null = null;
      if (endIdx + 1 < lines.length) {
        trailingRef = isStandaloneRefAttrLine(lines[endIdx + 1]);
        if (trailingRef) trailingAttrLine = endIdx + 2;
      }

      if (lang.toLowerCase() === 'mermaid' && endIdx > i) {
        const refId = parseRefFromMetaPairs(meta) ?? trailingRef;
        // Match `indexer.rs`: `code_content = lines[start_line..end_line].join("\n")`
        const hashInput = lines.slice(i + 1, endIdx + 1).join('\n');
        const fullContent = lines.slice(i, endIdx + 1).join('\n');
        blocks.push({
          kind: 'Diagram',
          name: refId || 'mermaid',
          refId,
          documentPath,
          startLine: lineNum,
          endLine: endIdx + 1,
          trailingAttrLine,
          content: fullContent,
          contentHash: sha256Hex(hashInput),
        });
      }

      i = trailingAttrLine ? endIdx + 2 : endIdx + 1;
      continue;
    }

    // 2. Display math blocks (`$$ ... $$`)
    const trimmed = line.trim();
    if (trimmed.startsWith('$$')) {
      let endIdx: number | null = null;
      if (trimmed.slice(2).includes('$$')) {
        endIdx = i;
      } else {
        for (let j = i + 1; j < lines.length; j++) {
          if (/^.*\$\$\s*(?:\{[^}]*\}\s*)?$/.test(lines[j].trim())) {
            endIdx = j;
            break;
          }
        }
      }

      if (endIdx !== null) {
        const raw = lines.slice(i, endIdx + 1).join('\n');
        const startRef = parseRefFromInlineAttrs(lines[i]);
        const endRef = parseRefFromInlineAttrs(lines[endIdx]);
        let trailingRef: string | null = null;
        let trailingAttrLine: number | null = null;
        if (endIdx + 1 < lines.length) {
          trailingRef = isStandaloneRefAttrLine(lines[endIdx + 1]);
          if (trailingRef) trailingAttrLine = endIdx + 2;
        }
        const refId = startRef ?? endRef ?? trailingRef;
        const formulaLine =
          lines
            .slice(i, endIdx + 1)
            .map((l) => l.trim().replace(/^\$\$/, '').replace(/\$\$\s*(?:\{[^}]*\})?$/, '').trim())
            .find((l) => l.length > 0 && !l.startsWith('{')) ?? 'Math';
        blocks.push({
          kind: 'MathBlock',
          name: refId || formulaLine.slice(0, 36) || 'Math',
          refId,
          documentPath,
          startLine: lineNum,
          endLine: endIdx + 1,
          trailingAttrLine,
          content: raw,
          contentHash: sha256Hex(raw),
        });
        i = trailingAttrLine ? endIdx + 2 : endIdx + 1;
        continue;
      }
    }

    // 3. Standalone images
    const imgMatch = IMAGE_LINE_RE.exec(line.trim());
    if (imgMatch) {
      const alt = imgMatch[1] ?? '';
      const url = imgMatch[2] ?? '';
      const afterMd = imgMatch[3] ?? '';
      let refId = parseRefFromInlineAttrs(afterMd);
      let trailingAttrLine: number | null = null;
      if (!refId && i + 1 < lines.length) {
        const tr = isStandaloneRefAttrLine(lines[i + 1]);
        if (tr) {
          refId = tr;
          trailingAttrLine = i + 2;
        }
      }
      const stem = url.split(/[?#]/)[0].split('/').pop()?.replace(/\.[^.]+$/, '') || 'image';
      blocks.push({
        kind: 'Image',
        name: refId || alt || stem,
        refId,
        documentPath,
        startLine: lineNum,
        endLine: lineNum,
        trailingAttrLine,
        content: line,
        contentHash: sha256Hex(url),
      });
      i = trailingAttrLine ? i + 2 : i + 1;
      continue;
    }

    // 4. Tables
    if (
      TABLE_ROW_RE.test(trimmed) &&
      i + 1 < lines.length &&
      lines[i + 1].trim().length > 0 &&
      TABLE_SEP_RE.test(lines[i + 1].trim())
    ) {
      let endIdx = i + 1;
      for (let j = i + 2; j < lines.length; j++) {
        const rowTrimmed = lines[j].trim();
        if (!rowTrimmed || (!TABLE_ROW_RE.test(rowTrimmed) && !TABLE_SEP_RE.test(rowTrimmed))) {
          break;
        }
        endIdx = j;
      }
      const raw = lines.slice(i, endIdx + 1).join('\n');
      const headerRef = parseRefFromInlineAttrs(lines[i]);
      let trailingRef: string | null = null;
      let trailingAttrLine: number | null = null;
      if (endIdx + 1 < lines.length) {
        trailingRef = isStandaloneRefAttrLine(lines[endIdx + 1]);
        if (trailingRef) trailingAttrLine = endIdx + 2;
      }
      const refId = headerRef ?? trailingRef;
      const firstHeaderCell =
        lines[i]
          .split('|')
          .map((s) => s.trim())
          .find((s) => s.length > 0) || 'Table';
      blocks.push({
        kind: 'Table',
        name: refId || firstHeaderCell,
        refId,
        documentPath,
        startLine: lineNum,
        endLine: endIdx + 1,
        trailingAttrLine,
        content: raw,
        contentHash: sha256Hex(raw),
      });
      i = trailingAttrLine ? endIdx + 2 : endIdx + 1;
      continue;
    }

    i++;
  }

  return blocks;
}

export function findLiveReferenceableBlockAtLine(
  markdown: string,
  documentPath: string,
  lineNum1Indexed: number,
): LiveReferenceBlock | null {
  const blocks = scanLiveReferenceBlocks(markdown, documentPath);
  return (
    blocks.find(
      (b) =>
        (lineNum1Indexed >= b.startLine && lineNum1Indexed <= b.endLine) ||
        b.trailingAttrLine === lineNum1Indexed,
    ) ?? null
  );
}

export function toSearchResult(block: LiveReferenceBlock): ObjectSearchResult | null {
  if (!block.refId) return null;
  return {
    uuid: `live:${block.documentPath}:${block.startLine}`,
    name: block.name,
    object_type: block.kind,
    document_path: block.documentPath,
    start_line: block.startLine,
    ref_id: block.refId,
  };
}

export function toWorkspaceObjectPayload(block: LiveReferenceBlock): Record<string, any> {
  return {
    uuid: `live:${block.documentPath}:${block.startLine}`,
    object_type: { type: block.kind, ref_id: block.refId },
    name: block.name,
    document_path: block.documentPath,
    start_line: block.startLine,
    end_line: block.endLine,
    content: block.content,
    content_hash: block.contentHash,
  };
}

export function isValidRefId(candidate: string): boolean {
  return /^[A-Za-z0-9_.-]+$/.test(candidate);
}

/**
 * Inserts or updates `{ref="<newRefId>"}` (or Mermaid fence `ref="<newRefId>"`)
 * on a block in the live editor.
 */
export function assignBlockRefId(
  view: EditorView,
  block: LiveReferenceBlock,
  newRefId: string,
): boolean {
  if (view.state.readOnly || !isValidRefId(newRefId)) return false;
  const doc = view.state.doc;

  if (block.trailingAttrLine !== null && block.trailingAttrLine <= doc.lines) {
    const attrLine = doc.line(block.trailingAttrLine);
    view.dispatch({
      changes: { from: attrLine.from, to: attrLine.to, insert: `{ref="${newRefId}"}` },
      annotations: Transaction.userEvent.of('input'),
    });
    return true;
  }

  if (block.kind === 'Diagram') {
    const startLine = doc.line(block.startLine);
    const stripped = startLine.text.replace(/\s+(?:ref|rid)\s*[:=]\s*(?:"[^"]*"|'[^']*'|\S+)/g, '');
    view.dispatch({
      changes: { from: startLine.from, to: startLine.to, insert: `${stripped} ref="${newRefId}"` },
      annotations: Transaction.userEvent.of('input'),
    });
    return true;
  }

  // Check if the opening or closing line already carries inline `{ref=...}`
  for (const lineNo of [block.startLine, block.endLine]) {
    const line = doc.line(lineNo);
    if (parseRefFromInlineAttrs(line.text)) {
      const updated = line.text.replace(INLINE_ATTRS_RE, `{ref="${newRefId}"}`);
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: updated },
        annotations: Transaction.userEvent.of('input'),
      });
      return true;
    }
  }

  // Default: place a clean `{ref="..."}` line immediately underneath the block
  const endLine = doc.line(block.endLine);
  view.dispatch({
    changes: { from: endLine.to, to: endLine.to, insert: `\n{ref="${newRefId}"}` },
    annotations: Transaction.userEvent.of('input'),
  });
  return true;
}
