import { Component } from 'react'
import type { ReactNode } from 'react'

/** Anything unforeseen while drawing would otherwise leave a blank page. */
export class SafetyNet extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  render() {
    if (!this.state.broken) return this.props.children
    return (
      <div className="broken" role="alert">
        <p>Quelque chose s’est mal passé.</p>
        <button type="button" onClick={() => window.location.reload()}>Recharger la page</button>
      </div>
    )
  }
}
