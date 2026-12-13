// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UploadBox } from './upload-box';

const DOC = {
  id: 'u1',
  name: 'pliego.pdf',
  extension: 'pdf',
  sizeBytes: 5,
  uploadedAt: null,
  url: null,
  source: 'upload',
  status: 'parsed',
};
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const setup = () => {
  const onUploaded = vi.fn();
  render(
    <UploadBox processId="CO1.REQ.1" clientId="c-1" onUploaded={onUploaded} />,
  );
  const input = screen.getByLabelText(/Subir PDF/i) as HTMLInputElement;
  return { onUploaded, input };
};
const pdf = (size = 5) => {
  const f = new File(['%PDF-'], 'pliego.pdf', { type: 'application/pdf' });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

describe('UploadBox', () => {
  it('says SECOP blocked the download, once, when told so', () => {
    render(
      <UploadBox
        processId="CO1.REQ.1"
        clientId="c-1"
        onUploaded={vi.fn()}
        blocked
      />,
    );
    expect(screen.getAllByText(/SECOP está bloqueando/)).toHaveLength(1);
    expect(screen.getByText(/máximo 20 MB/)).toBeTruthy();
    expect(screen.queryByText(/No pudimos leer el pliego/)).toBeNull();
  });

  it('rejects a non-PDF without uploading', async () => {
    const { input } = setup();
    await userEvent.upload(
      input,
      new File(['x'], 'a.docx', { type: 'application/msword' }),
      { applyAccept: false },
    );
    expect((await screen.findByRole('alert')).textContent).toMatch(/PDF/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a file over 20 MB without uploading', async () => {
    const { input } = setup();
    await userEvent.upload(input, pdf(20 * 1024 * 1024 + 1));
    expect((await screen.findByRole('alert')).textContent).toMatch(/20 MB/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the file with the client id and reports the new document', async () => {
    fetchMock.mockResolvedValue(Response.json(DOC, { status: 201 }));
    const { input, onUploaded } = setup();
    await userEvent.upload(input, pdf());
    await waitFor(() => expect(onUploaded).toHaveBeenCalledWith(DOC));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/processes/CO1.REQ.1/documents?clientId=c-1');
    expect(init.method).toBe('POST');
    expect((init.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it("shows the API's message when the upload fails", async () => {
    const message =
      'Alcanzaste el límite de 10 archivos por día desde tu conexión';
    fetchMock.mockResolvedValue(Response.json({ message }, { status: 429 }));
    const { input, onUploaded } = setup();
    await userEvent.upload(input, pdf());
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(onUploaded).not.toHaveBeenCalled();
  });

  it('has a visible label for the file input', () => {
    const { input } = setup();
    expect(input.labels?.[0]?.className ?? '').not.toContain('sr-only');
    expect(screen.getByText('Subir PDF').className).not.toContain('sr-only');
  });
});
