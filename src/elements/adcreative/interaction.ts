import type { BoundingBox, Stroke } from '../../types';
import type { Offset } from '../../types/primitives';
import { boundingBoxesIntersect, generateId } from '../../types/primitives';
import type { InteractionResult } from '../registry/ElementPlugin';
import { debugLog } from '../../debug/DebugLogger';
import { getSketchBounds, type AdCreativeElement } from './types';

const SKETCH_GROUPING_TIME_MS = 3500;
const SKETCH_GROUPING_PADDING_PX = 48;

function getStrokeBounds(strokes: Stroke[]): BoundingBox | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (const stroke of strokes) {
    for (const input of stroke.inputs.inputs) {
      left = Math.min(left, input.x);
      top = Math.min(top, input.y);
      right = Math.max(right, input.x);
      bottom = Math.max(bottom, input.y);
    }
  }

  if (!Number.isFinite(left)) return null;
  return { left, top, right, bottom };
}

function expandBounds(bounds: BoundingBox, amount: number): BoundingBox {
  return {
    left: bounds.left - amount,
    top: bounds.top - amount,
    right: bounds.right + amount,
    bottom: bounds.bottom + amount,
  };
}

function canvasToNatural(element: AdCreativeElement, point: Offset): Offset {
  const tx = element.transform.values[6];
  const ty = element.transform.values[7];

  return {
    x: ((point.x - tx) / element.displayWidth) * element.naturalWidth,
    y: ((point.y - ty) / element.displayHeight) * element.naturalHeight,
  };
}

export function isInterestedIn(
  element: AdCreativeElement,
  strokes: Stroke[],
  strokeBounds: BoundingBox
): boolean {
  const tx = element.transform.values[6];
  const ty = element.transform.values[7];
  const elementBounds: BoundingBox = {
    left: tx,
    top: ty,
    right: tx + element.displayWidth,
    bottom: ty + element.displayHeight,
  };

  const intersects = boundingBoxesIntersect(elementBounds, strokeBounds);
  if (!intersects) {
    debugLog.info('AdCreative: stroke bounds miss element', {
      elementId: element.id.slice(0, 8),
      strokeBounds,
      elementBounds,
    });
    return false;
  }

  let sumX = 0;
  let sumY = 0;
  let count = 0;

  for (const stroke of strokes) {
    for (const input of stroke.inputs.inputs) {
      sumX += input.x;
      sumY += input.y;
      count++;
    }
  }

  if (count === 0) return false;
  const cx = sumX / count;
  const cy = sumY / count;

  const isInside = (
    cx >= elementBounds.left &&
    cx <= elementBounds.right &&
    cy >= elementBounds.top &&
    cy <= elementBounds.bottom
  );

  debugLog.info('AdCreative: interaction hit test', {
    elementId: element.id.slice(0, 8),
    strokeCount: strokes.length,
    centroidX: cx.toFixed(1),
    centroidY: cy.toFixed(1),
    isInside,
  });

  return isInside;
}

export async function acceptInk(
  element: AdCreativeElement,
  strokes: Stroke[]
): Promise<InteractionResult> {
  debugLog.info('AdCreative: accepting sketch strokes', {
    elementId: element.id.slice(0, 8),
    strokeCount: strokes.length,
    previousSketchCount: element.sketches.length,
  });

  const localStrokes = strokes.map(stroke => ({
    ...stroke,
    inputs: {
      ...stroke.inputs,
      inputs: stroke.inputs.inputs.map(input => {
        const naturalPoint = canvasToNatural(element, { x: input.x, y: input.y });
        return {
          ...input,
          x: naturalPoint.x,
          y: naturalPoint.y,
        };
      }),
    },
  }));

  const now = Date.now();
  const newStrokeBounds = getStrokeBounds(localStrokes);
  const pendingSketches = element.sketches.filter(sketch => !sketch.isApplied);
  const latestPendingSketch = pendingSketches[pendingSketches.length - 1];
  const latestPendingBounds = latestPendingSketch ? getSketchBounds(latestPendingSketch) : null;
  const shouldMergeIntoLatest = (
    !!latestPendingSketch &&
    !!latestPendingBounds &&
    !!newStrokeBounds &&
    now - latestPendingSketch.updatedAt <= SKETCH_GROUPING_TIME_MS &&
    boundingBoxesIntersect(expandBounds(latestPendingBounds, SKETCH_GROUPING_PADDING_PX), newStrokeBounds)
  );

  if (shouldMergeIntoLatest && latestPendingSketch) {
    debugLog.info('AdCreative: merging strokes into existing sketch group', {
      elementId: element.id.slice(0, 8),
      sketchId: latestPendingSketch.id.slice(0, 8),
      additionalStrokeCount: localStrokes.length,
    });

    return {
      element: {
        ...element,
        sketches: element.sketches.map(sketch => (
          sketch.id === latestPendingSketch.id
            ? {
                ...sketch,
                strokes: [...sketch.strokes, ...localStrokes],
                updatedAt: now,
              }
            : sketch
        )),
        generationError: undefined,
      },
      consumed: true,
      strokesConsumed: strokes,
    };
  }

  return {
    element: {
      ...element,
      sketches: [
        ...element.sketches,
        {
          id: generateId(),
          strokes: localStrokes,
          label: '',
          kind: 'object',
          material: '',
          notes: '',
          createdAt: now,
          updatedAt: now,
          isApplied: false,
        },
      ],
      generationError: undefined,
    },
    consumed: true,
    strokesConsumed: strokes,
  };
}
