import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { getStroke } from 'perfect-freehand';
import {
  ArrowUpRight,
  Eraser,
  Highlighter,
  Pen,
  Redo2,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useDrawingStore } from './drawingStore';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { getContextFromDocumentId, getContextFromYdoc } from '../images/imageContext';
import { resolveImageUrl, saveAnnotatedImage } from '../images/imageService';
import { withActiveEditor } from '../editor/activeEditor';
import { applyImage } from '../editor/formatting/commands';

type Tool = 'pen' | 'highlighter' | 'arrow' | 'rect' | 'eraser';

type Point = [number, number, number];

interface FreehandItem {
  id: string;
  kind: 'pen' | 'highlighter';
  points: Point[];
  color: string;
  size: number;
}

interface ShapeItem {
  id: string;
  kind: 'arrow' | 'rect';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  size: number;
}

type DrawItem = FreehandItem | ShapeItem;

const COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#111827', '#ffffff'];
const SIZES: { label: string; value: number }[] = [
  { label: 'S', value: 3 },
  { label: 'M', value: 6 },
  { label: 'L', value: 12 },
];

const BLANK_WIDTH = 1200;
const BLANK_HEIGHT = 760;

function getSvgPathFromStroke(stroke: number[][]): string {
  if (!stroke.length) return '';
  const d = stroke.reduce<Array<string | number>>(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ['M', ...stroke[0], 'Q'],
  );
  d.push('Z');
  return d.join(' ');
}

function itemPathData(item: FreehandItem): string {
  const stroke = getStroke(item.points, {
    size: item.kind === 'highlighter' ? item.size * 3.5 : item.size,
    thinning: item.kind === 'highlighter' ? 0 : 0.45,
    smoothing: 0.55,
    streamline: 0.5,
  });
  return getSvgPathFromStroke(stroke);
}

function arrowHeadPoints(x1: number, y1: number, x2: number, y2: number, size: number): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headLen = Math.max(12, size * 3);
  const ax = x2 - headLen * Math.cos(angle - Math.PI / 6);
  const ay = y2 - headLen * Math.sin(angle - Math.PI / 6);
  const bx = x2 - headLen * Math.cos(angle + Math.PI / 6);
  const by = y2 - headLen * Math.sin(angle + Math.PI / 6);
  return `${ax},${ay} ${x2},${y2} ${bx},${by}`;
}

function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitTestItem(item: DrawItem, x: number, y: number, radius = 16): boolean {
  if (item.kind === 'pen' || item.kind === 'highlighter') {
    const hitR = item.kind === 'highlighter' ? Math.max(radius, item.size * 2) : radius;
    return item.points.some(([px, py]) => Math.hypot(px - x, py - y) <= hitR);
  }
  if (item.kind === 'arrow') {
    return distanceToSegment(x, y, item.x1, item.y1, item.x2, item.y2) <= radius;
  }
  if (item.kind === 'rect') {
    const minX = Math.min(item.x1, item.x2);
    const maxX = Math.max(item.x1, item.x2);
    const minY = Math.min(item.y1, item.y2);
    const maxY = Math.max(item.y1, item.y2);
    const onLeft = Math.abs(x - minX) <= radius && y >= minY - radius && y <= maxY + radius;
    const onRight = Math.abs(x - maxX) <= radius && y >= minY - radius && y <= maxY + radius;
    const onTop = Math.abs(y - minY) <= radius && x >= minX - radius && x <= maxX + radius;
    const onBottom = Math.abs(y - maxY) <= radius && x >= minX - radius && x <= maxX + radius;
    return onLeft || onRight || onTop || onBottom;
  }
  return false;
}

function renderItemSvg(item: DrawItem): React.ReactNode {
  if (item.kind === 'pen' || item.kind === 'highlighter') {
    return (
      <path
        key={item.id}
        d={itemPathData(item)}
        fill={item.color}
        fillOpacity={item.kind === 'highlighter' ? 0.35 : 1}
      />
    );
  }
  if (item.kind === 'arrow') {
    return (
      <g key={item.id} stroke={item.color} strokeWidth={item.size} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <line x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} />
        <polyline points={arrowHeadPoints(item.x1, item.y1, item.x2, item.y2, item.size)} />
      </g>
    );
  }
  if (item.kind === 'rect') {
    const x = Math.min(item.x1, item.x2);
    const y = Math.min(item.y1, item.y2);
    const w = Math.abs(item.x2 - item.x1);
    const h = Math.abs(item.y2 - item.y1);
    return (
      <rect
        key={item.id}
        x={x}
        y={y}
        width={w}
        height={h}
        rx={6}
        fill="none"
        stroke={item.color}
        strokeWidth={item.size}
      />
    );
  }
  return null;
}

export function DrawingCanvasModal() {
  const { t } = useTranslation();
  const { isOpen, mode, imageUrl, imageAlt, documentId, ydoc, sourceFrom, close } = useDrawingStore();
  const { documents, currentDocumentId } = useWorkspace();
  const currentDoc = documents.find((d) => d.id === (documentId ?? currentDocumentId));

  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState<string>('#ef4444');
  const [size, setSize] = useState<number>(6);
  const [items, setItems] = useState<DrawItem[]>([]);
  const [redoStack, setRedoStack] = useState<DrawItem[][]>([]);
  const [draft, setDraft] = useState<DrawItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: BLANK_WIDTH,
    h: BLANK_HEIGHT,
  });
  const [bgDataUrl, setBgDataUrl] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  const drawingRef = useRef(false);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const isAnnotating = mode === 'annotate-image' && Boolean(imageUrl);

  const imageContext = useMemo(() => {
    const target = documentId ?? currentDocumentId;
    if (currentDoc?.file_path && target) {
      return getContextFromDocumentId(target, currentDoc.file_path);
    }
    if (ydoc) {
      const fromYdoc = getContextFromYdoc(ydoc);
      if (fromYdoc.docDir) return fromYdoc;
    }
    if (!target) return null;
    return getContextFromDocumentId(target, currentDoc?.file_path ?? undefined);
  }, [documentId, currentDocumentId, currentDoc?.file_path, ydoc]);

  useEffect(() => {
    if (!isOpen) return;
    setItems([]);
    setRedoStack([]);
    setDraft(null);
    setSaveError(null);
    setSaving(false);
    setTool('pen');
    bgImageRef.current = null;

    if (!isAnnotating || !imageUrl) {
      setBgDataUrl(null);
      setCanvasSize({ w: BLANK_WIDTH, h: BLANK_HEIGHT });
      return;
    }

    const resolved = resolveImageUrl(imageUrl, imageContext?.docDir);
    setBgDataUrl(resolved);

    let active = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!active) return;
      bgImageRef.current = img;
      setCanvasSize({ w: img.naturalWidth || BLANK_WIDTH, h: img.naturalHeight || BLANK_HEIGHT });
    };
    img.onerror = () => {
      if (!active) return;
      setSaveError(t('drawing.couldNotLoadImage'));
    };
    img.src = resolved;

    return () => {
      active = false;
    };
  }, [isOpen, isAnnotating, imageUrl, imageContext?.docDir]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          setRedoStack((prev) => {
            if (prev.length === 0) return prev;
            const next = prev[prev.length - 1];
            setItems(next);
            return prev.slice(0, -1);
          });
        } else {
          setItems((prev) => {
            if (prev.length === 0) return prev;
            setRedoStack((r) => [...r, prev]);
            return prev.slice(0, -1);
          });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, close]);

  const toCanvasPoint = useCallback((e: React.PointerEvent<SVGSVGElement>): Point => {
    const svg = svgRef.current;
    if (!svg) return [0, 0, 0.5];
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvasSize.w;
    const y = ((e.clientY - rect.top) / rect.height) * canvasSize.h;
    return [x, y, e.pressure > 0 ? e.pressure : 0.5];
  }, [canvasSize.w, canvasSize.h]);

  const eraseAt = useCallback((x: number, y: number) => {
    setItems((prev) => {
      const next = prev.filter((item) => !hitTestItem(item, x, y));
      if (next.length !== prev.length) {
        setRedoStack((r) => [...r, prev]);
        return next;
      }
      return prev;
    });
  }, []);

  useEffect(() => {
    if (!isOpen || !stageRef.current) return;
    const el = stageRef.current;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ w: Math.max(0, rect.width), h: Math.max(0, rect.height) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isOpen]);

  const fittedSize = useMemo(() => {
    if (stageSize.w <= 0 || stageSize.h <= 0) {
      return { w: canvasSize.w, h: canvasSize.h };
    }
    const scale = Math.min(stageSize.w / canvasSize.w, stageSize.h / canvasSize.h);
    return {
      w: Math.max(1, Math.floor(canvasSize.w * scale)),
      h: Math.max(1, Math.floor(canvasSize.h * scale)),
    };
  }, [stageSize, canvasSize]);

  const handlePointerDown = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable in the current WebView.
    }
    const [x, y, pressure] = toCanvasPoint(e);
    drawingRef.current = true;

    if (tool === 'eraser') {
      eraseAt(x, y);
      return;
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    if (tool === 'pen' || tool === 'highlighter') {
      setDraft({ id, kind: tool, points: [[x, y, pressure]], color, size });
    } else {
      setDraft({ id, kind: tool, x1: x, y1: y, x2: x, y2: y, color, size });
    }
  }, [tool, color, size, toCanvasPoint, eraseAt]);

  const handlePointerMove = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawingRef.current) return;
    const [x, y, pressure] = toCanvasPoint(e);

    if (tool === 'eraser') {
      eraseAt(x, y);
      return;
    }

    setDraft((prev) => {
      if (!prev) return null;
      if (prev.kind === 'pen' || prev.kind === 'highlighter') {
        return { ...prev, points: [...prev.points, [x, y, pressure]] };
      }
      return { ...prev, x2: x, y2: y };
    });
  }, [tool, toCanvasPoint, eraseAt]);

  const handlePointerUp = useCallback(() => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    setDraft((current) => {
      if (!current) return null;
      setItems((prev) => {
        setRedoStack([]);
        return [...prev, current];
      });
      return null;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setItems((prev) => {
      if (prev.length === 0) return prev;
      setRedoStack((r) => [...r, prev]);
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setItems(next);
      return prev.slice(0, -1);
    });
  }, []);

  const handleClear = useCallback(() => {
    setItems((prev) => {
      if (prev.length === 0) return prev;
      setRedoStack((r) => [...r, prev]);
      return [];
    });
  }, []);

  const handleSave = useCallback(async () => {
    if (!imageContext) {
      setSaveError(t('drawing.saveDocumentFirst'));
      return;
    }
    setSaving(true);
    setSaveError(null);

    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvasSize.w;
      canvas.height = canvasSize.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not create canvas context');

      if (isAnnotating && bgImageRef.current) {
        ctx.drawImage(bgImageRef.current, 0, 0, canvasSize.w, canvasSize.h);
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvasSize.w, canvasSize.h);
      }

      if (svgRef.current) {
        const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasSize.w} ${canvasSize.h}" width="${canvasSize.w}" height="${canvasSize.h}">${svgRef.current.innerHTML}</svg>`;
        const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
        const svgUrl = URL.createObjectURL(svgBlob);
        try {
          await new Promise<void>((resolve, reject) => {
            const overlay = new Image();
            overlay.onload = () => {
              ctx.drawImage(overlay, 0, 0, canvasSize.w, canvasSize.h);
              resolve();
            };
            overlay.onerror = () => reject(new Error('Failed to rasterize drawing'));
            overlay.src = svgUrl;
          });
        } finally {
          URL.revokeObjectURL(svgUrl);
        }
      }

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Could not encode PNG');

      const baseName = isAnnotating
        ? (imageAlt || 'annotated').replace(/[^a-zA-Z0-9_-]/g, '_')
        : 'drawing';
      const result = await saveAnnotatedImage(blob, baseName, imageContext);

      if (isAnnotating && imageUrl && ydoc) {
        // Update the actual document Yjs doc (not a scratch doc).
        const text = ydoc.getText('markdown');
        const current = text.toString();
        const needle = `(${imageUrl})`;
        const searchFrom = typeof sourceFrom === 'number' ? Math.max(0, sourceFrom) : 0;
        let index = current.indexOf(needle, searchFrom);
        if (index === -1) index = current.indexOf(needle);
        if (index !== -1 && result.url !== imageUrl) {
          ydoc.transact(() => {
            text.delete(index + 1, imageUrl.length);
            text.insert(index + 1, result.url);
          }, 'annotate-image');
        }
      } else {
        const onSaveCb = useDrawingStore.getState().onSave;
        if (onSaveCb) {
          onSaveCb(result.url);
        } else {
          withActiveEditor((activeView) => applyImage(activeView, result.url));
        }
      }

      close();
    } catch (err) {
      console.error('[DrawingCanvasModal] Save failed:', err);
      const message =
        err instanceof Error
          ? err.message
          : typeof err === 'string' && err.trim()
            ? err
            : t('drawing.couldNotSaveDrawing');
      setSaveError(message);
    } finally {
      setSaving(false);
    }
  }, [imageContext, canvasSize, isAnnotating, imageUrl, imageAlt, ydoc, sourceFrom, close]);

  if (!isOpen) return null;

  const toolButtons: { id: Tool; icon: React.ReactNode; label: string }[] = [
    { id: 'pen', icon: <Pen size={15} />, label: t('drawing.pen') },
    { id: 'highlighter', icon: <Highlighter size={15} />, label: t('drawing.highlighter') },
    { id: 'arrow', icon: <ArrowUpRight size={15} />, label: t('drawing.arrow') },
    { id: 'rect', icon: <Square size={15} />, label: t('drawing.rectangle') },
    { id: 'eraser', icon: <Eraser size={15} />, label: t('drawing.eraser') },
  ];

  const allItems = draft ? [...items, draft] : items;

  return createPortal(
    <div
      onClick={close}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(20, 20, 19, 0.32)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '90vw',
          maxWidth: 1120,
          height: '85vh',
          maxHeight: 820,
          background: 'var(--ds-surface)',
          borderRadius: 12,
          overflow: 'hidden',
          boxShadow: 'var(--ds-shadow-raised)',
          border: '1px solid var(--ds-border)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '8px 14px',
            background: 'var(--ds-surface)',
            borderBottom: '1px solid var(--ds-border)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {toolButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                title={btn.label}
                onClick={() => setTool(btn.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 30,
                  height: 30,
                  borderRadius: 7,
                  border: 'none',
                  cursor: 'pointer',
                  background: tool === btn.id ? 'var(--ds-primary)' : 'transparent',
                  color: tool === btn.id ? 'var(--ds-primary-contrast)' : 'var(--ds-fg)',
                }}
              >
                {btn.icon}
              </button>
            ))}

            <div style={{ width: 1, height: 20, background: 'var(--ds-border)', margin: '0 4px' }} />

            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
                onClick={() => setColor(c)}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: '50%',
                  background: c,
                  border: color === c ? '2px solid var(--ds-primary)' : '1px solid var(--ds-border)',
                  cursor: 'pointer',
                  padding: 0,
                  transform: color === c ? 'scale(1.15)' : 'none',
                }}
              />
            ))}

            <div style={{ width: 1, height: 20, background: 'var(--ds-border)', margin: '0 4px' }} />

            {SIZES.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => setSize(s.value)}
                style={{
                  height: 26,
                  minWidth: 26,
                  borderRadius: 6,
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 11,
                  fontWeight: 600,
                  background: size === s.value ? 'var(--ds-surface-warm)' : 'transparent',
                  color: 'var(--ds-fg)',
                }}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              title={t('common.undo')}
              disabled={items.length === 0}
              onClick={handleUndo}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 30,
                height: 30,
                borderRadius: 7,
                border: 'none',
                background: 'transparent',
                color: 'var(--ds-fg)',
                opacity: items.length === 0 ? 0.35 : 1,
                cursor: items.length === 0 ? 'default' : 'pointer',
              }}
            >
              <Undo2 size={15} />
            </button>
            <button
              type="button"
              title={t('common.redo')}
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 30,
                height: 30,
                borderRadius: 7,
                border: 'none',
                background: 'transparent',
                color: 'var(--ds-fg)',
                opacity: redoStack.length === 0 ? 0.35 : 1,
                cursor: redoStack.length === 0 ? 'default' : 'pointer',
              }}
            >
              <Redo2 size={15} />
            </button>
            <button
              type="button"
              title={t('common.clear')}
              disabled={items.length === 0}
              onClick={handleClear}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 30,
                height: 30,
                borderRadius: 7,
                border: 'none',
                background: 'transparent',
                color: 'var(--ds-fg)',
                opacity: items.length === 0 ? 0.35 : 1,
                cursor: items.length === 0 ? 'default' : 'pointer',
              }}
            >
              <Trash2 size={15} />
            </button>

            <div style={{ width: 1, height: 20, background: 'var(--ds-border)', margin: '0 4px' }} />

            <button
              type="button"
              onClick={close}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 30,
                height: 30,
                borderRadius: 7,
                border: '1px solid var(--ds-border)',
                background: 'transparent',
                color: 'var(--ds-fg)',
                cursor: 'pointer',
              }}
            >
              <X size={15} />
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              style={{
                padding: '6px 14px',
                borderRadius: 7,
                border: 'none',
                background: 'var(--ds-primary)',
                color: 'var(--ds-primary-contrast)',
                fontSize: 13,
                fontWeight: 600,
                cursor: saving ? 'default' : 'pointer',
                opacity: saving ? 0.65 : 1,
              }}
            >
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </div>

        {saveError && (
          <div
            role="alert"
            style={{
              padding: '7px 14px',
              fontSize: 12,
              color: 'var(--ds-danger)',
              background: 'color-mix(in srgb, var(--ds-danger) 12%, transparent)',
              borderBottom: '1px solid color-mix(in srgb, var(--ds-danger) 25%, transparent)',
              flexShrink: 0,
            }}
          >
            {saveError}
          </div>
        )}

        <div
          ref={stageRef}
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            background: isAnnotating ? 'var(--ds-surface-sunken)' : 'var(--ds-bg)',
          }}
        >
          <div
            style={{
              position: 'relative',
              width: isAnnotating ? fittedSize.w : '100%',
              height: isAnnotating ? fittedSize.h : '100%',
              flexShrink: 0,
              background: '#ffffff',
              overflow: 'hidden',
            }}
          >
            {bgDataUrl && (
              <img
                src={bgDataUrl}
                alt={imageAlt || ''}
                draggable={false}
                style={{
                  display: 'block',
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  pointerEvents: 'none',
                  userSelect: 'none',
                }}
              />
            )}
            <svg
              ref={svgRef}
              viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                touchAction: 'none',
                cursor: tool === 'eraser' ? 'cell' : 'crosshair',
              }}
            >
              {allItems.map(renderItemSvg)}
            </svg>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
