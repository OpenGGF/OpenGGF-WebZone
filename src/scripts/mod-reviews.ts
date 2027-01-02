import { games, kinds } from '../lib/mod-catalogue';
import { javaGames, uses, type JavaReview, type PortalDashboard, type Use } from '../lib/java-submission';
import { digestPattern, type ManagedRelease, type Review } from '../lib/mod-submission';
import { api, button, download, element, type Perform } from './portal-client';

type Message = (text: string, error?: boolean) => void;

// Side by side, so a name that belongs to somebody else stands out.
const who = (item: Review | JavaReview): [string, string][] => [
  ['Display name', item.authors?.join(', ') ?? 'Not given. Players see the names in openggf-mod.yaml.'],
  ['GitHub account', '@' + item.login + ' (ID ' + item.account + ')'],
];
const heading = (item: Review | JavaReview) => item.mod + ' · v' + item.version + ' · ' + (item.authors ? item.authors.join(', ') + ' · ' : '') + '@' + item.login;

function reviewCard(template: HTMLTemplateElement, item: Review, perform: Perform, message: Message) {
  const card = template.content.cloneNode(true) as DocumentFragment;
  card.querySelector('summary')!.textContent = heading(item) +
    (item.own ? ' · Your submission' : '') + (item.hidden ? ' · Stays hidden on approval' : '');
  const list = card.querySelector('dl')!;
  const sha256 = item.files[0].sha256;
  for (const [label, value] of [
    ...who(item),
    ['Game and type', games[item.baseGame] + ' · ' + kinds[item.kind]],
    ['Release notes', item.notes], ['Licence', item.licence], ['Sources', item.provenance], ['SHA-256', sha256],
  ]) {
    const content = element('dd', value);
    content.dir = 'auto';
    list.append(element('dt', label), content);
  }
  const files = card.querySelector('.files')!;
  item.files.forEach((file, i) => files.append(download(item.ref, i, file)));
  const form = card.querySelector('form')!;
  const ready = packaging(item, false, card.querySelector('.review')!, perform, message);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const decision = (event.submitter as HTMLButtonElement | null)?.value;
    if (!decision) return;
    const fields = new FormData(form);
    if (decision === 'approved' && !fields.has('tested')) {
      message('Confirm you tested the pack and verified the rights before approval.', true);
      return;
    }
    if (decision === 'approved' && !ready(fields)) return;
    if (decision !== 'approved' && !String(fields.get('feedback') ?? '').trim()) {
      message('Explain your decision to the creator.', true);
      return;
    }
    void perform(async () => {
      await api('decide/' + item.ref, { decision, sha256, feedback: fields.get('feedback'),
        tested: fields.has('tested'), repairSeen: fields.has('repairSeen'), featured: fields.has('featured') });
      return decision === 'approved' ? 'Approved for the next signed catalogue.' : 'Feedback sent to the creator.';
    });
  });
  return card;
}

// Repairs, their diff and the one question a creator can be asked. All of this
// quotes the submission, so it is only ever shown as plain text.
function packaging(item: Review | JavaReview, java: boolean, review: HTMLElement, perform: Perform, message: Message) {
  const p = item.packaging;
  const box = element('section');
  box.className = 'note stack';
  const say = (title: string, text: string, tag: 'p' | 'pre' = 'p') => {
    const body = element(tag, text);
    body.dir = 'auto';
    box.append(element('h3', title), body);
  };
  if (p?.state === 'needed') say('Packaging to fix: ' + p.reason, p.detail || 'The checker gave no more detail.');
  if (p?.original && p.changes) {
    say('What we changed', p.changes.map(change => '• ' + change).join('\n'), 'pre');
    const more = element('details');
    more.className = 'more';
    more.append(element('summary', 'Show the diff'), element('pre', p.diff ?? ''));
    const index = java ? 1 : 0;
    box.append(more, download(item.ref, index, p.original[index]!, java, 'originals'));
    const label = element('label');
    label.className = 'check';
    const seen = element('input');
    seen.type = 'checkbox';
    seen.name = 'repairSeen';
    label.append(seen, 'I’ve looked at what we changed. It doesn’t change how the mod plays or looks.');
    review.querySelector('form')!.prepend(label);
  }
  if (p?.question) {
    say('We asked', p.question);
    say('They answered', p.answer ?? 'No answer yet.');
  } else {
    const more = element('details');
    more.className = 'more';
    const form = element('form');
    form.className = 'stack';
    const label = element('label', 'You can ask once, so put everything in one message.');
    const text = element('textarea');
    text.required = true;
    text.maxLength = 1024;
    label.append(text);
    form.append(label, element('button', 'Send the question'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const question = text.value;
      void perform(async () => {
        await api((java ? 'java/' : '') + 'ask/' + item.ref, { question });
        return 'Question sent. The mod keeps its place.';
      });
    });
    more.append(element('summary', 'Ask the creator something'), form);
    box.append(more);
  }
  review.querySelector('form')!.before(box);
  return (fields: FormData) => {
    if (p?.state === 'needed') message('Fix the packaging before approval.', true);
    else if (p?.original && !fields.has('repairSeen')) message('Look at what we changed before approval.', true);
    else return true;
  };
}

function describe(list: Element, entries: [string, string][]) {
  for (const [label, value] of entries) {
    const content = element('dd', value);
    content.dir = 'auto';
    list.append(element('dt', label), content);
  }
}

function javaCard(template: HTMLTemplateElement, item: JavaReview, perform: Perform, message: Message) {
  const card = template.content.cloneNode(true) as DocumentFragment;
  const { facts } = item;
  const [jar, source] = item.files;
  card.querySelector('summary')!.textContent = 'Java mod · ' + heading(item) +
    (item.own ? ' · Your submission' : '') + (item.hidden ? ' · Stays hidden on approval' : '');
  describe(card.querySelector('dl')!, [
    ...who(item),
    ['Games', item.games.map(g => javaGames[g]).join(', ')],
    // Plain text on purpose: a reviewer should choose to open a stranger's link.
    ['Repository', item.repository ?? 'Not given'],
    ['Release notes', item.notes], ['Licence', item.licence], ['Sources', item.provenance],
    ['Submitted JAR', jar?.sha256 ?? 'Not sent. We build from the source.'], ['Source zip', source.sha256],
  ]);
  const files = card.querySelector('.files')!;
  item.files.forEach((file, i) => { if (file) files.append(download(item.ref, i, file, true)); });
  const none = (values: string[]) => values.join('\n') || 'None found';
  if (facts?.basis === 'source') card.querySelector('.facts p')!.textContent = 'There was no matching JAR, so this comes from the text of the source. ' +
    'The list in our build report is the one to use. Neither is a safety check.';
  if (!facts) card.querySelector('.facts')!.remove();
  else describe(card.querySelector('.facts dl')!, [
    ...(facts.missing ? [['Packaging needs our help', 'The code asks for files we can’t find:\n' + facts.missing.join('\n') +
      '\nSort this out ourselves before asking the creator. See needsOurHelp in our build report.'] as [string, string]] : []),
    ['Name in the manifest', facts.name],
    ['Engine API', facts.api],
    ['Java', facts.javaVersion + '. Classes: ' + facts.classes + '. Starts at ' + facts.entrypoint],
    ...Object.entries(uses).map(([key, label]): [string, string] => {
      const use = facts.uses[key as Use];
      return [label, use ? use.examples.join('\n') + (use.count > use.examples.length ? '\n' + use.count + ' references in all' : '')
        : 'None found'];
    }),
    ['Web addresses in the code', none(facts.addresses)],
    ['Native library files', none(facts.nativeFiles)],
    ['Classes with no matching source file', none(facts.noSource)],
    ['Build files we won’t run', none(facts.notRun)],
    ['Packages', none(facts.packages)],
    ['Files', facts.jarFiles + ' in the JAR, ' + facts.sourceFiles + ' in the source, ' + facts.javaFiles + ' of them Java'],
  ]);
  const form = card.querySelector('form')!;
  const ready = packaging(item, true, card.querySelector('.review')!, perform, message);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const decision = (event.submitter as HTMLButtonElement | null)?.value;
    if (!decision) return;
    const fields = new FormData(form);
    const buildSha256 = String(fields.get('buildSha256') ?? '').trim();
    if (decision === 'approved' && !(fields.has('sourceRead') && fields.has('buildTested') && fields.has('rightsChecked') &&
        digestPattern.test(buildSha256))) {
      message('Before approval, read the source, test our own build, check the rights and add the SHA-256 of our build.', true);
      return;
    }
    if (decision === 'approved' && !ready(fields)) return;
    if (decision !== 'approved' && !String(fields.get('feedback') ?? '').trim()) {
      message('Explain your decision to the creator.', true);
      return;
    }
    void perform(async () => {
      await api('java/decide/' + item.ref, { decision, sha256: (jar ?? source).sha256, repairSeen: fields.has('repairSeen'), sourceSha256: source.sha256, feedback: fields.get('feedback'),
        sourceRead: fields.has('sourceRead'), buildTested: fields.has('buildTested'), rights: fields.has('rightsChecked'), buildSha256 });
      return decision === 'approved' ? 'Approved. Nothing is published until a maintainer signs our build for the Marketplace.'
        : 'Feedback sent to the creator.';
    });
  });
  return card;
}

interface Release { ref: string; mod: string; version: string; sha256: string; kind?: 'JAVA'; buildSha256?: string }
const lane = (item: { kind?: string }) => item.kind === 'JAVA' ? 'java/' : '';

export function moderation(root: HTMLElement, perform: Perform, message: Message) {
  const template = root.querySelector<HTMLTemplateElement>('#review-card')!;
  const javaTemplate = root.querySelector<HTMLTemplateElement>('#java-review-card')!;
  const usage = root.querySelector('#usage')!;
  const reviews = root.querySelector('#reviews')!;
  const reports = root.querySelector('#reports')!;
  const manage = root.querySelector<HTMLElement>('#manage')!;
  const filter = root.querySelector<HTMLInputElement>('#filter-releases')!;
  const releases = root.querySelector('#releases')!;
  const lookup = root.querySelector<HTMLFormElement>('#lookup')!;
  const withdraw = root.querySelector<HTMLFormElement>('#withdraw')!;
  const input = lookup.querySelector('input')!;
  let release: Release | undefined;

  function selectRelease(sha256: string) {
    input.value = sha256;
    lookup.requestSubmit();
  }

  function releaseCard(item: ManagedRelease & { kind?: 'JAVA' }) {
    const card = element('details');
    const action = item.hidden ? 'Restore mod' : 'Hide mod';
    const earlier = item.state === 'superseded';
    card.append(element('summary', (item.kind ? 'Java mod · ' : '') + item.mod + ' · v' + item.version +
      (earlier ? ' · Earlier version' : ' · Approved') + (item.hidden ? ' · Hidden' : '')));
    const form = element('form');
    form.className = 'stack';
    form.append(element('code', item.sha256));
    if (earlier && !item.kind) form.append(element('p', 'An older catalogue may still list this version. Restoring visibility won’t export it again.'));
    if (item.changedBy) {
      form.append(element('p', 'Last ' + (item.hidden ? 'hidden' : 'restored') + ' by GitHub ID ' + item.changedBy),
        element('p', item.reason ?? ''));
    }
    const reason = element('textarea');
    reason.rows = 2;
    reason.required = true;
    reason.maxLength = 1024;
    const label = element('label', 'Reason for the visibility change (admins only)');
    label.append(reason);
    const controls = element('div');
    controls.className = 'actions';
    const disable = button('Disable release…', () => selectRelease(item.sha256));
    disable.className = 'danger';
    controls.append(element('button', action), disable);
    form.append(label, controls);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const { ref, sha256, visibilityId } = item;
      const hidden = !item.hidden;
      void perform(async () => {
        await api(lane(item) + 'visibility/' + ref, { sha256, visibilityId, hidden, reason: reason.value });
        return item.kind ? hidden ? 'Mod hidden from future exports. Take our build off the Marketplace as well.' : 'Mod visibility restored.'
          : hidden ? 'Mod hidden from the gallery and future exports. Existing installs are unchanged.'
          : 'Mod visibility restored. Only the current approval can be exported.';
      });
    });
    card.append(form);
    return card;
  }

  function clear() {
    release = undefined;
    withdraw.hidden = true;
    withdraw.reset();
  }
  input.addEventListener('input', clear);
  lookup.addEventListener('submit', async event => {
    event.preventDefault();
    const sha256 = input.value;
    clear();
    try {
      const match = await api<Release>('releases/' + sha256);
      if (input.value !== sha256 || (match.sha256 !== sha256 && match.buildSha256 !== sha256)) return;
      release = match;
      withdraw.querySelector('strong')!.textContent = (match.kind ? 'Java mod · ' : '') + match.mod + ' · v' + match.version + ' · ' + sha256;
      withdraw.hidden = false;
      withdraw.querySelector('textarea')!.focus();
    } catch {
      message('Release unavailable. Check the full digest and try again.', true);
    }
  });
  withdraw.addEventListener('submit', event => {
    event.preventDefault();
    const target = release;
    if (!target || (input.value !== target.sha256 && input.value !== target.buildSha256)) return;
    const reason = new FormData(withdraw).get('reason');
    void perform(async () => {
      await api(lane(target) + 'withdraw/' + target.ref, { reason, sha256: target.sha256 });
      clear();
      lookup.reset();
      return target.kind ? 'Withdrawal recorded. Withdraw our build from the Marketplace now.'
        : 'Withdrawal recorded. Remove the hosted file and publish a new signed revision now.';
    });
  });

  return (data: PortalDashboard) => {
    clear();
    reviews.replaceChildren();
    reports.replaceChildren();
    usage.replaceChildren();
    manage.hidden = !data.user?.admin;
    releases.replaceChildren();
    filter.oninput = null;
    if (data.user?.admin) {
      const render = () => {
        const term = filter.value.trim().toLowerCase();
        const items = (data.releases ?? []).filter(item =>
          [item.mod, item.version, item.sha256].some(field => field.includes(term)));
        releases.replaceChildren(...items.map(releaseCard));
        if (!items.length) releases.append(element('p', term ? 'No matching mods.' : 'No approved mods yet.'));
      };
      filter.oninput = render;
      render();
    }
    if (!data.user?.moderator) return;
    if (data.usage) {
      const u = data.usage;
      const space = (bytes: number, limit: number) =>
        Math.ceil(bytes / 1024 ** 2) + ' MiB of ' + limit / 1024 ** 3 + ' GiB';
      usage.append(element('strong', u.open + ' of ' + u.maxOpen + ' open · ' + u.checking + ' awaiting checks'),
        element('span', u.approved + ' approved · ' + space(u.activeBytes, u.approvalLimit)),
        element('span', 'Storage reserved · ' + space(u.bytes, u.storageLimit)));
    }
    if (!data.reviews?.length) reviews.append(element('p', 'No packs waiting for you.'));
    for (const item of data.reviews ?? []) reviews.append(item.kind === 'JAVA'
      ? javaCard(javaTemplate, item, perform, message) : reviewCard(template, item, perform, message));
    if (!data.reports?.length) reports.append(element('p', 'No open reports.'));
    for (const report of data.reports ?? []) {
      const article = element('article');
      const actions = element('div');
      actions.className = 'actions';
      actions.append(button('Review withdrawal', () => selectRelease(report.sha256)),
        button('Dismiss report', () => void perform(async () => {
          await api(lane(report) + 'dismiss/' + report.ref, {});
          return 'Report dismissed.';
        })));
      const reason = element('p', report.reason);
      reason.dir = 'auto';
      article.append(element('strong', (report.kind ? 'Java mod · ' : '') + report.mod + ' · v' + report.version), reason,
        element('code', report.sha256), actions);
      reports.append(article);
    }
  };
}
