/**
 * Read a network that publishes one camera list per district.
 *
 * Asking for every district at once makes some operators drop connections:
 * Caltrans dropped 5 of 12 on 2026-12-24, and still 1 to 3 when asked for four
 * at a time. A list that is lost takes its cameras off the map until the next
 * refresh, so ask for a few at a time and give the lost ones a second try.
 */
const AT_ONCE = 4;
const AT_ONCE_AGAIN = 2;

async function few(items, load, atOnce) {
  const settled = [];
  let next = 0;
  let answered = false;
  let failed = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      // The first few all failing means the operator is down: do not make
      // everybody else's cameras wait for one time-out after another.
      if (!answered && failed >= atOnce) {
        settled[index] = {
          status: 'rejected',
          reason: new Error('not asked: the operator does not answer'),
        };
        continue;
      }
      try {
        settled[index] = {
          status: 'fulfilled',
          value: await load(items[index]),
        };
        answered = true;
      } catch (reason) {
        settled[index] = { status: 'rejected', reason };
        failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  return settled;
}

/**
 * @template T
 * @param {string[]|number[]} districts
 * @param {(district: any) => Promise<T>} load
 * @returns {Promise<PromiseSettledResult<T>[]>} In the order of `districts`,
 *   like `Promise.allSettled`.
 */
export async function eachDistrict(districts, load) {
  const settled = await few(districts, load, AT_ONCE);
  const lost = settled.flatMap(({ status }, index) =>
    status === 'rejected' ? [index] : [],
  );
  if (!lost.length || lost.length === districts.length) return settled;
  const again = await few(
    lost,
    (index) => load(districts[index]),
    AT_ONCE_AGAIN,
  );
  lost.forEach((index, n) => {
    settled[index] = again[n];
  });
  return settled;
}

/** Mark a list of which some districts are missing, for the catalog. */
export function markIncomplete(cameras, settled) {
  if (settled.some(({ status }) => status === 'rejected'))
    Object.defineProperty(cameras, 'incomplete', { value: true });
  return cameras;
}
