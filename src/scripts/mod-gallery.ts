import { catalogueRoot, filterPacks, games, getPreview, kinds, loadGallery, type Filters, type Pack } from '../lib/mod-catalogue';
import { formatNewsDate } from '../lib/news-date';
import { digestPattern } from '../lib/mod-submission';
import { api } from './portal-client';

// Apply a removal-only filter after signature verification. A stale signed
// catalogue can still contain a release the admin just hid or withdrew.
export async function visiblePacks(packs: Pack[], portal: boolean) {
  if (!portal || !packs.length) return packs;
  const { omitted } = await api<{ omitted: string[] }>('omissions',
    { digests: packs.map(pack => pack.sha256) }, AbortSignal.timeout(12000));
  if (!Array.isArray(omitted) || !omitted.every(d => typeof d === 'string' && digestPattern.test(d)))
    throw new Error('Invalid visibility response.');
  const blocked = new Set(omitted);
  return packs.filter(pack => !blocked.has(pack.sha256));
}

function addPreviews(container: HTMLElement, pack: Pack, root: URL) {
  if (!pack.screenshots.length) return;
  const viewer = document.createElement('div');
  viewer.setAttribute('aria-live', 'polite');
  const buttons = pack.screenshots.map((shot, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = pack.screenshots.length === 1 ? 'View screenshot' : 'View ' + (index + 1);
    button.setAttribute('aria-label', 'View screenshot ' + (index + 1) + ' of ' + pack.name);
    button.addEventListener('click', async () => {
      buttons.forEach(b => { b.disabled = true; });
      viewer.textContent = 'Loading screenshot…';
      try {
        const blob = await getPreview(root, shot);
        if (!container.isConnected) return;
        const img = new Image(shot.width, shot.height);
        img.alt = pack.name + ', screenshot ' + (index + 1);
        img.src = URL.createObjectURL(blob);
        try {
          await img.decode();
          viewer.replaceChildren(img);
        } finally {
          URL.revokeObjectURL(img.src);
        }
      } catch {
        viewer.textContent = 'Screenshot unavailable. Try again later.';
      } finally {
        buttons.forEach(b => { b.disabled = false; });
      }
    });
    return button;
  });
  container.append(...buttons, viewer);
}

export async function mountGallery(node: HTMLElement) {
  const status = node.querySelector<HTMLElement>('[role="status"]')!;
  const form = node.querySelector('form')!;
  const template = node.querySelector('template')!;
  const results = node.querySelector<HTMLElement>('.results')!;
  const more = node.querySelector<HTMLButtonElement>('.more')!;
  try {
    const root = catalogueRoot(node.dataset.url!);
    const { gallery, offline } = await loadGallery(root, node.dataset.pin!, localStorage);
    let packs: Pack[];
    try {
      packs = await visiblePacks(gallery.packs, node.dataset.moderated === 'on');
    } catch {
      status.textContent = 'We couldn’t check which releases are visible. Try again later.';
      return;
    }
    const card = (pack: Pack) => {
      const content = template.content.cloneNode(true) as DocumentFragment;
      const field = (selector: string) => content.querySelector<HTMLElement>(selector)!;
      // A signed author's text is still untrusted markup.
      field('.tag').textContent = kinds[pack.kind];
      field('.featured').hidden = !pack.featured;
      field('h2').textContent = pack.name;
      field('.byline').textContent = 'By ' + pack.authors.join(', ') + ' · v' + pack.version;
      field('.description').textContent = pack.description;
      field('.notes').textContent = pack.notes;
      field('time').textContent = formatNewsDate(new Date(pack.added));
      field('time').setAttribute('datetime', pack.added);
      field('code').textContent = pack.id;
      field('.api').textContent = pack.engineApiRange;
      field('.licence').textContent = pack.licence;
      field('.game').textContent = games[pack.baseGame];
      field('.size').textContent = pack.size >= 1024 ** 2
        ? (pack.size / 1024 ** 2).toFixed(1) + ' MiB' : Math.ceil(pack.size / 1024) + ' KiB';
      const report = content.querySelector<HTMLAnchorElement>('.report');
      if (report) report.href = '/mods/submit/?report=' + pack.sha256;
      addPreviews(field('.previews'), pack, root);
      return content;
    };
    let matches: Pack[] = [];
    let shown = 0;
    function next() {
      const batch = matches.slice(shown, shown + 12);
      results.append(...batch.map(card));
      shown += batch.length;
      more.hidden = shown === matches.length;
      const summary = !packs.length ? 'No packs are available right now.'
        : matches.length ? 'Showing ' + shown + ' of ' + matches.length + (matches.length === 1 ? ' pack' : ' packs')
          : 'No matches. Try another keyword or reset the filters.';
      status.textContent = (offline ? 'Showing a saved catalogue. ' : '') + summary;
    }
    function update() {
      const data = new FormData(form);
      matches = filterPacks(packs, {
        search: String(data.get('search')), game: String(data.get('game')),
        kind: String(data.get('kind')), order: data.get('order') as Filters['order'],
      });
      results.replaceChildren();
      shown = 0;
      next();
    }
    form.hidden = packs.length === 0;
    form.addEventListener('submit', event => event.preventDefault());
    form.addEventListener('input', update);
    form.addEventListener('reset', () => queueMicrotask(update));
    more.addEventListener('click', next);
    update();
  } catch {
    status.textContent = 'We couldn’t verify the catalogue. Try again later or open Discover in the engine.';
  }
}
