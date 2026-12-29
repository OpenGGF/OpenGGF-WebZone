import { catalogueRoot, loadGallery } from '../lib/mod-catalogue';
import { isJava, javaProblem, kindName, maxSource, openLicences, otherLicence, privateSource, type JavaSubmission, type JavaTicket, type PortalDashboard }
  from '../lib/java-submission';
import { mismatch, readContents } from '../lib/mod-manifest';
import { digestPattern, maxPack, maxShot, problem, publication, statuses, validHeader,
  type State, type Submission, type Ticket } from '../lib/mod-submission';
import { api, button, digest, element } from './portal-client';
import { moderation } from './mod-reviews';

function badge(state: State) {
  const tag = element('span', statuses[state]);
  tag.className = 'badge ' + state;
  return tag;
}

function label(item: PortalDashboard['queue'][number]) {
  const date = new Date(item.created * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return date + ' · ' + kindName(item.kind) + ' · #' + item.ref.slice(0, 8);
}

// Browsers refuse a chosen file once it has been rebuilt, moved or renamed.
async function read(file: File, part: Blob = file) {
  try {
    return await part.arrayBuffer();
  } catch {
    throw new Error('Your browser can’t read ' + file.name + ' any more. It was probably rebuilt or moved after you chose it. Choose it again.');
  }
}

async function checkFiles(files: File[], java: boolean) {
  const [jar, ...rest] = files;
  const source = java ? rest[0] : undefined;
  const shots = java ? rest.slice(1) : rest;
  if (!jar?.name.toLowerCase().endsWith('.jar') || jar.size > maxPack ||
      !validHeader(await jar.slice(0, 24).arrayBuffer(), 0)) throw new Error('Select a ggfmod JAR up to 32 MiB.');
  if (java && (!source?.name.toLowerCase().endsWith('.zip') || source.size > maxSource ||
      !validHeader(await source.slice(0, 24).arrayBuffer(), 0))) throw new Error('Select a zip of your source up to 24 MiB.');
  if (shots.length > 3) throw new Error('Choose up to three screenshots.');
  for (const shot of shots) {
    if (shot.size > maxShot || !validHeader(await shot.slice(0, 24).arrayBuffer(), 1))
      throw new Error('Use PNG screenshots up to 640 × 480 and 512 KiB each.');
  }
}

async function send(form: HTMLFormElement, fields: FormData, files: File[]) {
  const java = fields.get('kind') === 'JAVA';
  const lane = java ? 'java/' : '';
  const progress = form.querySelector('.progress')!;
  progress.textContent = 'Checking files…';
  try {
    for (const file of files) await read(file, file.slice(0, 1));
    await checkFiles(files, java);
    const assets = [];
    const contents = [];
    for (const [i, file] of files.entries()) {
      const bytes = await read(file);
      assets.push({ size: file.size, sha256: await digest(bytes) });
      if (!i || (java && i === 1)) contents.push(await readContents(bytes, i === 1));
    }
    const data: object = { ...Object.fromEntries(fields), files: assets,
      ...(java ? { games: fields.getAll('games'), repository: fields.get('repository') || null } : {}) };
    const error = java ? javaProblem(data as JavaSubmission) : problem(data as Submission);
    const different = mismatch({ mod: String(fields.get('mod')), version: String(fields.get('version')),
      games: fields.getAll('games').map(String), java }, contents[0], contents[1]);
    if (different || error) throw new Error(different || error);
    const { ref } = await api<{ ref: string }>(lane + 'submissions', { ...data, rights: fields.has('rights') });
    for (const [i, file] of files.entries()) {
      progress.textContent = 'Uploading file ' + (i + 1) + ' of ' + files.length + '…';
      await api(lane + 'files/' + ref + '/' + i, file);
    }
    form.reset();
    return 'Submitted #' + ref.slice(0, 8) + '. The ' + (java ? 'mod' : 'pack') + ' will be checked before review.';
  } finally {
    progress.textContent = '';
  }
}

export function mountPortal(root: HTMLElement) {
  const field = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const status = field('[role=status]');
  const moderator = field<HTMLButtonElement>('#moderate');
  const creator = field('#creator');
  const review = field('#moderation');
  const report = field<HTMLFormElement>('#report');
  const form = field<HTMLFormElement>('#submit-pack');
  const shots = field<HTMLInputElement>('[name=shots]');
  const thumbnails = field('#thumbnails');
  const url = new URL(location.href);
  const sha256 = url.searchParams.get('report') ?? '';
  let reporting = digestPattern.test(sha256);
  let busy = false;

  function message(text: string, error = false) {
    status.textContent = text;
    status.classList.toggle('error', error);
    if (text) status.focus();
  }

  async function perform(operation: () => Promise<string>) {
    if (busy) return;
    busy = true;
    const controls = root.querySelectorAll<HTMLInputElement>('input,button,select,textarea');
    controls.forEach(c => { c.disabled = true; });
    let note = '';
    try {
      note = await operation();
      await refresh();
      message(note);
    } catch (error) {
      if (!note) await refresh().catch(() => {});
      message(note ? note + ' Reload to check the latest status.' :
        error instanceof Error && !(error instanceof TypeError) && !(error instanceof SyntaxError)
          ? error.message : 'Connection lost. Check your status before trying again.', true);
    } finally {
      busy = false;
      controls.forEach(c => { c.disabled = false; });
    }
  }
  const renderReviews = moderation(root, perform, message);

  // A fieldset keeps the unused half out of the form's data and its checks.
  const type = field<HTMLSelectElement>('[name=kind]');
  function chooseType() {
    const java = type.value === 'JAVA';
    for (const part of form.querySelectorAll<HTMLFieldSetElement>('[data-java],[data-pack]')) {
      part.hidden = part.disabled = 'java' in part.dataset !== java;
    }
    chooseLicence();
  }
  const licence = form.querySelector<HTMLSelectElement>('select[name=licence]');
  function chooseLicence() {
    const other = form.querySelector<HTMLFieldSetElement>('[data-other]');
    if (other) other.hidden = other.disabled = licence?.value !== otherLicence;
  }
  licence?.addEventListener('change', chooseLicence);
  type.addEventListener('change', chooseType);

  function history(item: Ticket | JavaTicket) {
    const java = isJava(item);
    const card = element('article');
    card.append(element('strong', item.mod + ' · v' + item.version), element('p', label(item)), badge(item.state));
    if (item.hidden && (item.state === 'approved' || item.state === 'superseded'))
      card.append(element('p', java ? 'Hidden from future exports.'
        : 'Hidden from the gallery and future exports. Existing signed catalogues may still list this pack.'));
    if (item.feedback) {
      const text = element('p', item.feedback);
      text.className = 'quoted';
      text.dir = 'auto';
      card.append(text);
    }
    if (item.state === 'approved' || item.state === 'superseded' || item.state === 'withdrawn') {
      const pending = element('p', java ? item.state === 'withdrawn'
        ? 'A maintainer takes our build off the Marketplace.' : 'A maintainer publishes our build on the Marketplace.'
        : item.state === 'withdrawn' ? 'Waiting for a signed withdrawal.' : 'Publication hasn’t been confirmed yet.');
      if (!java) pending.className = 'pending';
      card.append(pending);
    }
    if (['uploading', 'checking', 'review'].includes(item.state)) {
      card.append(button('Cancel submission', () => {
        if (!confirm('Cancel the review of ' + item.mod + ' ' + item.version + '?')) return;
        void perform(async () => {
          await api((java ? 'java/' : '') + 'cancel/' + item.ref, {});
          return 'Submission cancelled.';
        });
      }));
    } else if (!reporting && Array.from(type.options).some(o => o.value === item.kind)) {
      card.append(button('Reuse details', () => {
        form.reset();
        for (const key of ['mod', 'version', 'kind', 'notes', 'provenance'] as const)
          field<HTMLInputElement>('[name=' + key + ']').value = item[key];
        if ('games' in item) {
          for (const box of form.querySelectorAll<HTMLInputElement>('[name=games]')) box.checked = item.games.some(g => g === box.value);
          field<HTMLInputElement>('[name=repository]').value = item.repository ?? '';
          // Earlier submissions typed any licence, so ask those creators again.
          const other = item.licence.startsWith(otherLicence);
          if (other) field<HTMLInputElement>('[name=otherLicence]').value = item.licence.slice(otherLicence.length);
          if (licence) licence.value = other ? otherLicence
            : [...openLicences, privateSource].includes(item.licence) ? item.licence : '';
        } else {
          field<HTMLInputElement>('[name=baseGame]').value = item.baseGame;
          field<HTMLInputElement>('input[name=licence]').value = item.licence;
        }
        chooseType();
        field('[name=pack]').focus();
      }));
    }
    return card;
  }

  // Moderation cannot attest to publication. Read the same pinned, replay-
  // protected catalogue as the gallery and never send a creator ID to its host.
  async function confirmPublication(items: (Ticket | JavaTicket)[], cards: HTMLElement[]) {
    const { url, pin } = root.dataset;
    if (!url || !pin || !cards.some(card => card.querySelector('.pending'))) return;
    const { gallery, offline } = await loadGallery(catalogueRoot(url), pin, localStorage);
    if (offline) return;
    items.forEach((item, i) => {
      // Java mods are never in this gallery.
      const confirmed = !isJava(item) && publication(item, gallery);
      if (confirmed) {
        cards[i].querySelector('.badge')!.textContent = confirmed;
        cards[i].querySelector('.pending')!.remove();
      }
    });
  }

  function mode(moderating: boolean) {
    creator.hidden = moderating;
    review.hidden = !moderating;
    field('#jump').hidden = moderating || field('#mine').hidden;
    moderator.textContent = moderating ? 'Back to submissions' : 'Moderator queue';
    moderator.setAttribute('aria-expanded', String(moderating));
  }

  async function refresh() {
    const data = await api<PortalDashboard>('dashboard');
    field('.tools').hidden = false;
    field('#account').hidden = !data.user;
    field('#login').textContent = data.user ? '@' + data.user.login + (data.user.admin ? ' · Administrator' : '') : '';
    field('#welcome').hidden = Boolean(data.user);
    field('#mine').hidden = !data.user;
    field('#public').hidden = false;
    form.hidden = !data.user || reporting;
    report.hidden = !data.user || !reporting;
    moderator.hidden = !data.user?.moderator;
    if (reporting) {
      field('#welcome-title').textContent = 'Report a release';
      field('#welcome-note').textContent = 'Sign in to send a private report about this release to the moderators.';
      field('#prepare').hidden = true;
      field<HTMLAnchorElement>('#sign-in').href = '/api/mods/login?report=' + sha256;
      field('#report-hash').textContent = 'Release SHA-256 · ' + sha256;
    }
    if (!data.user) {
      form.reset();
      report.reset();
    }
    const mine = field('#history');
    const items = data.mine ?? [];
    const cards = items.map(history);
    mine.replaceChildren(...cards);
    void confirmPublication(items, cards).catch(() => { /* Keep the unconfirmed status. */ });
    if (!data.mine?.length) mine.append(element('p', 'Your last 30 submissions and private feedback will appear here.'));
    const queue = field('#queue');
    queue.replaceChildren(...data.queue.map(item => {
      const row = element('li');
      row.append(element('p', label(item)), badge(item.state));
      return row;
    }));
    if (!data.queue.length) queue.append(element('li', 'No packs are waiting for review.'));
    renderReviews(data);
    mode(Boolean(data.user?.moderator && !review.hidden));
  }

  // The JAR already says most of this, so nobody has to copy it by hand.
  const pack = field<HTMLInputElement>('[name=pack]');
  pack.addEventListener('change', async () => {
    const file = pack.files?.[0];
    const filled = field('#filled');
    filled.hidden = true;
    if (!file || file.size > maxPack) return;
    const jar = await file.arrayBuffer().then(bytes => readContents(bytes), () => undefined);
    if (!jar?.manifest || pack.files?.[0] !== file) return;
    const { id = '', version = '', type: kind, baseGame = '' } = jar.manifest;
    field<HTMLInputElement>('[name=mod]').value = id;
    field<HTMLInputElement>('[name=version]').value = version;
    if (jar.names.some(name => name.endsWith('.class')) && Array.from(type.options).some(o => o.value === 'JAVA')) {
      type.value = 'JAVA';
      chooseType();
    }
    const game = kind === 'standalone' ? 'own' : baseGame;
    const boxes = Array.from(form.querySelectorAll<HTMLInputElement>('[name=games]'));
    if (boxes.some(box => box.value === game)) for (const box of boxes) box.checked = box.value === game;
    const single = field<HTMLSelectElement>('[name=baseGame]');
    if (Array.from(single.options).some(o => o.value === game)) single.value = game;
    filled.hidden = false;
  });
  shots.addEventListener('change', async () => {
    thumbnails.replaceChildren();
    const previews = Array.from(shots.files ?? []);
    for (const file of previews.slice(0, 3)) {
      if (file.size > maxShot || !validHeader(await file.slice(0, 24).arrayBuffer(), 1)) continue;
      const image = element('img');
      image.alt = 'Preview of ' + file.name;
      image.src = URL.createObjectURL(file);
      try {
        await image.decode();
        if (shots.files?.[0] === previews[0]) thumbnails.append(image);
      } catch { /* The SDK reports malformed images. */ }
      finally { URL.revokeObjectURL(image.src); }
    }
  });
  form.addEventListener('reset', () => {
    thumbnails.replaceChildren();
    field('#filled').hidden = true;
    // The fields clear after this event.
    setTimeout(chooseType);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = new FormData(form);
    const source = fields.get('source');
    const files = [fields.get('pack') as File, ...(source ? [source as File] : []), ...Array.from(shots.files ?? [])];
    fields.delete('pack');
    fields.delete('source');
    fields.delete('shots');
    if (fields.get('licence') === otherLicence) fields.set('licence', otherLicence + fields.get('otherLicence'));
    fields.delete('otherLicence');
    void perform(() => send(form, fields, files));
  });
  report.addEventListener('submit', event => {
    event.preventDefault();
    const reason = new FormData(report).get('reason');
    void perform(async () => {
      await api('reports', { sha256, reason });
      report.reset();
      reporting = false;
      window.history.replaceState(null, '', location.pathname);
      return 'Report received. A moderator will review this release.';
    });
  });
  moderator.addEventListener('click', () => mode(review.hidden));
  field('#refresh').addEventListener('click', () => void perform(async () => 'Status refreshed.'));
  field('#logout').addEventListener('click', () => void perform(async () => {
    await api('logout', {});
    location.replace('/mods/submit/');
    return 'Signed out.';
  }));
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  void refresh().then(() => {
    if (url.searchParams.get('auth') === 'failed') message('GitHub sign-in failed. Please try again.', true);
    else message('');
  }).catch(() => message('The portal is offline. Reload to try again later.', true));
}
