import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function loadEnvFile(filename) {
  const filePath = path.join(PROJECT_ROOT, filename);
  if (!fs.existsSync(filePath)) return;

  const contents = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const separatorIndex = line.indexOf('=');
    if (separatorIndex <= 0) continue;

    const key = line.slice(0, separatorIndex).trim();
    if (!key || process.env[key] !== undefined) continue;

    let value = line.slice(separatorIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

loadEnvFile('.env');
loadEnvFile('.env.local');

const PORT = Number(process.env.INK_AD_EDIT_SERVER_PORT || 8787);
const OPENAI_API_KEY = process.env.INK_OPENAI_API_KEY || process.env.OPENAI_API_KEY || '';
const OPENROUTER_API_KEY = process.env.INK_OPENROUTER_API_KEY || '';
const OPENROUTER_SITE_URL = process.env.INK_OPENROUTER_SITE_URL || 'http://localhost:5173';
const OPENROUTER_SITE_NAME = process.env.INK_OPENROUTER_SITE_NAME || 'Ink Playground';
const OPENAI_MODEL = process.env.INK_OPENAI_IMAGE_MODEL || 'gpt-5';
const OPENROUTER_FLUX_MODEL = process.env.INK_OPENROUTER_FLUX_MODEL || 'black-forest-labs/flux.2-flex';

function log(message, data) {
  if (data !== undefined) {
    console.log(`[ad-edit] ${message}`, data);
    return;
  }
  console.log(`[ad-edit] ${message}`);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS, GET',
  });
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

async function blobToDataUrl(blob) {
  const buffer = Buffer.from(await blob.arrayBuffer());
  return `data:${blob.type || 'image/png'};base64,${buffer.toString('base64')}`;
}

async function fetchImageAsDataUrl(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch generated image (${response.status})`);
  }
  const blob = await response.blob();
  return blobToDataUrl(blob);
}

async function callOpenAiAdapter({
  sourceImageDataUrl,
  sourceCropDataUrl,
  maskDataUrl,
  prompt,
  model,
  pipeline,
  cropBox,
}) {
  if (!OPENAI_API_KEY) {
    throw new Error('OpenAI API key is not configured');
  }

  const startedAt = Date.now();
  const workingImageDataUrl = sourceCropDataUrl || sourceImageDataUrl;

  log('Calling OpenAI adapter', {
    model: model || OPENAI_MODEL,
    hasMask: !!maskDataUrl,
    hasCrop: !!sourceCropDataUrl,
    pipeline: pipeline || 'full-frame-edit',
    promptLength: prompt?.length ?? 0,
    sourceSize: workingImageDataUrl.length,
  });

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: model || OPENAI_MODEL,
      input: [
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: [
                prompt,
                pipeline === 'roi-local-edit'
                  ? 'The first image is a cropped region from the original ad.'
                  : 'The first image is the original ad.',
                maskDataUrl
                  ? 'The second image is a sketch mask showing where the edit should happen. Edit only that region and preserve the rest.'
                  : 'Edit the provided image while preserving the original composition.',
              ].join(' '),
            },
            {
              type: 'input_image',
              image_url: workingImageDataUrl,
            },
            ...(maskDataUrl
              ? [{
                  type: 'input_image',
                  image_url: maskDataUrl,
                }]
              : []),
          ],
        },
      ],
      tools: [
        {
          type: 'image_generation',
          action: 'edit',
          quality: 'medium',
        },
      ],
    }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.error?.message || payload?.error || `OpenAI edit failed (${response.status})`;
    throw new Error(message);
  }

  const imageCall = payload?.output?.find(output => output.type === 'image_generation_call');
  const b64 = imageCall?.result;
  if (!b64) {
    throw new Error('OpenAI returned no image data');
  }

  log('OpenAI adapter completed', {
    model: imageCall?.model || model || OPENAI_MODEL,
    durationMs: Date.now() - startedAt,
    resultLength: b64.length,
  });

  return {
    imageDataUrl: `data:image/png;base64,${b64}`,
    provider: 'openai',
    model: imageCall?.model || model || OPENAI_MODEL,
    pipeline: pipeline || 'full-frame-edit',
    cropBox,
  };
}

async function callOpenRouterAdapter({
  sourceImageDataUrl,
  sourceCropDataUrl,
  maskDataUrl,
  prompt,
  model,
  pipeline,
  cropBox,
}) {
  if (!OPENROUTER_API_KEY) {
    throw new Error('OpenRouter API key is not configured');
  }

  const startedAt = Date.now();
  const workingImageDataUrl = sourceCropDataUrl || sourceImageDataUrl;
  const targetModel = model || OPENROUTER_FLUX_MODEL;

  log('Calling OpenRouter adapter', {
    model: targetModel,
    hasMask: !!maskDataUrl,
    hasCrop: !!sourceCropDataUrl,
    pipeline: pipeline || 'full-frame-edit',
    promptLength: prompt?.length ?? 0,
    sourceSize: workingImageDataUrl.length,
  });

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': OPENROUTER_SITE_URL,
      'X-Title': OPENROUTER_SITE_NAME,
    },
    body: JSON.stringify({
      model: targetModel,
      modalities: ['image'],
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: [
                prompt,
                pipeline === 'roi-local-edit'
                  ? 'The first image is a cropped region from a larger ad.'
                  : 'The first image is the full ad image.',
                maskDataUrl
                  ? 'The second image is a sketch mask. Only edit inside the masked region and preserve the visible crop around it.'
                  : 'Preserve the original composition outside the requested edit area.',
              ].join(' '),
            },
            {
              type: 'image_url',
              image_url: {
                url: workingImageDataUrl,
              },
            },
            ...(maskDataUrl ? [{
              type: 'image_url',
              image_url: {
                url: maskDataUrl,
              },
            }] : []),
          ],
        },
      ],
    }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.error?.message || payload?.detail || payload?.error || `OpenRouter edit failed (${response.status})`;
    throw new Error(message);
  }

  const image = payload?.choices?.[0]?.message?.images?.[0];
  const imageDataUrl = image?.image_url?.url || image?.image_url || image?.url;
  if (!imageDataUrl) {
    throw new Error('OpenRouter returned no image data');
  }

  log('OpenRouter adapter completed', {
    model: targetModel,
    durationMs: Date.now() - startedAt,
    resultLength: imageDataUrl.length,
  });

  return {
    imageDataUrl,
    provider: 'openrouter',
    model: targetModel,
    pipeline: pipeline || 'full-frame-edit',
    cropBox,
  };
}

async function handleAdEdit(req, res) {
  const startedAt = Date.now();
  const parseStartedAt = Date.now();
  const body = await parseJsonBody(req);
  const parseDurationMs = Date.now() - parseStartedAt;

  log('Received ad edit request', {
    provider: body?.provider || 'openai',
    hasMask: !!body?.maskDataUrl,
    hasRegion: !!body?.region,
    hasCrop: !!body?.sourceCropDataUrl,
    pipeline: body?.pipeline || 'full-frame-edit',
    promptLength: body?.prompt?.length ?? 0,
    sourceSize: body?.sourceCropDataUrl?.length ?? body?.sourceImageDataUrl?.length ?? 0,
    maskSize: body?.maskDataUrl?.length ?? 0,
    parseDurationMs,
  });

  if ((!body?.sourceImageDataUrl && !body?.sourceCropDataUrl) || !body?.prompt) {
    sendJson(res, 400, { error: 'An image input and prompt are required' });
    return;
  }

  try {
    const provider = body.provider === 'openrouter' ? 'openrouter' : 'openai';
    const result = provider === 'openrouter'
      ? await callOpenRouterAdapter(body)
      : await callOpenAiAdapter(body);

    sendJson(res, 200, {
      ...result,
      latencyMs: Date.now() - startedAt,
    });
    log('Completed ad edit request', {
      provider: result.provider,
      model: result.model,
      latencyMs: Date.now() - startedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown server error';
    log('Ad edit request failed', { message });
    sendJson(res, 500, { error: message });
  }
}

const server = http.createServer(async (req, res) => {
  if (!req.url) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && req.url === '/api/ad-edit') {
    await handleAdEdit(req, res);
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, () => {
  log('Environment loaded', {
    hasOpenAiKey: !!OPENAI_API_KEY,
    hasOpenRouterKey: !!OPENROUTER_API_KEY,
  });
  log(`Ad edit server listening on http://localhost:${PORT}`);
});
