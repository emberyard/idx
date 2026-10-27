import { describe, expect, it } from 'vitest';
import { buildUserMessage, mediaTypeFor, UnsupportedImageError } from '../src/images.js';

const id = '00000000-0000-4000-a000-000000000001' as const;
const readFile = async () => Buffer.from('PNGDATA');

describe('images', () => {
  it('sends plain text as string content with our uuid, typed by the person (IDX-689: origin human)', async () => {
    const m = await buildUserMessage({ uuid: id, text: 'hello', imagePaths: [], readFile });
    expect(m).toEqual({ type: 'user', message: { role: 'user', content: 'hello' }, parent_tool_use_id: null, uuid: id, origin: { kind: 'human' } });
  });
  it('attaches images as base64 blocks after the text (streaming-input image shape)', async () => {
    const m = await buildUserMessage({ uuid: id, text: 'see', imagePaths: ['/tmp/Shot.PNG'], readFile });
    expect(m.message.content).toEqual([
      { type: 'text', text: 'see' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from('PNGDATA').toString('base64') } },
    ]);
  });
  it('omits an empty text block when only images are sent', async () => {
    const m = await buildUserMessage({ uuid: id, text: '', imagePaths: ['/tmp/a.jpg'], readFile });
    expect(Array.isArray(m.message.content) && m.message.content.map((b) => b.type)).toEqual(['image']);
  });
  it('rejects unsupported types', () => {
    expect(() => mediaTypeFor('/tmp/a.bmp')).toThrow(UnsupportedImageError);
    expect(mediaTypeFor('/tmp/a.webp')).toBe('image/webp');
  });
});
