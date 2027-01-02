// Only enhance the native video controls once scripting is available.
const videos = document.querySelectorAll<HTMLVideoElement>('[data-clip] video, .promo-video');
let pending: AbortController | undefined;

for (const video of videos) {
  video.addEventListener('play', () => {
    if (video.paused) return;
    pending?.abort();
    // The title reel on the home page can still be playing out of view.
    for (const other of videos) if (other !== video && !other.paused) other.pause();
  });
}

for (const player of document.querySelectorAll<HTMLElement>('[data-clip]')) {
  const video = player.querySelector('video')!;
  const src = video.src;
  const start = player.querySelector<HTMLButtonElement>('.start')!;
  const chapters = player.querySelector<HTMLElement>('.chapters');
  const loading = player.querySelector<HTMLElement>('.loading')!;
  const jumps = [...player.querySelectorAll<HTMLButtonElement>('[data-start]')];
  let objectUrl: string | undefined;
  let target = 0;

  function select(scene?: HTMLButtonElement) {
    for (const button of jumps) {
      if (button === scene) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  }

  function unload() {
    // Calling load() with a source would request it again, even with preload=none.
    video.removeAttribute('src');
    video.load();
  }

  function reset() {
    loading.hidden = true;
    video.controls = false;
    start.hidden = false;
    select();
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
    }
    if (video.src !== src) video.src = src;
  }

  function play(time: number) {
    loading.hidden = true;
    start.hidden = true;
    video.controls = true;
    video.currentTime = time;
    video.play().catch((error) => {
      // Leave native controls available if the browser wants a second gesture.
      if (error.name !== 'NotAllowedError' && video.paused && !video.error && loading.hidden) reset();
    });
  }

  async function jumpTo(button: HTMLButtonElement) {
    target = Number(button.dataset.start);
    if (!target || objectUrl || (video.seekable.length && video.seekable.end(0) >= target)) {
      pending?.abort();
      play(target);
      return;
    }

    // Pages can return the entire MP4 (200) for a byte range. Chromium then
    // clamps a cold seek to zero. Probe only on a requested jump, and reuse a
    // full response as a seekable blob. Normal Play always streams directly.
    select(button);
    if (!loading.hidden) return; // a second choice just updates the target
    pending?.abort();
    const request = new AbortController();
    pending = request;
    request.signal.addEventListener('abort', reset, { once: true });
    start.hidden = true;
    loading.hidden = false;
    video.controls = false;
    unload();
    try {
      const response = await fetch(src, { headers: { Range: 'bytes=0-0' }, signal: request.signal });
      if (!response.ok) throw new Error('Video unavailable');
      if (response.status === 200) {
        const data = await response.blob();
        if (request.signal.aborted) return;
        objectUrl = URL.createObjectURL(data);
      }
      if (!request.signal.aborted) {
        video.src = objectUrl ?? src;
        play(target);
      }
    } catch {
      if (!request.signal.aborted) fail();
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  function fail() {
    reset();
    start.hidden = true;
    if (chapters) chapters.hidden = true;
    player.querySelector<HTMLElement>('.failed')!.hidden = false;
  }

  start.addEventListener('click', () => {
    pending?.abort();
    play(0);
    video.focus({ preventScroll: true });
  });
  loading.querySelector('button')!.addEventListener('click', () => {
    pending?.abort();
    start.focus({ preventScroll: true });
  });
  if (chapters) {
    chapters.hidden = false;
    for (const jump of jumps) jump.addEventListener('click', () => jumpTo(jump));
    video.addEventListener('timeupdate', () => {
      // Restoring the poster also emits a timeupdate at zero.
      if (!video.controls || video.ended) return;
      select(jumps.findLast((b) => video.currentTime >= Number(b.dataset.start)));
    });
  }
  video.addEventListener('ended', () => {
    const focused = document.activeElement === video;
    unload();
    reset();
    if (focused) start.focus({ preventScroll: true });
  });
  video.addEventListener('error', fail);
  reset();
}
