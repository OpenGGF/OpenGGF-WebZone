import { games, kinds } from '../lib/mod-catalogue';
import type { Dashboard, ManagedRelease, Review } from '../lib/mod-submission';
import { api, button, download, element, type Perform } from './portal-client';

type Message = (text: string, error?: boolean) => void;

function reviewCard(template: HTMLTemplateElement, item: Review, perform: Perform, message: Message) {
  const card = template.content.cloneNode(true) as DocumentFragment;
  card.querySelector('summary')!.textContent = item.mod + ' · v' + item.version + ' · @' + item.login +
    (item.own ? ' · Your submission' : '') + (item.hidden ? ' · Stays hidden on approval' : '');
  const list = card.querySelector('dl')!;
  const sha256 = item.files[0].sha256;
  for (const [label, value] of [
    ['Creator', '@' + item.login + ' (GitHub ID ' + item.account + ')'],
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
  form.addEventListener('submit', event => {
    event.preventDefault();
    const decision = (event.submitter as HTMLButtonElement | null)?.value;
    if (!decision) return;
    const fields = new FormData(form);
    if (decision === 'approved' && !fields.has('tested')) {
      message('Confirm you tested the pack and verified the rights before approval.', true);
      return;
    }
    if (decision !== 'approved' && !String(fields.get('feedback') ?? '').trim()) {
      message('Explain your decision to the creator.', true);
      return;
    }
    void perform(async () => {
      await api('decide/' + item.ref, { decision, sha256, feedback: fields.get('feedback'),
        tested: fields.has('tested'), featured: fields.has('featured') });
      return decision === 'approved' ? 'Approved for the next signed catalogue.' : 'Feedback sent to the creator.';
    });
  });
  return card;
}

interface Release { ref: string; mod: string; version: string; sha256: string }

export function moderation(root: HTMLElement, perform: Perform, message: Message) {
  const template = root.querySelector<HTMLTemplateElement>('#review-card')!;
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

  function releaseCard(item: ManagedRelease) {
    const card = element('details');
    const action = item.hidden ? 'Restore mod' : 'Hide mod';
    const earlier = item.state === 'superseded';
    card.append(element('summary', item.mod + ' · v' + item.version +
      (earlier ? ' · Earlier version' : ' · Approved') + (item.hidden ? ' · Hidden' : '')));
    const form = element('form');
    form.className = 'stack';
    form.append(element('code', item.sha256));
    if (earlier) form.append(element('p', 'An older catalogue may still list this version. Restoring visibility won’t export it again.'));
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
        await api('visibility/' + ref, { sha256, visibilityId, hidden, reason: reason.value });
        return hidden ? 'Mod hidden from the gallery and future exports. Existing installs are unchanged.'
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
      if (input.value !== sha256 || match.sha256 !== sha256) return;
      release = match;
      withdraw.querySelector('strong')!.textContent = match.mod + ' · v' + match.version + ' · ' + sha256;
      withdraw.hidden = false;
      withdraw.querySelector('textarea')!.focus();
    } catch {
      message('Release unavailable. Check the full digest and try again.', true);
    }
  });
  withdraw.addEventListener('submit', event => {
    event.preventDefault();
    const target = release;
    if (!target || input.value !== target.sha256) return;
    const reason = new FormData(withdraw).get('reason');
    void perform(async () => {
      await api('withdraw/' + target.ref, { reason, sha256: target.sha256 });
      clear();
      lookup.reset();
      return 'Withdrawal recorded. Remove the hosted file and publish a new signed revision now.';
    });
  });

  return (data: Dashboard) => {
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
    for (const item of data.reviews ?? []) reviews.append(reviewCard(template, item, perform, message));
    if (!data.reports?.length) reports.append(element('p', 'No open reports.'));
    for (const report of data.reports ?? []) {
      const article = element('article');
      const actions = element('div');
      actions.className = 'actions';
      actions.append(button('Review withdrawal', () => selectRelease(report.sha256)),
        button('Dismiss report', () => void perform(async () => {
          await api('dismiss/' + report.ref, {});
          return 'Report dismissed.';
        })));
      const reason = element('p', report.reason);
      reason.dir = 'auto';
      article.append(element('strong', report.mod + ' · v' + report.version), reason,
        element('code', report.sha256), actions);
      reports.append(article);
    }
  };
}
