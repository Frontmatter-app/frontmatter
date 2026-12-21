import React, { useRef, useEffect, useLayoutEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { EditorView } from '@codemirror/view';
import { formatCommands, applyImage } from '../editor/formatting/commands';
import { showNativePrompt } from './PromptDialog';
import { useDrawingStore } from '../drawing/drawingStore';
import { uploadImage, importToAssets } from '../images/imageService';
import type { ImageContext } from '../images/imageTypes';
import type { FormatCommand } from '../editor/formatting/types';

interface SelectionToolbarProps {
  view: EditorView | null;
  from: number;
  to: number;
  onClose: () => void;
  documentId?: string;
  imageContext?: ImageContext | null;
}

const VIEWPORT_MARGIN = 8;

function computeToolbarPosition(
  view: EditorView,
  from: number,
  to: number,
  width: number,
  height: number,
): { x: number; y: number } | null {
  if (!view.dom.isConnected) return null;
  const maxPos = view.state.doc.length;
  const coordsFrom = view.coordsAtPos(Math.min(from, maxPos));
  const coordsTo = view.coordsAtPos(Math.min(to, maxPos));
  if (!coordsFrom) return null;

  const anchorX = coordsTo ? (coordsFrom.left + coordsTo.right) / 2 : coordsFrom.left;
  const anchorY = coordsFrom.top - 8;

  let x = anchorX - width / 2;
  let y = anchorY - height - 4;
  if (x < VIEWPORT_MARGIN) x = VIEWPORT_MARGIN;
  if (x + width > window.innerWidth - VIEWPORT_MARGIN) x = window.innerWidth - width - VIEWPORT_MARGIN;
  if (y < VIEWPORT_MARGIN) y = coordsFrom.bottom + 8;
  if (y + height > window.innerHeight - VIEWPORT_MARGIN) y = window.innerHeight - height - VIEWPORT_MARGIN;

  return { x, y };
}

export function SelectionToolbar({ view, from, to, onClose, documentId, imageContext }: SelectionToolbarProps) {
  const isDrawingOpen = useDrawingStore((s) => s.isOpen);
  const ref = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [coords, setCoords] = useState<{ x: number; y: number } | null>(null);
  const [imageMenuOpen, setImageMenuOpen] = useState(false);
  const [submenuCoords, setSubmenuCoords] = useState<{ x: number; y: number } | null>(null);

  const reposition = useCallback(() => {
    if (!view || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const next = computeToolbarPosition(view, from, to, rect.width || 280, rect.height || 40);
    setCoords(next);
  }, [view, from, to]);

  useLayoutEffect(() => {
    reposition();
  }, [reposition]);

  useEffect(() => {
    if (!view) return;
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [view, reposition]);

  useLayoutEffect(() => {
    if (!imageMenuOpen || !ref.current || !submenuRef.current) {
      setSubmenuCoords(null);
      return;
    }
    const parentRect = ref.current.getBoundingClientRect();
    const subRect = submenuRef.current.getBoundingClientRect();
    const subW = subRect.width || 190;
    const subH = subRect.height || 120;

    let x = parentRect.right - subW;
    if (x < VIEWPORT_MARGIN) x = parentRect.left;
    if (x + subW > window.innerWidth - VIEWPORT_MARGIN) x = window.innerWidth - subW - VIEWPORT_MARGIN;

    let y = parentRect.bottom + 6;
    if (y + subH > window.innerHeight - VIEWPORT_MARGIN) {
      y = Math.max(VIEWPORT_MARGIN, parentRect.top - subH - 6);
    }

    setSubmenuCoords({ x, y });
  }, [imageMenuOpen, coords]);

  useEffect(() => {
    setImageMenuOpen(false);
  }, [from, to]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setImageMenuOpen(false);
        onCloseRef.current();
      }
    };
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (ref.current?.contains(target)) return;
      if (submenuRef.current?.contains(target)) return;
      setImageMenuOpen(false);
      onCloseRef.current();
    };
    document.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, []);

  const handleEnterUrl = useCallback(async () => {
    if (!view) return;
    setImageMenuOpen(false);
    onCloseRef.current();
    const url = await showNativePrompt('Insert Image', 'Enter image URL');
    if (url) {
      const alt = await showNativePrompt('Insert Image', 'Enter alt text (optional)');
      let finalUrl = url;
      if (imageContext && (url.startsWith('http://') || url.startsWith('https://'))) {
        try {
          const imported = await importToAssets(url, imageContext);
          finalUrl = imported.url;
        } catch {
          // If import fails (e.g. offline or CORS), retain original URL
        }
      }
      applyImage(view, finalUrl, alt || undefined);
    }
  }, [view, imageContext]);

  const handleChooseFile = useCallback(() => {
    if (!imageContext || !view) return;
    setImageMenuOpen(false);
    onCloseRef.current();
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (file) {
        try {
          const result = await uploadImage(file, imageContext);
          applyImage(view, result.url, file.name);
        } catch (err) {
          console.error('[SelectionToolbar] Upload failed:', err);
        }
      }
    };
    input.click();
  }, [view, imageContext]);

  const handleWhiteboard = useCallback(() => {
    if (!documentId || !view) return;
    setImageMenuOpen(false);
    onCloseRef.current();
    useDrawingStore.getState().open({
      mode: 'new-drawing',
      documentId,
      onSave: (url: string) => {
        applyImage(view, url);
        view.focus();
      },
    });
  }, [documentId, view]);

  const handleCommand = (cmd: FormatCommand) => {
    if (!view) return;
    if (cmd.id === 'image') {
      setImageMenuOpen((prev) => !prev);
      return;
    }
    cmd.apply(view);
    onCloseRef.current();
  };

  if (!view || isDrawingOpen) return null;

  const menuItem = (label: string, onClick: () => void) => (
    <button
      type="button"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      style={{
        width: '100%',
        textAlign: 'left',
        border: 'none',
        background: 'transparent',
        padding: '9px 14px',
        fontSize: '13px',
        fontWeight: 500,
        color: 'var(--editor-text-color)',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        transition: 'background 0.08s',
      }}
      onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--editor-accent-bg, rgba(128,128,128,0.08))')}
      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
    >
      {label}
    </button>
  );

  return createPortal(
    <>
      <div
        ref={ref}
        data-selection-toolbar="true"
        style={{
          position: 'fixed',
          top: coords ? coords.y : -9999,
          left: coords ? coords.x : -9999,
          visibility: coords ? 'visible' : 'hidden',
          zIndex: 900,
          display: 'flex',
          alignItems: 'center',
          gap: '2px',
          padding: '4px 6px',
          borderRadius: '12px',
          background: 'color-mix(in srgb, var(--editor-bg-color, #ffffff) 92%, transparent)',
          backdropFilter: 'blur(24px) saturate(1.6)',
          WebkitBackdropFilter: 'blur(24px) saturate(1.6)',
          border: '1px solid rgba(128,128,128,0.14)',
          boxShadow: '0 8px 30px rgba(0,0,0,0.14), 0 2px 8px rgba(0,0,0,0.08)',
          fontFamily: 'var(--font-sans, system-ui, sans-serif)',
          userSelect: 'none',
        }}
      >
        {formatCommands.map((cmd) => (
          <button
            key={cmd.id}
            type="button"
            title={`${cmd.label}${cmd.shortcut ? ` (${cmd.shortcut})` : ''}`}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleCommand(cmd);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 32,
              height: 32,
              borderRadius: 8,
              border: 'none',
              background: cmd.id === 'image' && imageMenuOpen ? 'rgba(128,128,128,0.14)' : 'transparent',
              color: 'var(--editor-text-color, #111)',
              cursor: 'pointer',
              transition: 'background 0.08s',
              outline: 'none',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(128,128,128,0.12)'; }}
            onMouseLeave={(e) => {
              if (!(cmd.id === 'image' && imageMenuOpen)) {
                e.currentTarget.style.background = 'transparent';
              }
            }}
            dangerouslySetInnerHTML={{ __html: cmd.icon }}
          />
        ))}
      </div>
      {imageMenuOpen && (
        <div
          ref={submenuRef}
          data-selection-toolbar="true"
          style={{
            position: 'fixed',
            top: submenuCoords ? submenuCoords.y : -9999,
            left: submenuCoords ? submenuCoords.x : -9999,
            visibility: submenuCoords ? 'visible' : 'hidden',
            zIndex: 901,
            minWidth: 190,
            borderRadius: 12,
            background: 'color-mix(in srgb, var(--editor-bg-color, #ffffff) 94%, transparent)',
            backdropFilter: 'blur(24px) saturate(1.6)',
            WebkitBackdropFilter: 'blur(24px) saturate(1.6)',
            border: '1px solid rgba(128,128,128,0.14)',
            boxShadow: '0 12px 40px rgba(0,0,0,0.16), 0 2px 8px rgba(0,0,0,0.08)',
            padding: '4px 0',
            fontFamily: 'var(--font-sans, system-ui, sans-serif)',
            userSelect: 'none',
          }}
        >
          {menuItem('Enter URL', handleEnterUrl)}
          {menuItem('Choose from computer', handleChooseFile)}
          {menuItem('Open Drawing Canvas', handleWhiteboard)}
        </div>
      )}
    </>,
    document.body,
  );
}
