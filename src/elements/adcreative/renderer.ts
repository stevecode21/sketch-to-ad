import type { BoundingBox } from '../../types';
import type { AdCreativeElement } from './types';
import { renderStrokes } from '../../canvas/StrokeRenderer';
import type { RenderOptions } from '../registry/ElementPlugin';

const MAX_IMAGE_CACHE_SIZE = 12;
const imageCache = new Map<string, HTMLImageElement>();

function getOrLoadImage(dataUrl: string): HTMLImageElement | null {
  if (!dataUrl) return null;

  const cached = imageCache.get(dataUrl);
  if (cached && cached.complete) {
    imageCache.delete(dataUrl);
    imageCache.set(dataUrl, cached);
    return cached;
  }

  if (!cached) {
    if (imageCache.size >= MAX_IMAGE_CACHE_SIZE) {
      const oldestKey = imageCache.keys().next().value;
      if (oldestKey !== undefined) {
        imageCache.delete(oldestKey);
      }
    }
    const img = new Image();
    img.src = dataUrl;
    imageCache.set(dataUrl, img);
    img.onerror = () => {
      console.warn('Failed to load ad creative bitmap');
      imageCache.delete(dataUrl);
    };
  }

  return null;
}

const SPINNER_RADIUS = 10;
const SPINNER_MARGIN = 14;

function drawSpinner(ctx: CanvasRenderingContext2D, width: number): void {
  const angle = (performance.now() / 600) % (2 * Math.PI);
  ctx.beginPath();
  ctx.arc(width - SPINNER_MARGIN, SPINNER_MARGIN, SPINNER_RADIUS, angle, angle + Math.PI * 1.3);
  ctx.strokeStyle = '#0f766e';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.stroke();
}

export function render(
  ctx: CanvasRenderingContext2D,
  element: AdCreativeElement,
  options?: RenderOptions
): void {
  const tx = element.transform.values[6];
  const ty = element.transform.values[7];

  ctx.save();
  ctx.translate(tx, ty);

  const img = getOrLoadImage(element.currentImageDataUrl);
  if (img) {
    ctx.drawImage(img, 0, 0, element.displayWidth, element.displayHeight);
  } else {
    ctx.fillStyle = '#f5f5f5';
    ctx.fillRect(0, 0, element.displayWidth, element.displayHeight);
    ctx.fillStyle = '#6b7280';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Loading ad...', element.displayWidth / 2, element.displayHeight / 2);
  }

  ctx.strokeStyle = element.isGenerating ? '#0f766e' : '#cbd5e1';
  ctx.lineWidth = element.isGenerating ? 3 : 1;
  ctx.strokeRect(0, 0, element.displayWidth, element.displayHeight);

  if (element.campaignVariantLabel) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fillRect(10, 10, Math.min(element.displayWidth - 20, 132), 24);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(element.campaignVariantLabel, 18, 22, Math.max(0, element.displayWidth - 36));
    ctx.restore();
  }

  const pendingSketchStrokes = element.sketches
    .filter(sketch => !sketch.isApplied)
    .flatMap(sketch => sketch.strokes);

  if (pendingSketchStrokes.length > 0) {
    ctx.save();
    ctx.scale(
      element.displayWidth / element.naturalWidth,
      element.displayHeight / element.naturalHeight
    );
    renderStrokes(ctx, pendingSketchStrokes);
    ctx.restore();
  }

  if (
    options?.selectedAdCreativeElementId === element.id &&
    options.selectedAdCreativeSketchIds &&
    options.selectedAdCreativeSketchIds.size > 0
  ) {
    const selectedSketches = element.sketches.filter(sketch => options.selectedAdCreativeSketchIds?.has(sketch.id));
    if (selectedSketches.length > 0) {
      ctx.save();
      ctx.scale(
        element.displayWidth / element.naturalWidth,
        element.displayHeight / element.naturalHeight
      );
      renderStrokes(ctx, selectedSketches.flatMap(sketch => sketch.strokes), {
        colorOverride: '#14b8a6',
        sizeMultiplier: 1.8,
      });
      ctx.restore();
    }
  }

  if (element.isGenerating) {
    drawSpinner(ctx, element.displayWidth);
  }

  ctx.restore();
}

export function getBounds(element: AdCreativeElement): BoundingBox {
  const tx = element.transform.values[6];
  const ty = element.transform.values[7];
  return {
    left: tx,
    top: ty,
    right: tx + element.displayWidth,
    bottom: ty + element.displayHeight,
  };
}
