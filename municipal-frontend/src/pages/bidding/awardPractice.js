export function rankPracticeBids(bids, { criterion, budget, minimum, priceWeight }) {
  if (!(budget > 0) || !Number.isFinite(budget)) return { message: 'Enter a positive approved budget.' }
  if (bids.some(({ quality }) => quality === '' || !Number.isFinite(Number(quality)) || Number(quality) < 0 || Number(quality) > 100)) {
    return { message: 'Enter a quality score from 0 to 100 for each fictional bidder.' }
  }
  const ranked = bids.map((bid) => ({ ...bid, quality: Number(bid.quality) })).sort((left, right) => right.quality - left.quality)
  if (criterion === 'MARB') {
    const [first, second] = ranked
    if (first.quality === second?.quality) return { message: 'The highest quality score is tied. Resolve the tie under the applicable bidding rules before opening a price.' }
    if (!(Number(first.price) > 0) || !Number.isFinite(Number(first.price))) return { message: `Enter the price for the highest rated bidder, ${first.label}.` }
    return Number(first.price) <= budget
      ? { rows: [{ ...first, total: first.quality }] }
      : { message: `${first.label} exceeds the approved budget and is disqualified in this exercise.` }
  }
  if (!Number.isFinite(minimum) || minimum < 0 || minimum > 100 || !Number.isFinite(priceWeight) || priceWeight < 15 || priceWeight > 40) {
    return { message: 'Use a quality minimum from 0 to 100 and a price weight from 15% to 40%.' }
  }
  const eligible = ranked.filter(({ quality }) => quality >= minimum)
  if (!eligible.length) return { message: 'No fictional bidder met the minimum quality score.' }
  if (eligible.some(({ price }) => !(Number(price) > 0) || !Number.isFinite(Number(price)))) {
    return { message: 'Enter a positive price for each bidder that met the quality minimum.' }
  }
  const withinBudget = eligible.filter(({ price }) => Number(price) <= budget)
  if (!withinBudget.length) return { message: 'No eligible offer is within the approved budget.' }
  const lowestPrice = Math.min(...withinBudget.map(({ price }) => Number(price)))
  return { rows: withinBudget.map((row) => ({
    ...row,
    total: row.quality * (100 - priceWeight) / 100 + lowestPrice / Number(row.price) * priceWeight,
  })).sort((left, right) => right.total - left.total) }
}
