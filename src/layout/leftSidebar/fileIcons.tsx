import type { CSSProperties } from 'react';
import { FileCode, FileImage, FileJson, FileText } from 'lucide-react';

function MarkdownFileIcon({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className={className} style={style}>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M8 13v4M8 13l2 2 2-2v4M14 15l1.5 1.5 1.5-1.5M15.5 13v4" />
    </svg>
  );
}

export function getFileIcon(fileName: string) {
  const ext = fileName.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'md':
    case 'markdown': return <MarkdownFileIcon className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--editor-info)' }} />;
    case 'json':     return <FileJson  className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--editor-warning)' }} />;
    case 'css':
    case 'scss':
    case 'less':     return <FileCode  className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--editor-info)' }} />;
    case 'js':
    case 'jsx':
    case 'ts':
    case 'tsx':      return <FileCode  className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--editor-annotation)' }} />;
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'svg':
    case 'webp':     return <FileImage className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--editor-success)' }} />;
    case 'txt':      return <FileText  className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--editor-muted)' }} />;
    default:         return <FileText  className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--editor-muted)' }} />;
  }
}
