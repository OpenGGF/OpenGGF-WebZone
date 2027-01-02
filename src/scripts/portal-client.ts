import { javaAssetName } from '../lib/java-submission';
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

/** A submission arrived. Shown as a big green panel, unlike other notices. */
export interface Sent { title: string; lines: string[] }
export type Perform = (operation: () => Promise<string | Sent>) => Promise<void>;

/** The server understood the request and said no. */
export class Refused extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export async function api<T = unknown>(action: string, data?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path + action, {
    method: data ? 'POST' : 'GET', redirect: 'error', signal,
    headers: { 'X-Mod-Portal': '1', 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Refused(result.error ?? 'Request failed.', response.status);
  return result;
}

export class Dropped extends Error {}

// fetch() can't report how much of an upload has gone.
export function upload(action: string, file: Blob, onProgress: (sent: number) => void) {
  return new Promise<void>((done, fail) => {
    const request = new XMLHttpRequest();
    request.open('PUT', path + action);
    request.setRequestHeader('X-Mod-Portal', '1');
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.responseType = 'json';
    request.upload.onprogress = event => onProgress(event.loaded);
    request.onerror = request.ontimeout = () => fail(new Dropped('The connection dropped during the upload. Your answers are still here, so try again.'));
    request.onload = () => request.status === 200 ? done() : fail(new Error(request.response?.error ?? 'The upload didn’t work. Try again.'));
    request.send(file);
  });
}

export async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

export function download(ref: string, index: number, asset: Asset, java = false, folder = 'files') {
  const name = java ? javaAssetName(index) : assetName(index);
  const image = name.endsWith('.png');
  const label = folder === 'originals' ? 'Download what they sent' : image ? 'Screenshot ' + name.slice(0, -4) : !java ? 'Download checked JAR'
    : index ? 'Download source' : 'Download submitted JAR';
  const link = button(label, async () => {
    link.disabled = true;
    try {
      const response = await fetch(path + (java ? 'java/' : '') + (folder === 'files' ? 'files/' + ref + '/' + index : folder + '/' + ref), { redirect: 'error' });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (blob.size !== asset.size || await digest(await blob.arrayBuffer()) !== asset.sha256) throw new Error();
      const url = URL.createObjectURL(new Blob([blob], { type: image ? 'image/png' : 'application/octet-stream' }));
      if (image) {
        const picture = element('img');
        picture.alt = 'Submitted screenshot ' + name.slice(0, -4);
        picture.src = url;
        try {
          await picture.decode();
          link.replaceWith(picture);
        } finally {
          URL.revokeObjectURL(url);
        }
      } else {
        const a = element('a');
        a.href = url;
        a.download = asset.sha256 + name.slice(name.lastIndexOf('.'));
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch {
      link.textContent = 'File unavailable. Retry ' + name;
    } finally {
      link.disabled = false;
    }
  });
  return link;
}
