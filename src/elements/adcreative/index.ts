import type { Offset } from '../../types/primitives';
import type { ElementPlugin, HandleDescriptor, HandleDragPhase } from '../registry/ElementPlugin';
import { registerPlugin } from '../registry/ElementRegistry';
import { registerPaletteEntry } from '../../palette/PaletteRegistry';
import { pickImage } from '../image/imageLoader';
import { createAdCreativeElement, type AdCreativeElement } from './types';
import { render, getBounds } from './renderer';
import { acceptInk, isInterestedIn } from './interaction';
import { AdCreativeIcon } from './icon';

const HANDLE_SIZE = 8;

const adCreativePlugin: ElementPlugin<AdCreativeElement> = {
  elementType: 'adCreative',
  name: 'AdCreative',
  triesEagerInteractions: true,

  render,
  getBounds,
  isInterestedIn,
  acceptInk,

  getHandles(element: AdCreativeElement): HandleDescriptor[] {
    const tx = element.transform.values[6];
    const ty = element.transform.values[7];
    return [
      {
        id: 'topLeft',
        position: { x: tx, y: ty },
        appearance: { shape: 'square', size: HANDLE_SIZE, fillColor: '#0f766e', strokeColor: '#fff' },
        cursor: 'nwse-resize',
      },
      {
        id: 'topRight',
        position: { x: tx + element.displayWidth, y: ty },
        appearance: { shape: 'square', size: HANDLE_SIZE, fillColor: '#0f766e', strokeColor: '#fff' },
        cursor: 'nesw-resize',
      },
      {
        id: 'bottomLeft',
        position: { x: tx, y: ty + element.displayHeight },
        appearance: { shape: 'square', size: HANDLE_SIZE, fillColor: '#0f766e', strokeColor: '#fff' },
        cursor: 'nesw-resize',
      },
      {
        id: 'bottomRight',
        position: { x: tx + element.displayWidth, y: ty + element.displayHeight },
        appearance: { shape: 'square', size: HANDLE_SIZE, fillColor: '#0f766e', strokeColor: '#fff' },
        cursor: 'nwse-resize',
      },
    ];
  },

  onHandleDrag(
    element: AdCreativeElement,
    handleId: string,
    phase: HandleDragPhase,
    canvasPoint: Offset
  ): AdCreativeElement {
    if (phase === 'start') return element;

    const tx = element.transform.values[6];
    const ty = element.transform.values[7];

    let newWidth: number;
    let newHeight: number;
    let newTx = tx;
    let newTy = ty;

    switch (handleId) {
      case 'bottomRight':
        newWidth = Math.max(80, canvasPoint.x - tx);
        newHeight = Math.max(80, canvasPoint.y - ty);
        break;
      case 'bottomLeft':
        newWidth = Math.max(80, tx + element.displayWidth - canvasPoint.x);
        newHeight = Math.max(80, canvasPoint.y - ty);
        newTx = tx + element.displayWidth - newWidth;
        break;
      case 'topRight':
        newWidth = Math.max(80, canvasPoint.x - tx);
        newHeight = Math.max(80, ty + element.displayHeight - canvasPoint.y);
        newTy = ty + element.displayHeight - newHeight;
        break;
      case 'topLeft':
        newWidth = Math.max(80, tx + element.displayWidth - canvasPoint.x);
        newHeight = Math.max(80, ty + element.displayHeight - canvasPoint.y);
        newTx = tx + element.displayWidth - newWidth;
        newTy = ty + element.displayHeight - newHeight;
        break;
      default:
        return element;
    }

    const values = [...element.transform.values] as [number, number, number, number, number, number, number, number, number];
    values[6] = newTx;
    values[7] = newTy;

    return {
      ...element,
      transform: { values },
      displayWidth: newWidth,
      displayHeight: newHeight,
    };
  },
};

registerPlugin(adCreativePlugin);

registerPaletteEntry({
  id: 'adCreative',
  label: 'Ad Creative',
  Icon: AdCreativeIcon,
  category: 'image',
  onSelect: async (bounds, consumeStrokes) => {
    const result = await pickImage('gallery');
    if (!result) return null;

    consumeStrokes();
    return createAdCreativeElement(
      bounds,
      result.dataUrl,
      result.width,
      result.height,
      bounds.right - bounds.left,
      bounds.bottom - bounds.top
    );
  },
});

export { adCreativePlugin };
