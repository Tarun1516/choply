// Put a picked photo or recording into a multipart form, on phone and web.
//
// Expo's fetch cannot send React Native's `{ uri, name, type }` parts, and a
// browser only takes real Blobs, so the file is turned into one first. A browser
// hands out blob: and data: addresses; a phone hands out file: and content:.
// (No react-native import: lib/endpoints is loaded by the tests under Node.)

export async function appendFile(form: FormData, field: string, uri: string, name: string): Promise<void> {
  if (/^(blob|data|https?):/i.test(uri)) {
    const blob = await (await fetch(uri)).blob();
    form.append(field, blob, name);
    return;
  }
  const { File } = await import('expo-file-system');
  form.append(field, new File(uri) as unknown as Blob);
}
