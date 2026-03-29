export interface CampaignAssetPreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export interface GeneratedCampaignAsset {
  preset: CampaignAssetPreset;
  dataUrl: string;
}

export const CAMPAIGN_ASSET_PRESETS: CampaignAssetPreset[] = [
  { id: 'reel', label: 'Reel / TikTok', width: 1080, height: 1920 },
  { id: 'story', label: 'Story', width: 1080, height: 1920 },
  { id: 'feed-portrait', label: 'Meta Feed', width: 1080, height: 1350 },
  { id: 'feed-landscape', label: 'Landscape', width: 1200, height: 628 },
  { id: 'leaderboard', label: 'Leaderboard', width: 728, height: 90 },
  { id: 'medium-rect', label: 'Medium Rectangle', width: 300, height: 250 },
];

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = dataUrl;
  if (typeof image.decode === 'function') {
    await image.decode();
    return image;
  }

  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('Failed to load campaign source image'));
  });
  return image;
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number
): void {
  const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
  const drawWidth = img.naturalWidth * scale;
  const drawHeight = img.naturalHeight * scale;
  const offsetX = (width - drawWidth) / 2;
  const offsetY = (height - drawHeight) / 2;
  ctx.drawImage(img, offsetX, offsetY, drawWidth, drawHeight);
}

async function generateCampaignAsset(
  image: HTMLImageElement,
  preset: CampaignAssetPreset
): Promise<GeneratedCampaignAsset> {
  const canvas = createCanvas(preset.width, preset.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create campaign asset canvas');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, preset.width, preset.height);

  drawCover(ctx, image, preset.width, preset.height);

  return {
    preset,
    dataUrl: canvas.toDataURL('image/jpeg', 0.92),
  };
}

export async function generateCampaignAssets(
  sourceImageDataUrl: string,
  presets: CampaignAssetPreset[] = CAMPAIGN_ASSET_PRESETS
): Promise<GeneratedCampaignAsset[]> {
  const image = await loadImage(sourceImageDataUrl);
  return Promise.all(presets.map(preset => generateCampaignAsset(image, preset)));
}
