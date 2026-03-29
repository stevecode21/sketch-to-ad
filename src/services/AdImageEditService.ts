import type { BoundingBox, Stroke } from '../types';
import {
  boundingBoxHeight,
  boundingBoxWidth,
  expandBoundingBox,
} from '../types/primitives';
import { debugLog } from '../debug/DebugLogger';

export type AdEditProvider = 'openai' | 'openrouter';
export type AdEditPipeline = 'full-frame-edit' | 'roi-local-edit';

export interface AdEditRequest {
  sourceImageDataUrl: string;
  sourceCropDataUrl?: string;
  maskDataUrl?: string;
  prompt?: string;
  region?: BoundingBox;
  cropBox?: BoundingBox;
  fullImageWidth?: number;
  fullImageHeight?: number;
  provider?: AdEditProvider;
  model?: string;
  pipeline?: AdEditPipeline;
}

export interface AdEditResponse {
  imageDataUrl: string;
  provider: AdEditProvider;
  model: string;
  latencyMs?: number;
  pipeline: AdEditPipeline;
  cropBox?: BoundingBox;
}

interface LocalEditRequestOptions {
  sourceImageDataUrl: string;
  maskDataUrl?: string;
  region?: BoundingBox;
  prompt?: string;
  provider?: AdEditProvider;
  model?: string;
  fullImageWidth: number;
  fullImageHeight: number;
}

interface PreparedLocalEditRequest {
  request: AdEditRequest;
  cropBox?: BoundingBox;
}

interface OptimizeAdEditRequestOptions {
  sourceImageDataUrl: string;
  maskDataUrl?: string;
  prompt?: string;
  region?: BoundingBox;
  provider?: AdEditProvider;
  model?: string;
  pipeline?: AdEditPipeline;
  fullImageWidth: number;
  fullImageHeight: number;
  maxLongSide?: number;
  sourceJpegQuality?: number;
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = dataUrl;
  if (typeof img.decode === 'function') {
    await img.decode();
    return img;
  }

  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to decode image'));
  });
  return img;
}

function clampBounds(box: BoundingBox, width: number, height: number): BoundingBox {
  return {
    left: Math.max(0, Math.floor(box.left)),
    top: Math.max(0, Math.floor(box.top)),
    right: Math.min(width, Math.ceil(box.right)),
    bottom: Math.min(height, Math.ceil(box.bottom)),
  };
}

function normalizeCropBox(region: BoundingBox, fullWidth: number, fullHeight: number): BoundingBox {
  const regionWidth = Math.max(1, boundingBoxWidth(region));
  const regionHeight = Math.max(1, boundingBoxHeight(region));
  const padding = Math.max(48, Math.round(Math.max(regionWidth, regionHeight) * 0.3));
  const minSide = 192;
  const expanded = expandBoundingBox(region, padding);
  const expandedWidth = Math.max(minSide, boundingBoxWidth(expanded));
  const expandedHeight = Math.max(minSide, boundingBoxHeight(expanded));
  const centerX = (expanded.left + expanded.right) / 2;
  const centerY = (expanded.top + expanded.bottom) / 2;

  const normalized = {
    left: centerX - expandedWidth / 2,
    top: centerY - expandedHeight / 2,
    right: centerX + expandedWidth / 2,
    bottom: centerY + expandedHeight / 2,
  };

  return clampBounds(normalized, fullWidth, fullHeight);
}

async function cropImageDataUrl(
  dataUrl: string,
  cropBox: BoundingBox
): Promise<string> {
  const img = await loadImage(dataUrl);
  const width = Math.max(1, cropBox.right - cropBox.left);
  const height = Math.max(1, cropBox.bottom - cropBox.top);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create crop context');
  }

  ctx.drawImage(
    img,
    cropBox.left,
    cropBox.top,
    width,
    height,
    0,
    0,
    width,
    height
  );

  return canvas.toDataURL('image/png');
}

async function renderImageAtSize(
  dataUrl: string,
  width: number,
  height: number,
  mimeType: 'image/jpeg' | 'image/png',
  quality?: number
): Promise<string> {
  const img = await loadImage(dataUrl);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create resize context');
  }

  ctx.drawImage(img, 0, 0, width, height);
  return mimeType === 'image/png'
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', quality ?? 0.86);
}

export async function preloadImageDataUrl(dataUrl: string): Promise<void> {
  await loadImage(dataUrl);
}

export async function optimizeAdEditRequest(
  options: OptimizeAdEditRequestOptions
): Promise<AdEditRequest> {
  const startedAt = performance.now();
  const {
    sourceImageDataUrl,
    maskDataUrl,
    prompt,
    region,
    provider,
    model,
    pipeline,
    fullImageWidth,
    fullImageHeight,
    maxLongSide = 1536,
    sourceJpegQuality = 0.86,
  } = options;

  const currentLongSide = Math.max(fullImageWidth, fullImageHeight);
  const shouldResize = currentLongSide > maxLongSide;
  const scale = shouldResize ? (maxLongSide / currentLongSide) : 1;
  const targetWidth = Math.max(1, Math.round(fullImageWidth * scale));
  const targetHeight = Math.max(1, Math.round(fullImageHeight * scale));

  const [optimizedSourceImageDataUrl, optimizedMaskDataUrl] = await Promise.all([
    renderImageAtSize(sourceImageDataUrl, targetWidth, targetHeight, 'image/jpeg', sourceJpegQuality),
    maskDataUrl
      ? renderImageAtSize(maskDataUrl, targetWidth, targetHeight, 'image/png')
      : Promise.resolve(undefined),
  ]);

  const scaledRegion = region
    ? {
        left: region.left * scale,
        top: region.top * scale,
        right: region.right * scale,
        bottom: region.bottom * scale,
      }
    : undefined;

  debugLog.info('Ad edit: optimized full-frame request', {
    originalWidth: fullImageWidth,
    originalHeight: fullImageHeight,
    targetWidth,
    targetHeight,
    sourceLength: optimizedSourceImageDataUrl.length,
    maskLength: optimizedMaskDataUrl?.length ?? 0,
    durationMs: Math.round(performance.now() - startedAt),
  });

  return {
    sourceImageDataUrl: optimizedSourceImageDataUrl,
    maskDataUrl: optimizedMaskDataUrl,
    prompt,
    region: scaledRegion,
    provider,
    model,
    pipeline: pipeline ?? 'full-frame-edit',
    fullImageWidth: targetWidth,
    fullImageHeight: targetHeight,
  };
}

export async function prepareLocalAdEditRequest(
  options: LocalEditRequestOptions
): Promise<PreparedLocalEditRequest> {
  const {
    sourceImageDataUrl,
    maskDataUrl,
    region,
    prompt,
    provider,
    model,
    fullImageWidth,
    fullImageHeight,
  } = options;

  if (!region || !maskDataUrl) {
    return {
      request: {
        sourceImageDataUrl,
        maskDataUrl,
        prompt,
        provider,
        model,
        pipeline: 'full-frame-edit',
      },
    };
  }

  const cropBox = normalizeCropBox(region, fullImageWidth, fullImageHeight);
  const [sourceCropDataUrl, maskCropDataUrl] = await Promise.all([
    cropImageDataUrl(sourceImageDataUrl, cropBox),
    cropImageDataUrl(maskDataUrl, cropBox),
  ]);

  debugLog.info('Ad edit: prepared local crop request', {
    provider: provider ?? 'openai',
    cropWidth: cropBox.right - cropBox.left,
    cropHeight: cropBox.bottom - cropBox.top,
  });

  return {
    request: {
      sourceImageDataUrl,
      sourceCropDataUrl,
      maskDataUrl: maskCropDataUrl,
      prompt,
      region,
      cropBox,
      fullImageWidth,
      fullImageHeight,
      provider,
      model,
      pipeline: 'roi-local-edit',
    },
    cropBox,
  };
}

export async function compositeAdEditResult(
  baseImageDataUrl: string,
  editedImageDataUrl: string,
  cropBox: BoundingBox,
  fullImageWidth: number,
  fullImageHeight: number
): Promise<string> {
  const [baseImg, editedImg] = await Promise.all([
    loadImage(baseImageDataUrl),
    loadImage(editedImageDataUrl),
  ]);
  const canvas = createCanvas(fullImageWidth, fullImageHeight);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create compositing context');
  }

  ctx.drawImage(baseImg, 0, 0, fullImageWidth, fullImageHeight);
  ctx.drawImage(
    editedImg,
    0,
    0,
    editedImg.naturalWidth || (cropBox.right - cropBox.left),
    editedImg.naturalHeight || (cropBox.bottom - cropBox.top),
    cropBox.left,
    cropBox.top,
    cropBox.right - cropBox.left,
    cropBox.bottom - cropBox.top
  );

  return canvas.toDataURL('image/png');
}

export async function editAdImage(
  request: AdEditRequest,
  signal?: AbortSignal
): Promise<AdEditResponse> {
  const startedAt = performance.now();
  debugLog.info('Ad edit: dispatching request', {
    provider: request.provider ?? 'openai',
    hasMask: !!request.maskDataUrl,
    hasRegion: !!request.region,
    hasCrop: !!request.sourceCropDataUrl,
    pipeline: request.pipeline ?? 'full-frame-edit',
    promptLength: request.prompt?.length ?? 0,
    sourceLength: request.sourceCropDataUrl?.length ?? request.sourceImageDataUrl.length,
    maskLength: request.maskDataUrl?.length ?? 0,
  });

  const response = await fetch('/api/ad-edit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
    signal,
  });

  const payload = await response.json().catch(() => null) as
    | (AdEditResponse & { error?: string })
    | { error?: string }
    | null;

  if (!response.ok || !payload || !('imageDataUrl' in payload)) {
    const message = payload?.error ?? `Image edit failed (${response.status})`;
    debugLog.error('Ad edit: request failed', {
      status: response.status,
      message,
    });
    throw new Error(message);
  }

  debugLog.info('Ad edit: request succeeded', {
    provider: payload.provider,
    model: payload.model,
    pipeline: payload.pipeline,
    latencyMs: payload.latencyMs,
    roundTripMs: Math.round(performance.now() - startedAt),
  });

  return payload;
}

export function buildAdEditPrompt(userPrompt: string): string {
  const requestedChange = userPrompt.trim();
  if (!requestedChange) {
    return [
      'Preserve the original ad outside the requested edit region.',
      'Use the sketch mask as the only edit guidance.',
      'Infer a realistic object, material, texture, or asset detail from the marked shape and surrounding scene.',
      'Blend the new content naturally into the source image with matching lighting, perspective, scale, and composition.',
      'Keep logos, product identity, packaging, and brand cues intact unless the mask overlaps them directly.',
      'Do not add unrelated objects outside the masked region.',
    ].join(' ');
  }

  return [
    'Preserve the original ad outside the requested edit region.',
    'Only add or modify what the user requested.',
    'Match the lighting, perspective, texture, scale, composition, and material realism of the source image.',
    'Keep logos, product identity, packaging, and brand cues intact unless the user explicitly requests a change.',
    `Requested change: ${requestedChange}`,
  ].join(' ');
}

export function buildCampaignAdaptPrompt(
  formatLabel: string,
  width: number,
  height: number
): string {
  return [
    'Adapt this ad creative for a new campaign placement.',
    `Target placement: ${formatLabel}.`,
    `Target size: ${width} by ${height}.`,
    'Preserve the brand, product, typography style, core subject, and overall campaign art direction.',
    'Reframe or extend the composition so it feels intentionally designed for this placement rather than simply resized.',
    'Keep the result polished and production-ready for advertising.',
    'Do not invent a different campaign concept.',
  ].join(' ');
}

export function renderAdEditMask(
  strokes: Stroke[],
  width: number,
  height: number
): string | undefined {
  if (strokes.length === 0) return undefined;

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    const inputs = stroke.inputs.inputs;
    if (inputs.length === 0) continue;

    ctx.beginPath();
    ctx.lineWidth = Math.max(stroke.brush.size * 3, 18);
    ctx.moveTo(inputs[0].x, inputs[0].y);
    for (let i = 1; i < inputs.length; i++) {
      ctx.lineTo(inputs[i].x, inputs[i].y);
    }
    ctx.stroke();

    for (const input of inputs) {
      ctx.beginPath();
      ctx.arc(input.x, input.y, Math.max(stroke.brush.size * 1.5, 9), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return canvas.toDataURL('image/png');
}
