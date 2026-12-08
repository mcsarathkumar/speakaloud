import { render } from 'preact'
import '../../ui/kit/tokens.css'
import '../../ui/kit/components.css'
import './library.css'
import { Library } from './Library'

render(<Library />, document.getElementById('app')!)
