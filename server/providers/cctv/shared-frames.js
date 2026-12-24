/**
 * One picture per camera, however many people watch it.
 *
 * Every viewer's page asks for a camera's picture again and again. Without this
 * each of those requests went on to the road agency that runs the camera, so
 * thirty people watching one fire cost it thirty times the traffic. Requests
 * for the same picture within a few seconds now share one answer. A failure is
 * shared only by those already waiting for it: the camera may be back.
 *
 * @template T
 * @param {{ ttlMs?: number, limit?: number, now?: () => number }} [options]
 *   `limit` is the number of pictures held at once; the oldest goes first.
 * @returns {(url: string, load: () => Promise<T>) => Promise<T>}
 */
export function createSharedFrames({
  ttlMs = 5_000,
  limit = 60,
  now = Date.now,
} = {}) {
  const held = new Map();
  return function frame(url, load) {
    const known = held.get(url);
    // An answer still on its way is shared for as long as it takes.
    if (known && (!known.at || now() - known.at < ttlMs)) return known.answer;
    const entry = { at: 0, answer: null };
    entry.answer = load().then((picture) => {
      entry.at = now();
      if (!picture) held.delete(url);
      for (const [key, { at }] of held)
        if (at && now() - at >= ttlMs) held.delete(key);
      return picture;
    });
    entry.answer.catch(() => held.delete(url));
    held.delete(url);
    held.set(url, entry);
    if (held.size > limit) held.delete(held.keys().next().value);
    return entry.answer;
  };
}
