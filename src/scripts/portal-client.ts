import { assetName, type Asset } from '../lib/mod-submission';

const path = '/api/mods/';
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export function button(label: string, onClick: () => void) {
  const node = element('button', label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export type Perform = (operation: () => Promise<string>) => Promise<void>;

export async function api<T = unknown>(action: string, data?: object, signal?: AbortSignal): Promise<T> {
  const file = data instanceof File;
  const response = await fetch(path + action, {
    method: file ? 'PUT' : data ? 'POST' : 'GET', redirect: 'error', signal,
    headers: { 'X-Mod-Portal': '1', 'Content-Type': file ? 'application/octet-stream' : 'application/json' },
    body: file ? data : data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Request failed.');
  return result;
}

export async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

export function download(ref: string, index: number, asset: Asset) {
  const link = button(index ? 'Screenshot ' + index : 'Download checked JAR', async () => {
    link.disabled = true;
    try {
      const response = await fetch(path + 'files/' + ref + '/' + index, { redirect: 'error' });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (blob.size !== asset.size || await digest(await blob.arrayBuffer()) !== asset.sha256) throw new Error();
      const url = URL.createObjectURL(new Blob([blob], { type: index ? 'image/png' : 'application/octet-stream' }));
      if (index) {
        const image = element('img');
        image.alt = 'Submitted screenshot ' + index;
        image.src = url;
        try {
          await image.decode();
          link.replaceWith(image);
        } finally {
          URL.revokeObjectURL(url);
        }
      } else {
        const a = element('a');
        a.href = url;
        a.download = asset.sha256 + '.jar';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch {
      link.textContent = 'File unavailable. Retry ' + assetName(index);
    } finally {
      link.disabled = false;
    }
  });
  return link;
}
