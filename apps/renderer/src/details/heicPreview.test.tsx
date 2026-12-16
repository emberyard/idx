import { DETAILS, FILE_ERRORS } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FileView } from './FileView';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';

const ROOT = '/Users/r/site';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const show = (path: string, answer: unknown) => {
  const convert = vi.fn(() => answer);
  const client = createFakeHost({ 'files.convertImage': convert as never });
  renderWithIdx(<FileView root={ROOT} path={`${ROOT}/${path}`} />, { client });
  return convert;
};

describe('ticket 1788: a HEIC picture shows a picture, converted by the host', () => {
  it('asks the host to convert it and shows the PNG it gets back', async () => {
    const convert = show('shots/IMG_1.HEIC', { ok: true, dataUrl: PNG });
    const img = await screen.findByTestId('image-picture');
    expect(img).toHaveAttribute('src', PNG);
    expect(img).toHaveAttribute('data-converted');
    expect(convert).toHaveBeenCalledWith({ root: ROOT, path: 'shots/IMG_1.HEIC' });
  });
  it('says why in one plain sentence, with the open-elsewhere card, when it cannot', async () => {
    show('a.heic', { ok: false, reason: 'failed' });
    expect(await screen.findByTestId('file-no-preview')).toHaveTextContent(FILE_ERRORS.convert.failed);
    expect(screen.queryByTestId('image-picture')).toBeNull();
  });
  it('a plain PNG is never sent to the converter', async () => {
    const convert = show('a.png', { ok: true, dataUrl: PNG });
    await waitFor(() => expect(screen.getByTestId('image-picture')).toHaveAttribute('src', expect.stringContaining('a.png')));
    expect(convert).not.toHaveBeenCalled();
  });
  it('a PDF card has one button that names the app kind, not a viewer the app does not have', async () => {
    show('doc.pdf', { ok: false, reason: 'unsupported' });
    expect(await screen.findByTestId('open-default')).toHaveTextContent(DETAILS.file.copy.openPdf);
  });
});
