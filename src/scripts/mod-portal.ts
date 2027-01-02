import { catalogueRoot, loadGallery } from '../lib/mod-catalogue';
import { isJava, kindName, type JavaTicket, type PortalDashboard } from '../lib/java-submission';
import { digestPattern, publication, statuses, type State, type Ticket } from '../lib/mod-submission';
import { mountForm } from './mod-form';
import { api, button, element, type Sent } from './portal-client';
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

export function mountPortal(root: HTMLElement) {
  const field = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const status = field('[role=status]');
  const moderator = field<HTMLButtonElement>('#moderate');
  const creator = field('#creator');
  const review = field('#moderation');
  const report = field<HTMLFormElement>('#report');
  const form = field<HTMLFormElement>('#submit-pack');
  const url = new URL(location.href);
  const sha256 = url.searchParams.get('report') ?? '';
  let reporting = digestPattern.test(sha256);
  let busy = false;

  function message(text: string | Sent, error = false) {
    const sent = typeof text !== 'string';
    if (sent) status.replaceChildren(element('strong', text.title), ...text.lines.map(line => element('span', line)));
    else status.textContent = text;
    status.classList.toggle('error', error);
    status.classList.toggle('sent', sent);
    if (text) status.focus();
  }

  async function perform(operation: () => Promise<string | Sent>) {
    if (busy) return;
    busy = true;
    const controls = root.querySelectorAll<HTMLInputElement>('input,button,select,textarea');
    controls.forEach(c => { c.disabled = true; });
    let note: string | Sent = '';
    try {
      note = await operation();
      await refresh();
      message(note);
    } catch (error) {
      if (!note) await refresh().catch(() => {});
      const reload = 'Reload to check the latest status.';
      if (typeof note !== 'string') message({ ...note, lines: [...note.lines, reload] });
      else message(note ? note + ' ' + reload :
        error instanceof Error && !(error instanceof TypeError) && !(error instanceof SyntaxError)
          ? error.message : 'Connection lost. Check your status before trying again.', true);
    } finally {
      busy = false;
      controls.forEach(c => { c.disabled = false; });
    }
  }
  const renderReviews = moderation(root, perform, message);

  const submission = mountForm(form, perform);

  function reply(item: Ticket | JavaTicket, java: boolean) {
    const form = element('form');
    form.className = 'stack';
    const label = element('label', 'Your answer');
    const text = element('textarea');
    text.required = true;
    text.maxLength = 2048;
    label.append(text);
    form.append(label, element('button', 'Send my answer'));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const answer = text.value;
      void perform(async () => {
        await api((java ? 'java/' : '') + 'answer/' + item.ref, { answer });
        return 'Thanks! Your mod keeps its place and there’s nothing else to do.';
      });
    });
    return form;
  }

  function history(item: Ticket | JavaTicket) {
    const java = isJava(item);
    const card = element('article');
    card.append(element('strong', item.mod + ' · v' + item.version), element('p', label(item)), badge(item.state));
    if (item.hidden && (item.state === 'approved' || item.state === 'superseded'))
      card.append(element('p', java ? 'Hidden from future exports.'
        : 'Hidden from the gallery and future exports. Existing signed catalogues may still list this pack.'));
    const help = item.packaging;
    const open = item.state === 'checking' || item.state === 'review';
    if (open && help?.state === 'needed') {
      card.querySelector('.badge')!.textContent = 'With us';
      card.append(element('p', 'Got it! We’ll take it from here. We’re sorting out the packaging and there’s nothing for you to do.'));
    }
    if (help?.state === 'done' && help.changes) card.append(element('p', 'We tidied up the packaging: ' + help.changes.join('; ')));
    if (help?.question && (open || help.answer)) {
      const question = element('p', help.question);
      question.className = 'quoted';
      question.dir = 'auto';
      card.append(element('strong', 'We have one question'), question);
      if (help.answer) card.append(element('p', 'Thanks, we have your answer.'));
      else card.append(reply(item, java));
    }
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
    } else if (!reporting && (!java || form.dataset.java === 'on')) {
      card.append(button(item.state === 'approved' || item.state === 'superseded' ? 'Send an update' : 'Send a new file', () => submission.resend(item)));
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
      const confirmed = !isJava(item) && publication(item as Ticket, gallery);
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
    submission.know(items, data.packaging ? data.user?.login : undefined);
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
