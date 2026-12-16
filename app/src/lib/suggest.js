// The first model to offer on this PC.
export const runs = (m) => ['gpu', 'partial', 'ram'].includes(m.fit);
/** 2 GB on top: some picks bring a drafter and an image reader. */
export const room = (m, free) => m.downloaded || m.bytes + 2 * 2 ** 30 < free;

/** Up to three picks, the best first: the strongest that runs on the card whole, or the smallest without such a card.
 *  Then one smaller and one stronger. */
export function suggest(picks, free) {
  // strongest first. Not the 15B: the 9B codes better and needs less (service/catalog.mjs)
  const all = ['35B', '25B', '9B', '4B', '2B'].map((s) => picks.find((p) => p.engine === 'llama' && p.size === s)).filter((p) => p && runs(p) && room(p, free));
  const i = all.findIndex((p) => p.fit === 'gpu'), at = i < 0 ? all.length - 1 : i;
  const others = [all[at + 1], i < 0 ? all[at - 1] : all[0], all[at + 2], all[at - 2]].filter((p) => p && p !== all[at]);
  return [all[at], ...new Set(others)].filter(Boolean).slice(0, 3);
}
