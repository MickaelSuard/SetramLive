import { Check, Share2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { linkTo } from '../utils/sheets'
import type { Selection } from '../utils/sheets'

/** Sends the address of a sheet with the phone's own menu, or copies it. */
export function ShareButton({ selection, title }: { selection: Selection; title: string }) {
  const [said, setSaid] = useState<string>()
  useEffect(() => { if (!said) return; const timer = window.setTimeout(() => setSaid(undefined), 4_000); return () => window.clearTimeout(timer) }, [said])
  async function share() {
    const url = window.location.origin + linkTo(selection)
    if (navigator.share) {
      try { await navigator.share({ title, url }); return } catch (error) { if ((error as Error).name === 'AbortError') return }
    }
    try { await navigator.clipboard.writeText(url); setSaid('Lien copié') } catch { setSaid('Copie l’adresse de la page') }
  }
  return (
    <>
      <button type="button" className="icon-button share" aria-label="Partager" title="Partager" onClick={share}>{said === 'Lien copié' ? <Check size={20} aria-hidden="true" /> : <Share2 size={20} aria-hidden="true" />}</button>
      <span className="share-said" role="status">{said}</span>
    </>
  )
}
