// The submission form. A creator picks their mod, we read everything we can
// from it and ask only for what no file can tell us.
import { isJava, javaGames, type JavaGame, javaProblem, kindName, openLicences, otherLicence, privateSource, type JavaSubmission, type JavaTicket }
  from '../lib/java-submission';
import { likely } from '../lib/mod-manifest';
import { findMods, Problem, type Found, type Input, type Mod } from '../lib/mod-package';
import { type Asset, problem, type State, type Submission, type Ticket } from '../lib/mod-submission';
import { smallPng } from '../lib/pictures';
import { api, digest, Dropped, element, Refused, upload, type Perform } from './portal-client';

type Mine = Ticket | JavaTicket;
export const privatePack = 'Shared with permission. All rights stay with the creator.';
// What the creator kit and our own help put there until somebody changes it.
const example = /^(mod author|your name|openggf)$/i;
const waiting = (state: State) => ['uploading', 'checking', 'review'].includes(state);
const released = (state: State) => state === 'approved' || state === 'superseded';
const skipped = /^(\.git|\.gradle|\.idea|node_modules)$/;

function newer(a: string, b: string) {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] > y[at];
}
const nextVersion = (version: string) => version.replace(/\d+$/, n => String(Number(n) + 1));

// Dropped folders only open through this older browser API.
async function walk(entry: FileSystemEntry, result: Input[]) {
  if (entry.isFile) {
    const file = await new Promise<File>((done, fail) => (entry as FileSystemFileEntry).file(done, fail));
    result.push({ path: entry.fullPath.slice(1), file });
  } else if (!skipped.test(entry.name)) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const list = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
      if (!list.length) return;
      for (const each of list) await walk(each, result);
    }
  }
}

export function mountForm(form: HTMLFormElement, perform: Perform) {
  const field = <T extends HTMLElement = HTMLElement>(selector: string) => form.querySelector<T>(selector)!;
  const input = (name: string) => form.querySelector<HTMLInputElement>('[name=' + name + ']');
  const [about, sending, found, which, fault, reading, drop] =
    ['#about', '#send', '#found', '#which', '#problem', '#reading', '#drop'].map(id => field(id));
  const same = field<HTMLDetailsElement>('#same');
  const licence = form.querySelector<HTMLSelectElement>('select[name=licence]');
  const thumbnails = field('#thumbnails');
  const touch = matchMedia('(pointer: coarse)').matches;
  let round = 0;
  let mine: Mine[] = [];
  let inputs: Input[] = [];
  let shots: Blob[] = [];
  let mod: Mod | undefined;
  /** Set when the server fixes packaging, so only a missing project or an empty pack stops here. */
  let login: string | undefined;
  let listing = { mod: '', version: '', games: [] as JavaGame[] };
  let reuse: Mine | undefined;
  /** The names we filled in, which can have commas of their own. */
  let filled: string[] = [];
  /** We have half of a Java mod and asked for the rest. */
  let half = false;

  function chooseLicence() {
    const other = form.querySelector<HTMLElement>('[data-other]');
    if (other) input('otherLicence')!.required = !(other.hidden = licence?.value !== otherLicence);
  }
  licence?.addEventListener('change', chooseLicence);

  function complain(title: string, lines: string[] = []) {
    fault.replaceChildren(element('strong', title));
    if (lines.length) {
      const list = element('ul');
      list.append(...lines.map(line => element('li', line)));
      fault.append(list);
    }
    fault.hidden = false;
  }

  function clear() {
    mod = undefined;
    half = false;
    for (const part of [about, sending, found, which, fault]) part.hidden = true;
  }

  function title(text = touch ? 'Choose your mod' : 'Drop your mod here', picked = false) {
    field('#drop-title').textContent = text;
    drop.classList.toggle('picked', picked);
  }

  function reset() {
    round++;
    clear();
    inputs = [];
    shots = [];
    reuse = undefined;
    filled = [];
    thumbnails.replaceChildren();
    reading.textContent = '';
    title();
    setTimeout(chooseLicence); // The fields clear after this event.
  }
  form.addEventListener('reset', reset);

  function answers(item: Mine) {
    input('provenance')!.value = item.provenance;
    if (!isJava(item)) input('packLicence')!.value = item.licence === privatePack ? '' : item.licence;
    else if (licence) {
      const other = item.licence.startsWith(otherLicence);
      input('otherLicence')!.value = other ? item.licence.slice(otherLicence.length) : '';
      // Earlier forms took any text here. Private is the safe reading of those.
      licence.value = other ? otherLicence : openLicences.includes(item.licence) ? item.licence : privateSource;
    }
    chooseLicence();
  }

  function describe({ manifest, games, kind, leftOut }: Mod) {
    const list = found.querySelector('dl')!;
    list.replaceChildren();
    for (const [name, value] of [
      ['Name', manifest.name], ['Made by', login ? '' : manifest.authors.join(', ')], ['Version', manifest.version],
      ['Works with', games.map(game => javaGames[game] ?? '').filter(Boolean).join(', ')],
      ['Type', kind === 'JAVA' ? 'Mod with Java code' : kindName(kind)], ['About', manifest.description],
    ]) {
      if (!value) continue;
      const content = element('dd', value);
      content.dir = 'auto';
      list.append(element('dt', name), content);
    }
    const note = field('#found-note');
    note.textContent = leftOut.length ? 'We left out ' + leftOut.slice(0, 5).join('; ') +
      (leftOut.length > 5 ? '; and ' + (leftOut.length - 5) + ' more' : '') + '.' : '';
    note.hidden = !leftOut.length;
    found.hidden = false;
  }

  const names = input('displayName')!;
  function fillNames(list: string[]) {
    filled = list;
    names.value = list.join(', ');
  }
  function typedNames() {
    const text = names.value.trim();
    return text === filled.join(', ') ? filled : [...new Set(text.split(/[,，]/).map(name => name.trim()).filter(Boolean))];
  }
  function askWho(authors: string[]) {
    field('#ask-who').hidden = !login;
    names.required = Boolean(login);
    if (!login) return;
    const said = authors.filter(name => !example.test(name));
    const last = mine.filter(item => item.authors).sort((a, b) => b.created - a.created)[0]?.authors;
    // Keep what they typed if they only swapped the file.
    if (names.value.trim() === filled.join(', ')) fillNames(said.length ? said : last ?? []);
    const offer = field('#last-name');
    offer.hidden = !last || last.join(', ') === names.value.trim();
    if (last) offer.querySelector('bdi')!.textContent = last.join(', ');
    offer.querySelector('button')!.onclick = () => {
      fillNames(last!);
      offer.hidden = true;
      names.focus();
    };
  }

  function show(next: Mod) {
    const { manifest, kind, games } = next;
    const java = kind === 'JAVA';
    describe(next);
    if (java && form.dataset.java !== 'on') return complain('This mod has Java code, and we can’t take those here yet. Music packs, reskins and campaigns are fine.');
    if (next.empty) return complain(next.empty);
    if (manifest.problems.length && !login) return complain(manifest.problems.length > 1
      ? 'Nearly there. Fix these, then choose your mod again:' : 'Nearly there. Fix this, then choose your mod again:', manifest.problems);
    const guess = likely(manifest, java);
    const earlier = mine.filter(item => item.mod === guess.mod && isJava(item) === java);
    const release = earlier.filter(item => released(item.state)).sort((a, b) => newer(a.version, b.version) ? -1 : 1)[0];
    const taken = release && !newer(guess.version, release.version);
    if (taken && !login)
      return complain('Version ' + release.version + ' is already approved, so this one needs a higher number.',
        ['Change the version line in openggf-mod.yaml to ' + nextVersion(release.version) + (java ? ', build the mod' : '') + ' and choose it again.']);
    if (next.needsSource) {
      half = true;
      return complain('That’s the built mod. Now add the project it came from.',
        ['Our reviewers read the code and build the mod from it. Choose the project’s folder or a zip of it. Your JAR stays added.']);
    }
    if (java && !next.jar && !login) {
      half = true;
      return complain(next.jarDiffers ? 'The JAR in there is from a different build.' : 'That’s the project. Now add the JAR you built from it.',
        next.jarDiffers ? [next.jarDiffers + ' Build the mod again and choose the new JAR. Your project stays added.']
          : ['It’s usually in the target or build/libs folder and its name ends in .jar. Your project stays added.']);
    }

    mod = next;
    listing = { mod: guess.mod ?? '', version: taken ? nextVersion(release.version) : guess.version,
      games };
    const sorting = [
      ...(manifest.problems.length || !manifest.id ? ['We spotted something to tidy up in the packaging. You don’t need to do anything, we’ll sort it out.'] : []),
      ...(taken ? ['Version ' + guess.version + ' is already out, so this one goes out as ' + listing.version + '.'] : [])];
    field('#sorting').textContent = sorting.join(' ');
    field('#sorting').hidden = !sorting.length;
    for (const [id, name, missing] of [['#ask-name', 'title', !listing.mod], ['#ask-game', 'game', !listing.games.length]] as const) {
      field(id).hidden = !missing;
      form.querySelector<HTMLInputElement>('[name=' + name + ']')!.required = missing;
    }
    if (release && !shots.length) void keepPictures(release, java, round);
    askWho(manifest.authors);
    const returned = [reuse, ...earlier].find(item => item && !released(item.state) && !waiting(item.state) && isJava(item) === java);
    const known = returned ?? release ?? earlier[0];
    if (known) answers(known);
    const notes = field<HTMLTextAreaElement>('[name=notes]');
    if (returned && !notes.value) notes.value = returned.notes === manifest.description ? '' : returned.notes;
    const optional = !release && manifest.description;
    field('#notes-label').textContent = release ? 'What’s new in this version?' : 'What can players do in it?' + (optional ? ' (optional)' : '');
    field('#notes-hint').textContent = release ? 'Players see this next to the update.' : optional ? 'Leave this empty to use the description above.' : '';
    notes.required = Boolean(release) || !manifest.description;
    same.open = !known;
    same.querySelector<HTMLElement>('summary')!.hidden = !known;
    const rights = input('rights')!;
    field('#agree').hidden = Boolean(known);
    field('#agreed').hidden = !known;
    rights.required = !known;
    for (const part of form.querySelectorAll<HTMLElement>('[data-lane]')) part.hidden = part.dataset.lane !== (java ? 'java' : 'pack');
    const queued = earlier.find(item => waiting(item.state));
    field('#replaces').hidden = !queued;
    if (queued) field('#replaces').textContent = 'You already have version ' + queued.version + ' waiting. This one takes its place.';
    about.hidden = sending.hidden = false;
  }

  async function use(choice: Found, turn: number) {
    reading.textContent = 'Reading your mod…';
    try {
      const next = await choice.build();
      // Keep our own copy. A rebuild would make the browser refuse the file.
      if (next.jar) next.jar = new Blob([await next.jar.arrayBuffer()]);
      if (turn !== round) return;
      fault.hidden = true;
      show(next);
    } catch (error) {
      if (turn === round) unreadable(error);
    } finally {
      if (turn === round) reading.textContent = '';
    }
  }

  function unreadable(error: unknown) {
    clear();
    complain(error instanceof Problem ? error.message
      : 'Your browser couldn’t read that. If you’ve just rebuilt or moved it, choose it again.');
  }

  async function choose(picked: Input[]) {
    if (!picked.length) return;
    const turn = ++round;
    const before = half ? inputs : [];
    clear();
    reading.textContent = 'Reading your mod…';
    try {
      let result = await findMods([...before, ...picked], Boolean(login));
      const adding = before.length > 0 && result.mods.length === 1;
      if (before.length && !adding) result = await findMods(picked, Boolean(login));
      if (turn !== round) return;
      inputs = adding ? [...before, ...picked] : picked;
      title([...new Set(inputs.map(({ path }) => path.split('/')[0]))].slice(0, 3).join(' + '), true);
      if (result.shots.length) await pictures(result.shots);
      if (result.mods.length === 1) return await use(result.mods[0], turn);
      which.querySelector('div')!.replaceChildren(...result.mods.slice(0, 20).map(choice => {
        const label = element('label');
        label.className = 'check';
        const radio = element('input');
        radio.type = 'radio';
        radio.name = 'which';
        radio.addEventListener('change', () => {
          const turn = ++round;
          about.hidden = sending.hidden = found.hidden = true;
          mod = undefined;
          void use(choice, turn);
        });
        const name = element('span', choice.name);
        name.append(element('small', choice.where));
        label.append(radio, name);
        return label;
      }));
      which.hidden = false;
    } catch (error) {
      if (turn === round) unreadable(error);
    } finally {
      if (turn === round) reading.textContent = '';
    }
  }

  async function pictures(files: File[]) {
    const note = field('#shots-note');
    note.textContent = '';
    const ready: Blob[] = [];
    const seen = new Set<string>();
    const failed: string[] = [];
    for (const file of files) {
      if (ready.length === 3) { note.textContent = 'We used the first three. '; break; }
      try {
        const png = await smallPng(file);
        const hash = await digest(await png.arrayBuffer());
        if (!seen.has(hash)) ready.push(png);
        seen.add(hash);
      } catch { failed.push(file.name); }
    }
    if (failed.length) note.textContent += 'Your browser can’t open ' + failed.slice(0, 3).join(', ') + '. Try a PNG or JPEG.';
    preview(ready);
  }

  // An update keeps the last version's pictures unless there are new ones.
  async function keepPictures(item: Mine, java: boolean, turn: number) {
    const first = java ? 2 : 1;
    try {
      const kept = await Promise.all(item.files.slice(first).map(async (_, i) => {
        const response = await fetch('/api/mods/' + (java ? 'java/' : '') + 'files/' + item.ref + '/' + (i + first), { redirect: 'error' });
        if (!response.ok) throw new Error();
        return response.blob();
      }));
      if (turn === round && !shots.length) preview(kept);
    } catch { /* They can still add new ones. */ }
  }

  function preview(ready: Blob[]) {
    shots = ready;
    thumbnails.replaceChildren(...ready.map((png, i) => {
      const image = element('img');
      image.alt = 'Picture ' + (i + 1);
      image.src = URL.createObjectURL(png);
      image.addEventListener('load', () => URL.revokeObjectURL(image.src));
      return image;
    }));
  }

  const file = field<HTMLInputElement>('#pick-file');
  const folder = field<HTMLInputElement>('#pick-folder');
  field('#folder').hidden = !('webkitdirectory' in folder) || touch;
  for (const picker of [file, folder]) picker.addEventListener('change', () => {
    const picked = Array.from(picker.files ?? []).map(each => ({ path: each.webkitRelativePath || each.name, file: each }));
    picker.value = ''; // Choosing the same file again has to count.
    void choose(picked);
  });
  const shotPicker = field<HTMLInputElement>('#pick-shots');
  shotPicker.addEventListener('change', () => void pictures(Array.from(shotPicker.files ?? [])));

  form.addEventListener('dragover', event => {
    event.preventDefault();
    drop.classList.add('over');
  });
  form.addEventListener('dragleave', event => {
    if (!form.contains(event.relatedTarget as Node | null)) drop.classList.remove('over');
  });
  form.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('over');
    if (file.disabled) return;
    // The list empties as soon as this handler returns.
    const entries = Array.from(event.dataTransfer?.items ?? []).map(item => item.webkitGetAsEntry()).filter(entry => entry !== null);
    const plain = Array.from(event.dataTransfer?.files ?? []);
    void (async () => {
      const picked: Input[] = [];
      try {
        for (const entry of entries) await walk(entry, picked);
      } catch (error) { return unreadable(error); }
      await choose(picked.length ? picked : plain.map(each => ({ path: each.name, file: each })));
    })();
  });
  // A closed section would hide what the browser wants filled in.
  form.addEventListener('invalid', () => { same.open = true; }, true);

  async function transfer(lane: string, data: object, files: (Blob | undefined)[]) {
    const progress = field('#sending');
    const bar = field<HTMLProgressElement>('#bar');
    const total = files.reduce((n, each) => n + (each?.size ?? 0), 0);
    const { ref } = await api<{ ref: string }>(lane + 'submissions', data);
    let before = 0;
    bar.hidden = false;
    try {
      for (const [i, each] of files.entries()) {
        if (!each) continue;
        await upload(lane + 'files/' + ref + '/' + i, each, sent => {
          const part = Math.min(1, (before + sent) / total);
          const text = part < 1 ? 'Sending your mod… ' + Math.floor(part * 10) * 10 + '%' : 'Nearly done…';
          bar.value = part;
          if (progress.textContent !== text) progress.textContent = text;
        });
        before += each.size;
      }
      return ref;
    } catch (error) {
      // Free the place in the queue, so trying again isn't blocked.
      await api(lane + 'cancel/' + ref, {}).catch(() => {});
      throw error;
    } finally {
      bar.hidden = true;
      progress.textContent = '';
    }
  }

  async function send(ready: Mod, fields: FormData) {
    const { manifest, kind } = ready;
    const java = kind === 'JAVA';
    const lane = java ? 'java/' : '';
    const answer = (name: string) => String(fields.get(name) ?? '').trim();
    const files: (Blob | undefined)[] = [ready.jar, ...(java ? [ready.source!] : []), ...shots];
    const assets: (Asset | null)[] = [];
    for (const each of files) assets.push(each ? { size: each.size, sha256: await digest(await each.arrayBuffer()) } : null);
    const out = assets[0] && mine.find(item => released(item.state) && item.files[0]?.sha256 === assets[0]!.sha256);
    if (out && !java) throw new Error('This is the same file as version ' + out.version + ', which is already out. Choose the new one.');
    // They changed the project but not the JAR. We build from the project, so go without it.
    if (out && login) {
      files[0] = undefined;
      assets[0] = null;
    }
    const games = listing.games.length ? listing.games : [answer('game') as JavaGame];
    const name = manifest.name ?? (answer('title') || listing.mod);
    const data = {
      mod: listing.mod || likely({ ...manifest, name }, java).mod || 'mod-' + crypto.randomUUID().slice(0, 8), version: listing.version, kind,
      notes: answer('notes') || (manifest.description ?? '').slice(0, 1024),
      provenance: answer('provenance'), files: assets, rights: true, ...(login && { authors: typedNames() }),
      ...(java ? { games, repository: null,
        licence: answer('licence') === otherLicence ? otherLicence + answer('otherLicence') : answer('licence') }
        : { baseGame: games[0], licence: answer('packLicence') || privatePack }),
    };
    const wrong = java ? javaProblem(data as unknown as JavaSubmission) : problem(data as unknown as Submission);
    if (wrong) throw new Error(wrong);
    const queued = mine.find(item => item.mod === data.mod && isJava(item) === java && waiting(item.state));
    if (queued) await api(lane + 'cancel/' + queued.ref, {});
    let ref;
    // Somebody else can have this ID. Ours to sort out, so add to it. IDs are public, so never add the GitHub name.
    const more = [likely({ ...manifest, id: undefined, name: data.authors?.[0] ?? '' }, java).mod?.slice(0, 24).replace(/-$/, ''), crypto.randomUUID().slice(0, 6)].filter(Boolean);
    const first = data.mod;
    for (let dropped = false; !ref;) try {
      ref = await transfer(lane, data, files);
    } catch (error) {
      if (error instanceof Dropped && !dropped) {
        dropped = true;
        field('#sending').textContent = 'The connection dropped. Trying again…';
        await new Promise(done => setTimeout(done, 3000));
      } else if (more.length && login && error instanceof Refused && error.status === 409 && !mine.some(item => item.mod === data.mod && released(item.state))) {
        const extra = more.shift()!;
        data.mod = first.slice(0, 63 - extra.length) + '-' + extra;
      } else throw error;
    }
    form.reset();
    return 'Got it! ' + name + ' ' + data.version + ' is in the queue as #' + ref.slice(0, 8) + '.' + (login ? ' We’ll take it from here.' : '');
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!mod) return;
    const [ready, fields] = [mod, new FormData(form)]; // Disabled fields would be left out.
    void perform(() => send(ready, fields));
  });
  chooseLicence();
  title();

  return {
    know(items: Mine[], account?: string) { mine = items; login = account; },
    /** Keep the answers from an earlier submission for the next file. */
    resend(item: Mine) {
      form.reset();
      reuse = item;
      answers(item);
      title((touch ? 'Choose ' : 'Drop ') + (item.again ? '' : 'the new ') + item.mod + (touch ? '' : ' here'));
      form.scrollIntoView();
      file.focus();
    },
  };
}
