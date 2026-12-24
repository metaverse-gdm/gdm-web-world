import { render } from 'preact'
import './styles/tokens.css'
import '@tik-choco/mistvault/ui.css'
import './styles/markdown.css'
import './styles/app.css'
import './styles/home.css'
import './styles/works.css'
import './styles/library.css'
import './styles/library-make.css'
import { App } from './app'
import { initLastVisit } from './lib/lastVisit'
import { receiveVaultLink } from './lib/vault/vaultLink'

const root = document.getElementById('app')
if (root) {
  initLastVisit()
  receiveVaultLink()
  render(<App />, root)
}
