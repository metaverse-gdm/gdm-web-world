import { render } from 'preact'
import './styles/tokens.css'
import '@tik-choco/mistvault/ui.css'
import './styles/markdown.css'
import './styles/app.css'
import './styles/home.css'
import { App } from './app'
import { initLastVisit } from './lib/lastVisit'

const root = document.getElementById('app')
if (root) {
  initLastVisit()
  render(<App />, root)
}
