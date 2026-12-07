// Pictures from Venice.ai: portraits of characters, pictures of places, and a few moments a day drawn from them.
// Venice only ever receives the picture prompts below (the world's art style, how people and places look, and
// the moment's scene), never minds, secrets or the story. API: https://docs.venice.ai (image generate, multi-edit).
import { Buffer } from 'node:buffer';

/**
 * Portraits and places: Seedream V5 Pro, $0.06 a picture at 1K. "Anonymized": its maker may keep the prompt,
 * without knowing who sent it. VENICE_IMAGE_MODEL changes it.
 */
export const DEFAULT_IMAGE_MODEL = 'seedream-v5-pro';
/** Moments: Seedream V5 Pro Edit, $0.06 plus $0.00345 per extra reference, anonymized. VENICE_EDIT_MODEL. */
export const DEFAULT_EDIT_MODEL = 'seedream-v5-pro-edit';
/** Reference pictures a moment may use: the place, then up to 4 people. */
const MAX_REFERENCES = 5;
/** What Venice takes when a model's own limit isn't published: asked for again with these when 5 are refused. */
const SAFE_REFERENCES = 3;

/**
 * The look of every picture, in every world (owner's call): a dark noir comic for grown-up readers. It replaces
 * the art style in a world's bible. Worded without "adult", which picture models read as a request for nudity.
 */
export const HOUSE_STYLE =
  'Dark noir comic art for grown-up readers, like a graphic novel panel: heavy black inks, deep shadows and hard light, strong contrast, a muted palette with one accent colour, gritty and cinematic.';

/** Dollars per picture at 1K (and per extra reference for edits), from docs.venice.ai/models/image (December 2026). */
export const PICTURE_PRICES = {
  'seedream-v5-pro': { each: 0.06 },
  'seedream-v5-pro-edit': { each: 0.06, extra: 0.00345 },
  'seedream-v5-5': { each: 0.0255 },
  'seedream-v5-5-edit': { each: 0.0255, extra: 0.0102 },
  chroma: { each: 0.01 },
  'z-image-turbo': { each: 0.01 },
  'venice-sd35': { each: 0.01 },
  'flux-3-1-image-fast': { each: 0.02 },
  'qwen-image-2-1-turbo': { each: 0.02 },
  'krea-2-turbo': { each: 0.04 },
  'krea-3': { each: 0.07 },
  'grok-imagine-edit': { each: 0.03, extra: 0.0023 },
  'flux-3-1-image-fast-edit': { each: 0.02, extra: 0 },
  'krea-3-edit': { each: 0.07, extra: 0.025 },
};
/** What one picture costs; unknown models count high, to stay inside the budget. */
export const pictureCost = (model, references = 1) => {
  const p = PICTURE_PRICES[model] ?? { each: 0.1, extra: 0.01 };
  return p.each + Math.max(0, references - 1) * (p.extra ?? 0);
};

/** Pictures drawn at once: Venice takes a while, and a Worker may keep only 6 connections open. */
export const PARALLEL_PICTURES = 4;

// Width and height work for every generation model: models with fixed aspect ratios pick the nearest one, and a
// long edge up to 1536 stays in the 1K price tier.
const SIZES = { portrait: { width: 1024, height: 1024 }, place: { width: 1280, height: 720 }, moment: { width: 1280, height: 720 } };

/** What a world wants painted from the start: a portrait per character and a picture per place. */
export function picturesWanted(bible) {
  return [
    ...bible.characters.map((c) => ({ kind: 'portrait', subject: c.name })),
    ...bible.places.map((p) => ({ kind: 'place', subject: p.name })),
  ];
}

const styleOf = (bible) => HOUSE_STYLE || bible.artStyle || 'Painterly illustration, soft natural light, muted colours.';
/** Comic styles tempt models into drawing a whole page. */
const ONE_PICTURE = 'One single picture, not a page of panels. No text, no lettering';
const lookOf = (bible, name) => {
  const c = bible.characters.find((x) => x.name === name);
  return c ? `${c.name}, ${c.role}: ${c.looks || c.personality}` : name;
};

/** The prompt Venice gets for a portrait or a place: the world's art style and how the subject looks. */
export function picturePrompt(bible, { kind, subject }) {
  if (kind === 'portrait') {
    return `${styleOf(bible)}\n\nPortrait of ${lookOf(bible, subject)}\nHead and shoulders, looking at the viewer, simple background. ${ONE_PICTURE}.`;
  }
  const p = bible.places.find((x) => x.name === subject);
  return `${styleOf(bible)}\n\n${p.name}, in ${bible.setting}\n${p.description}\nA wide view of the place, no people in focus. ${ONE_PICTURE}.`;
}

/**
 * The prompt for a moment. `references` says what each input picture is, in order, so the model keeps faces
 * and the place as they are.
 */
export function momentPrompt(bible, moment, references = []) {
  const refs = references.length
    ? `\n\nInput pictures, in order: ${references.map((r, i) => `${i + 1}. ${r.label}`).join('; ')}. Keep each person's face, hair and clothes as in their portrait, and the place as in its picture.`
    : '';
  const people = moment.people.length ? `\nIn the picture: ${moment.people.map((n) => lookOf(bible, n)).join('; ')}.` : '';
  return `${styleOf(bible)}\n\nA scene${moment.place ? ` at ${moment.place}` : ''}: ${moment.scene}${people}${refs}\nOne coherent illustration, 16:9. ${ONE_PICTURE}, no speech bubbles.`;
}

/** Sends one request to Venice and reads the picture that comes back. Never throws. */
async function draw({ apiKey, baseURL = 'https://api.venice.ai/api/v1' }, path, body, record) {
  const started = Date.now();
  try {
    const response = await fetch(`${baseURL}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    record.ms = Date.now() - started;
    record.status = response.status;
    if (!response.ok) {
      const text = await response.text();
      let message = text.slice(0, 300);
      try {
        message = JSON.parse(text).error ?? message;
      } catch {
        // Not JSON: keep the text.
      }
      record.error = `Venice error ${response.status}: ${typeof message === 'string' ? message : JSON.stringify(message)}`;
      return null;
    }
    record.costUsd = record.price;
    if (response.headers.get('x-venice-is-content-violation') === 'true') {
      record.status = 'content';
      record.error = 'Venice flagged the picture under its content policy';
      return null;
    }
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!['image/webp', 'image/png', 'image/jpeg'].includes(mime)) {
      record.error = `Venice sent ${mime || 'no content type'}, not an image`;
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    record.reply = { mime, size: bytes.length, blurred: response.headers.get('x-venice-is-blurred') === 'true' };
    return { mime, bytes };
  } catch (error) {
    record.ms = Date.now() - started;
    record.error = `Venice unreachable: ${error?.message ?? error}`;
    return null;
  } finally {
    delete record.price;
  }
}

/**
 * Why a picture failed, to know whether to try again: 'declined' (Venice won't draw this subject, e.g. its
 * content rules: final until an admin asks again), 'account' (key or balance: nothing can be drawn until fixed)
 * or 'passing' (busy, down or unreachable: try again later).
 */
export function failureOf(record) {
  const s = record.status;
  if (s === 'content') return 'declined';
  if (!s || s === 408 || s === 429 || s >= 500) return 'passing';
  if (s === 401 || s === 402 || s === 403) return 'account';
  return 'declined';
}

/** Draws a portrait or a place. Gives a record for the flight recorder and, on success, the picture. */
export async function paint(venice, bible, want) {
  const model = venice.model ?? DEFAULT_IMAGE_MODEL;
  const prompt = picturePrompt(bible, want);
  const record = { purpose: `${want.kind} of ${want.subject}`, model, request: { prompt }, price: pictureCost(model) };
  const body = { model, prompt, ...SIZES[want.kind], format: 'webp', return_binary: true, hide_watermark: true, safe_mode: true };
  const image = await draw(venice, '/image/generate', body, record);
  return { record, picture: image ? { ...want, model, prompt, ...image } : undefined };
}

/**
 * Draws a moment. With reference pictures (the place's, then the people's portraits) it's an edit that keeps
 * faces and places the same; without any, a plain picture from the prompt.
 * `references`: [{ label, mime, bytes }].
 */
export async function paintMoment(venice, bible, moment, references = [], subject = 'a moment') {
  const attempt = async (refs) => {
    const model = refs.length ? (venice.editModel ?? DEFAULT_EDIT_MODEL) : (venice.model ?? DEFAULT_IMAGE_MODEL);
    const prompt = momentPrompt(bible, moment, refs);
    const record = { purpose: `moment: ${subject}`, model, request: { prompt, references: refs.map((r) => r.label) }, price: pictureCost(model, refs.length) };
    const body = refs.length
      ? {
          modelId: model,
          prompt,
          images: refs.map((r) => `data:${r.mime};base64,${Buffer.from(r.bytes).toString('base64')}`),
          aspect_ratio: '16:9',
          output_format: 'webp',
          safe_mode: true,
        }
      : { model, prompt, ...SIZES.moment, format: 'webp', return_binary: true, hide_watermark: true, safe_mode: true };
    const image = await draw(venice, refs.length ? '/image/multi-edit' : '/image/generate', body, record);
    return { record, picture: image ? { kind: 'moment', subject, model, prompt, ...image } : undefined };
  };
  const refs = references.slice(0, MAX_REFERENCES);
  const first = await attempt(refs);
  // A refused request (400: nothing drawn, nothing charged) may mean too many input pictures for this model.
  if (first.picture || first.record.status !== 400 || refs.length <= SAFE_REFERENCES) return first;
  return attempt(refs.slice(0, SAFE_REFERENCES));
}
