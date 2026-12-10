import { useState } from 'react'
import Button from '../../components/ui/Button'
import Modal from '../../components/ui/Modal'
import { rankPracticeBids } from './awardPractice'

const field = 'mt-1 block w-full rounded border border-border-muted bg-surface px-2 py-2 text-sm text-navy'
const newBids = () => ['Fictional bidder A', 'Fictional bidder B', 'Fictional bidder C'].map((label) => ({ label, quality: '', price: '' }))

export default function AwardCriteriaPractice({ onClose }) {
  const [criterion, setCriterion] = useState('MEARB')
  const [budget, setBudget] = useState('')
  const [minimum, setMinimum] = useState('70')
  const [priceWeight, setPriceWeight] = useState('30')
  const [bids, setBids] = useState(newBids)
  const [stage, setStage] = useState('quality')
  const [result, setResult] = useState(null)
  const qualityComplete = bids.every(({ quality }) => quality !== '' && Number(quality) >= 0 && Number(quality) <= 100)
  const leader = Math.max(...bids.map(({ quality }) => Number(quality)))
  const tied = bids.filter(({ quality }) => Number(quality) === leader).length > 1
  const canEnterPrice = (bid) => stage !== 'quality' && (criterion === 'MEARB'
    ? Number(bid.quality) >= Number(minimum) : !tied && Number(bid.quality) === leader)
  const update = (index, key, value) => setBids((current) => current.map((bid, row) => row === index ? { ...bid, [key]: value } : bid))

  return <Modal title="MEARB and MARB practice worksheet" subtitle="For fictional data. Results stay in this worksheet." onClose={onClose}>
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault()
      if (stage === 'quality') setStage('price')
      else setResult(rankPracticeBids(bids, { criterion, budget: Number(budget), minimum: Number(minimum), priceWeight: Number(priceWeight) }))
    }}>
      <label className="block text-sm">Award criterion<select value={criterion} disabled={stage !== 'quality'} onChange={(event) => setCriterion(event.target.value)} className={field}>
        <option value="MEARB">MEARB · combined quality and price</option><option value="MARB">MARB · highest technical rating</option>
      </select></label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-sm">Approved budget (₱)<input className={field} required type="number" min="0.01" step="0.01" value={budget} disabled={stage !== 'quality'} onChange={(event) => setBudget(event.target.value)} /></label>
        {criterion === 'MEARB' && <>
          <label className="text-sm">Minimum quality score<input className={field} required type="number" min="0" max="100" step="0.01" value={minimum} disabled={stage !== 'quality'} onChange={(event) => setMinimum(event.target.value)} /></label>
          <label className="text-sm">Price weight (%)<input className={field} required type="number" min="15" max="40" step="0.01" value={priceWeight} disabled={stage !== 'quality'} onChange={(event) => setPriceWeight(event.target.value)} /></label>
        </>}
      </div>
      {bids.map((bid, index) => <div className="grid grid-cols-2 items-end gap-2 border-t border-border-muted pt-2" key={bid.label}>
        <label className="text-sm">{bid.label} quality score<input required type="number" min="0" max="100" step="0.01" className={field} disabled={stage !== 'quality'} value={bid.quality} onChange={(event) => update(index, 'quality', event.target.value)} /></label>
        {canEnterPrice(bid) ? <label className="text-sm">{bid.label} price (₱)<input type="number" min="0.01" step="0.01" className={field} value={bid.price} onChange={(event) => { setResult(null); update(index, 'price', event.target.value) }} /></label>
          : <p className="p-2 text-sm text-text-secondary">Price sealed</p>}
      </div>)}
      {result?.message && <p role="status" className="text-sm text-text-secondary">{result.message}</p>}
      {result?.rows && <ol aria-label="Practice ranking" className="list-decimal space-y-1 pl-5 text-sm">
        {result.rows.map((row) => <li key={row.label}>{row.label} · Score {row.total.toFixed(2)}</li>)}
      </ol>}
      <div className="flex flex-wrap justify-end gap-2">
        {stage !== 'quality' && <Button type="button" variant="secondary" onClick={() => {
          setBids((current) => current.map((bid) => ({ ...bid, price: '' }))); setResult(null); setStage('quality')
        }}>Edit quality scores</Button>}
        <Button type="submit" disabled={!qualityComplete}>{stage === 'quality' ? 'Lock quality scores' : 'Calculate practice ranking'}</Button>
      </div>
    </form>
  </Modal>
}
