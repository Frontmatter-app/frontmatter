/**
 * Render markdown to a self-contained HTML page for export.
 *
 * The Rust exporter only runs pulldown-cmark, which leaves math and diagrams
 * as source. This uses the same libraries the editor already ships.
 */
import MarkdownIt from 'markdown-it';
import katex from 'katex';
import mermaid from 'mermaid';

const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function renderMermaid(source: string, index: number): Promise<string> {
  try {
    const { svg } = await mermaid.render(`export-diagram-${index}`, source);
    return svg;
  } catch {
    return `<pre><code>${escapeHtml(source)}</code></pre>`;
  }
}

export async function renderExportHtml(markdown: string, title = 'Export'): Promise<string> {
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });

  const fences: Array<{ placeholder: string; html: Promise<string> }> = [];
  let diagramIndex = 0;
  const withPlaceholders = markdown.replace(/```mermaid\n([\s\S]*?)```/g, (_m, source: string) => {
    const placeholder = `@@MERMAID_${diagramIndex}@@`;
    fences.push({ placeholder, html: renderMermaid(source.trim(), diagramIndex) });
    diagramIndex += 1;
    return placeholder;
  });

  let html = md.render(withPlaceholders);

  html = html.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => {
    try {
      return katex.renderToString(tex, { displayMode: true, throwOnError: false });
    } catch {
      return escapeHtml(tex);
    }
  });
  html = html.replace(/\$([^$\n]+?)\$/g, (_m, tex: string) => {
    try {
      return katex.renderToString(tex, { displayMode: false, throwOnError: false });
    } catch {
      return escapeHtml(tex);
    }
  });

  for (const fence of fences) {
    html = html.replace(fence.placeholder, await fence.html);
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
body{max-width:800px;margin:3rem auto;padding:0 2rem;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;line-height:1.7;font-size:16px;color:#1a1a1a}
img,svg{max-width:100%;height:auto}
pre{background:#f6f8fa;padding:1rem;border-radius:6px;overflow-x:auto}
code{font-size:.9em}
blockquote{border-left:4px solid #d0d7de;margin:0;padding:0 1em;color:#656d76}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #d0d7de;padding:.5em;text-align:left}
@media print { body { margin: 0; padding: 1.2cm; max-width: 100%; } }
</style>
</head>
<body>${html}</body>
</html>`;
}
