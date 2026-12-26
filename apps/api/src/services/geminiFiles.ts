// A video FILE shared from a phone is handed to the extraction worker through
// the Gemini Files API: the worker has no R2 binding, and Google deletes files
// by itself after 48 hours (the worker removes it sooner, once read).
const UPLOAD_URL = 'https://generativelanguage.googleapis.com/upload/v1beta/files';

/** Upload and return the file's Files API name (`files/<id>`). */
export async function uploadVideoToGemini(apiKey: string, bytes: ArrayBuffer, mimeType: string): Promise<string> {
  const start = await fetch(UPLOAD_URL, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'Content-Type': 'application/json',
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': mimeType,
    },
    body: JSON.stringify({ file: { display_name: 'shared-video' } }),
  });
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!start.ok || !uploadUrl) throw new Error(`Files API start ${start.status}`);
  const done = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Command': 'upload, finalize', 'X-Goog-Upload-Offset': '0' },
    body: bytes,
  });
  if (!done.ok) throw new Error(`Files API upload ${done.status}`);
  const meta = (await done.json()) as { file?: { name?: string } };
  if (!meta.file?.name) throw new Error('Files API returned no file name');
  return meta.file.name;
}
