import type { Stroke } from '../../types';
import type { BoundingBox, TransformableElement } from '../../types/primitives';
import { boundingBoxFromOffsets, generateId } from '../../types/primitives';

export type AdCreativePipeline = 'full-frame-edit' | 'roi-local-edit';

export interface AdCreativeGenerationMetadata {
  provider: 'openai' | 'openrouter';
  model: string;
  generatedAt: number;
  latencyMs?: number;
  pipeline?: AdCreativePipeline;
}

export type AdCreativeSketchKind =
  | 'object'
  | 'prop'
  | 'background'
  | 'text-zone'
  | 'product-placement';

export interface AdCreativeSketch {
  id: string;
  strokes: Stroke[];
  label: string;
  kind: AdCreativeSketchKind;
  material: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  isApplied: boolean;
}

export interface AdCreativeGeneratedImage {
  id: string;
  imageDataUrl: string;
  provider: 'openai' | 'openrouter';
  model: string;
  generatedAt: number;
  latencyMs?: number;
  sourceSketchIds: string[];
  pipeline: AdCreativePipeline;
  cropBox?: BoundingBox;
}

export interface AdCreativeElement extends TransformableElement {
  type: 'adCreative';
  campaignVariantId?: string;
  campaignVariantLabel?: string;
  baseImageDataUrl: string;
  currentImageDataUrl: string;
  currentGenerationId?: string;
  naturalWidth: number;
  naturalHeight: number;
  displayWidth: number;
  displayHeight: number;
  sketches: AdCreativeSketch[];
  generationHistory: AdCreativeGeneratedImage[];
  prompt: string;
  isGenerating: boolean;
  generationError?: string;
  lastGeneration?: AdCreativeGenerationMetadata;
}

export function createAdCreativeElement(
  bounds: BoundingBox,
  imageDataUrl: string,
  naturalWidth: number,
  naturalHeight: number,
  targetWidth?: number,
  targetHeight?: number,
  id?: string
): AdCreativeElement {
  const rectWidth = Math.max(80, targetWidth ?? (bounds.right - bounds.left));
  const rectHeight = Math.max(80, targetHeight ?? (bounds.bottom - bounds.top));

  const aspectRatio = naturalHeight > 0 ? naturalWidth / naturalHeight : 1;
  let displayWidth: number;
  let displayHeight: number;

  if (rectWidth / rectHeight > aspectRatio) {
    displayHeight = rectHeight;
    displayWidth = rectHeight * aspectRatio;
  } else {
    displayWidth = rectWidth;
    displayHeight = rectWidth / aspectRatio;
  }

  const offsetX = (rectWidth - displayWidth) / 2;
  const offsetY = (rectHeight - displayHeight) / 2;

  return {
    type: 'adCreative',
    id: id ?? generateId(),
    transform: {
      values: [1, 0, 0, 0, 1, 0, bounds.left + offsetX, bounds.top + offsetY, 1],
    },
    campaignVariantId: undefined,
    campaignVariantLabel: undefined,
    baseImageDataUrl: imageDataUrl,
    currentImageDataUrl: imageDataUrl,
    currentGenerationId: undefined,
    naturalWidth,
    naturalHeight,
    displayWidth,
    displayHeight,
    sketches: [],
    generationHistory: [],
    prompt: '',
    isGenerating: false,
  };
}

export function getSketchBounds(sketch: AdCreativeSketch): BoundingBox | null {
  const points = sketch.strokes.flatMap(stroke =>
    stroke.inputs.inputs.map(input => ({ x: input.x, y: input.y }))
  );
  return points.length > 0 ? boundingBoxFromOffsets(points) : null;
}
