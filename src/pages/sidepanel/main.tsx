import { render } from 'preact'
import '../../ui-kit/tokens.css'
import '../../ui-kit/components.css'
import '../../reader/reader.css'
import './sidepanel.css'
import { SidePanel } from './SidePanel'

render(<SidePanel />, document.getElementById('app')!)
