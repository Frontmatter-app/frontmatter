import { describe, expect, it } from 'vitest';
import {
  classifyExplorerFile,
  fileExtension,
  formatMarkdownImageLink,
  isImageFile,
} from './explorerFileKind';

describe('explorerFileKind', () => {
  it('extracts lowercase extensions without leading dot', () => {
    expect(fileExtension('/w/notes/Chapter.MD')).toBe('md');
    expect(fileExtension('/w/.gitignore')).toBe('');
    expect(fileExtension('/w/README')).toBe('');
    expect(fileExtension('/w/diagram.final.png')).toBe('png');
  });

  it('classifies markdown, images, text, and unsupported files', () => {
    expect(classifyExplorerFile('doc.md')).toBe('markdown');
    expect(classifyExplorerFile('doc.markdown')).toBe('markdown');
    expect(classifyExplorerFile('photo.PNG')).toBe('image');
    expect(classifyExplorerFile('vector.svg')).toBe('image');
    expect(classifyExplorerFile('anim.webp')).toBe('image');
    expect(classifyExplorerFile('notes.txt')).toBe('text');
    expect(classifyExplorerFile('notes.text')).toBe('text');
    expect(classifyExplorerFile('script.js')).toBe('unsupported');
    expect(classifyExplorerFile('config.json')).toBe('unsupported');
    expect(classifyExplorerFile('archive.zip')).toBe('unsupported');
    expect(classifyExplorerFile('book.pdf')).toBe('unsupported');
    expect(classifyExplorerFile('clip.mp4')).toBe('unsupported');
  });

  it('detects image files', () => {
    expect(isImageFile('/w/assets/hero.jpg')).toBe(true);
    expect(isImageFile('/w/notes.md')).toBe(false);
  });

  it('formats workspace-relative markdown image links', () => {
    expect(formatMarkdownImageLink('/w/images/hero.png', '/w')).toBe(
      '![hero](./images/hero.png)',
    );
    expect(formatMarkdownImageLink('/other/hero.png', '/w')).toBe(
      '![hero](/other/hero.png)',
    );
    expect(formatMarkdownImageLink('/w/images/hero.png', null)).toBe(
      '![hero](/w/images/hero.png)',
    );
  });
});
