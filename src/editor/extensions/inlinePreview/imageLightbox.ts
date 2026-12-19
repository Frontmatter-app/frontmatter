import { resolveImageUrl } from '../../../images/imageService';

let activeLightbox: HTMLDivElement | null = null;

export function openImageLightbox(imageUrl: string, altText?: string): void {
  if (activeLightbox) {
    activeLightbox.remove();
    activeLightbox = null;
  }

  const resolvedUrl = resolveImageUrl(imageUrl);

  const overlay = document.createElement('div');
  activeLightbox = overlay;
  overlay.className = 'fm-image-lightbox-overlay';
  overlay.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 99999;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: rgba(10, 12, 16, 0.88);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    opacity: 0;
    transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1);
    user-select: none;
    overflow: hidden;
  `;

  let zoom = 1;
  const minZoom = 0.5;
  const maxZoom = 4;

  const header = document.createElement('div');
  header.style.cssText = `
    position: absolute;
    top: 16px;
    left: 20px;
    right: 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    z-index: 10;
    pointer-events: auto;
  `;

  const titleEl = document.createElement('div');
  titleEl.style.cssText = `
    font-size: 13.5px;
    font-weight: 500;
    color: #e2e8f0;
    text-shadow: 0 1px 3px rgba(0,0,0,0.5);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 50vw;
  `;
  titleEl.textContent = altText || imageUrl.split(/[?#]/)[0].split('/').pop() || 'Image Preview';
  header.appendChild(titleEl);

  const actions = document.createElement('div');
  actions.style.cssText = 'display: flex; align-items: center; gap: 8px;';

  const makeBtn = (iconHtml: string, title: string, onClick: () => void) => {
    const btn = document.createElement('button');
    btn.title = title;
    btn.innerHTML = iconHtml;
    btn.style.cssText = `
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.15);
      background: rgba(255, 255, 255, 0.08);
      color: #e2e8f0;
      cursor: pointer;
      transition: background 0.12s, transform 0.1s;
    `;
    btn.addEventListener('mouseenter', () => { btn.style.background = 'rgba(255, 255, 255, 0.18)'; });
    btn.addEventListener('mouseleave', () => { btn.style.background = 'rgba(255, 255, 255, 0.08)'; });
    btn.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return btn;
  };

  const zoomOutBtn = makeBtn(
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    'Zoom Out',
    () => updateZoom(zoom - 0.25),
  );
  const zoomInBtn = makeBtn(
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    'Zoom In',
    () => updateZoom(zoom + 0.25),
  );
  const resetBtn = makeBtn(
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
    'Reset Zoom (100%)',
    () => updateZoom(1),
  );
  const closeBtn = makeBtn(
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    'Close (Esc)',
    () => closeLightbox(),
  );

  actions.appendChild(zoomOutBtn);
  actions.appendChild(resetBtn);
  actions.appendChild(zoomInBtn);
  actions.appendChild(closeBtn);
  header.appendChild(actions);
  overlay.appendChild(header);

  const imgContainer = document.createElement('div');
  imgContainer.style.cssText = `
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    overflow: auto;
    padding: 60px 40px 40px;
    box-sizing: border-box;
    cursor: grab;
  `;

  const img = document.createElement('img');
  img.src = resolvedUrl;
  img.alt = altText || '';
  img.style.cssText = `
    max-width: 90vw;
    max-height: 85vh;
    object-fit: contain;
    border-radius: 8px;
    box-shadow: 0 20px 60px rgba(0,0,0,0.6);
    transition: transform 0.15s ease-out;
    transform-origin: center center;
    pointer-events: auto;
  `;
  imgContainer.appendChild(img);
  overlay.appendChild(imgContainer);

  function updateZoom(newZoom: number) {
    zoom = Math.max(minZoom, Math.min(maxZoom, Math.round(newZoom * 100) / 100));
    img.style.transform = `scale(${zoom})`;
  }

  function closeLightbox() {
    overlay.style.opacity = '0';
    setTimeout(() => {
      overlay.remove();
      if (activeLightbox === overlay) activeLightbox = null;
    }, 200);
    document.removeEventListener('keydown', handleKey);
  }

  function handleKey(e: KeyboardEvent) {
    if (e.key === 'Escape') closeLightbox();
    if (e.key === '+' || e.key === '=') updateZoom(zoom + 0.25);
    if (e.key === '-') updateZoom(zoom - 0.25);
    if (e.key === '0') updateZoom(1);
  }

  imgContainer.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.deltaY < 0) updateZoom(zoom + 0.15);
    else updateZoom(zoom - 0.15);
  }, { passive: false });

  imgContainer.addEventListener('click', (e) => {
    if (e.target === imgContainer) closeLightbox();
  });

  document.body.appendChild(overlay);
  document.addEventListener('keydown', handleKey);

  requestAnimationFrame(() => {
    overlay.style.opacity = '1';
  });
}
