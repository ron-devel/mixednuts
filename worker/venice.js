// Pictures from Venice.ai: portraits of characters and pictures of places, drawn in one art style per world.
// Venice only ever receives the picture prompt below (the world's art style and how a person or place looks),
// never minds, secrets or the story. API: POST https://api.venice.ai/api/v1/image/generate (docs.venice.ai).

/** Krea 2 Turbo: $0.04 a picture at 1K, "private" (Venice keeps nothing). Change with VENICE_IMAGE_MODEL. */
export const DEFAULT_IMAGE_MODEL = 'krea-2-turbo';

/** Dollars per picture at 1K, from docs.venice.ai/models/image (December 2026). Unknown models count high. */
export const PICTURE_PRICES = {
  'krea-2-turbo': 0.04,
  'krea-3': 0.07,
  'z-image-turbo': 0.01,
  chroma: 0.01,
  'venice-sd35': 0.01,
  'flux-3-1-image-fast': 0.02,
  'flux-3-1-image': 0.04,
  'qwen-image-2-1-turbo': 0.02,
  'seedream-v5-5': 0.0255,
};
export const pictureCost = (model) => PICTURE_PRICES[model] ?? 0.1;

/** Pictures drawn at once: Venice is slow-ish, and a Worker may keep only 6 connections open. */
export const PARALLEL_PICTURES = 4;

// Width and height work for every model: models with fixed aspect ratios pick the nearest one.
const SIZES = { portrait: { width: 1024, height: 1024 }, place: { width: 1280, height: 720 } };

/** What a world wants painted: a portrait per character and a picture per place. */
export function picturesWanted(bible) {
  return [
    ...bible.characters.map((c) => ({ kind: 'portrait', subject: c.name })),
    ...bible.places.map((p) => ({ kind: 'place', subject: p.name })),
  ];
}

/** The prompt Venice gets: the world's art style and how the subject looks, nothing else. */
export function picturePrompt(bible, { kind, subject }) {
  const style = bible.artStyle || 'Painterly illustration, soft natural light, muted colours.';
  if (kind === 'portrait') {
    const c = bible.characters.find((x) => x.name === subject);
    return `${style}\n\nPortrait of ${c.name}, ${c.role}. ${c.looks || c.personality}\nHead and shoulders, looking at the viewer, simple background. No text, no lettering.`;
  }
  const p = bible.places.find((x) => x.name === subject);
  return `${style}\n\n${p.name}, in ${bible.setting}\n${p.description}\nA wide view of the place, no people in focus. No text, no lettering.`;
}

/**
 * Draws one picture. Gives a record for the flight recorder and, on success, the image bytes and type.
 * Never throws.
 */
export async function paint({ apiKey, baseURL = 'https://api.venice.ai/api/v1', model = DEFAULT_IMAGE_MODEL }, bible, want) {
  const prompt = picturePrompt(bible, want);
  const record = { purpose: `${want.kind} of ${want.subject}`, model, request: { prompt } };
  const started = Date.now();
  try {
    const response = await fetch(`${baseURL}/image/generate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        ...SIZES[want.kind],
        format: 'webp',
        return_binary: true,
        hide_watermark: true,
        safe_mode: true, // the site is public: adult content comes back blurred
      }),
    });
    record.ms = Date.now() - started;
    if (!response.ok) {
      const text = await response.text();
      let message = text.slice(0, 300);
      try {
        message = JSON.parse(text).error ?? message;
      } catch {
        // Not JSON: keep the text.
      }
      record.error = `Venice error ${response.status}: ${typeof message === 'string' ? message : JSON.stringify(message)}`;
      return { record };
    }
    record.costUsd = pictureCost(model);
    if (response.headers.get('x-venice-is-content-violation') === 'true') {
      record.error = 'Venice flagged the picture under its content policy';
      return { record };
    }
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!['image/webp', 'image/png', 'image/jpeg'].includes(mime)) {
      record.error = `Venice sent ${mime || 'no content type'}, not an image`;
      return { record };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    record.reply = { mime, size: bytes.length, blurred: response.headers.get('x-venice-is-blurred') === 'true' };
    return { record, picture: { ...want, model, prompt, mime, bytes } };
  } catch (error) {
    record.ms = Date.now() - started;
    record.error = `Venice unreachable: ${error?.message ?? error}`;
    return { record };
  }
}
