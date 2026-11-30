import { Component, createRef } from 'preact'
import { reducedMotionQuery } from '../styles/motion'

export const MESSAGE_FADE_MS = 280
const FLOW_DIRECTION: 'rtl' | 'ltr' = 'rtl'
const FLOW_SPEED = 70
const SPEED_JITTER = .15
const LANE_GAP = 20
export interface FlowItem { key: string; text: string; kind: 'message' | 'highlight' }

interface Props {
  active: boolean
  items: FlowItem[]
  rng?: () => number
}

interface Flight {
  element: HTMLSpanElement
  animation: Animation
  lane: number
  width: number
  safeAfter: number
}

// A shuffled bag visits every caption (messages and highlights) before repeating, even across activations.
export class FlowingReviews extends Component<Props, { key?: string; visible: boolean; flowing: boolean }> {
  state: { key?: string; visible: boolean; flowing: boolean } = { visible: false, flowing: false }
  private timer?: ReturnType<typeof setTimeout>
  private bag: string[] = []
  private last?: string
  private motion = window.matchMedia(reducedMotionQuery)
  private track = createRef<HTMLDivElement>()
  private flights = new Set<Flight>()
  private lanes = new Map<number, Flight>()

  private random = () => (this.props.rng ?? Math.random)()
  private between = (min: number, max: number) => min + this.random() * (max - min)

  private refill() {
    this.bag = this.props.items.map(item => item.key)
    for (let i = this.bag.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1))
      ;[this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]]
    }
    if (this.bag.length > 1 && this.bag[0] === this.last) {
      const j = 1 + Math.floor(this.random() * (this.bag.length - 1))
      ;[this.bag[0], this.bag[j]] = [this.bag[j], this.bag[0]]
    }
  }

  private schedule(callback: () => void, delay: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(callback, delay)
  }

  private nextRecord() {
    const available = new Set(this.props.items.map(item => item.key))
    this.bag = this.bag.filter(key => available.has(key))
    if (!this.bag.length) this.refill()
    const key = this.bag.shift()!
    this.last = key
    return this.props.items.find(item => item.key === key)!
  }

  private showCaption = () => {
    if (!this.props.active || !this.props.items.length) return
    this.setState({ key: this.nextRecord().key, visible: true })
    this.schedule(this.hideCaption, this.between(4200, 6000))
  }

  private hideCaption = () => {
    this.setState({ visible: false })
    this.schedule(() => {
      if (!this.props.active) return
      // A lone message rests offscreen for a while rather than pulsing.
      if (this.props.items.length === 1) {
        this.setState({ key: undefined })
        this.schedule(this.showCaption, this.between(6000, 10000))
      } else this.showCaption()
    }, MESSAGE_FADE_MS)
  }

  private clearFlights() {
    for (const flight of this.flights) {
      flight.animation.onfinish = null
      flight.animation.cancel()
      flight.element.remove()
    }
    this.flights.clear()
    this.lanes.clear()
  }

  private finishFlight(flight: Flight) {
    this.flights.delete(flight)
    if (this.lanes.get(flight.lane) === flight) this.lanes.delete(flight.lane)
    flight.animation.onfinish = null
    flight.animation.cancel()
    flight.element.remove()
    if (this.props.active && this.flights.size === 0 && this.props.items.length === 1) {
      this.schedule(this.spawn, this.between(6000, 10000))
    } else if (this.props.active && this.timer === undefined) {
      this.schedule(this.spawn, this.between(600, 1800))
    }
  }

  private spawn = () => {
    this.timer = undefined
    const track = this.track.current
    if (!track || !this.props.active || !this.props.items.length) return
    if (this.props.items.length === 1 && this.flights.size) return
    const width = track.offsetWidth
    // The 16:9 cover can have a shallow ticker on desktop, especially with a
    // centered Play overlay. Only launch into lanes whose text fits the band.
    const lanes = (track.offsetHeight >= 41 ? [0, 1] : [0]).filter(lane => {
      const tail = this.lanes.get(lane)
      // Read the animation clock, not wall time (which can lead WAAPI when
      // frames are delayed). After a resize, wait for the old flight to exit.
      return !tail || tail.width === width && Number(tail.animation.currentTime) >= tail.safeAfter
    })
    if (!lanes.length) {
      this.schedule(this.spawn, 100)
      return
    }
    const lane = lanes[Math.floor(this.random() * lanes.length)]
    const record = this.nextRecord()
    const element = document.createElement('span')
    element.className = 'review-flow-comment'
    element.dataset.lane = String(lane)
    element.dataset.kind = record.kind
    element.dir = 'auto'
    element.textContent = record.text
    track.append(element)
    const textWidth = element.offsetWidth
    const speed = FLOW_SPEED * this.between(1 - SPEED_JITTER, 1 + SPEED_JITTER)
    const duration = (width + textWidth) / speed * 1000
    const [from, to] = FLOW_DIRECTION === 'rtl' ? [width, -textWidth] : [-textWidth, width]
    const animation = element.animate([
      { transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` },
    ], { duration, easing: 'linear', fill: 'both' })
    // Allow the next comment in only after the tail clears the entry gap,
    // AND late enough that even the fastest follower cannot catch it before exit.
    const safeAfter = Math.max((textWidth + LANE_GAP) / speed * 1000,
      duration - Math.max(0, width - LANE_GAP) / (FLOW_SPEED * (1 + SPEED_JITTER)) * 1000)
    const flight = { element, animation, lane, width, safeAfter }
    this.flights.add(flight)
    this.lanes.set(lane, flight)
    animation.onfinish = () => this.finishFlight(flight)
    if (this.props.items.length > 1) this.schedule(this.spawn, this.between(600, 1800))
  }

  private begin = () => {
    if (!this.props.active || !this.props.items.length) return
    this.clearFlights()
    if (this.motion.matches || typeof HTMLElement.prototype.animate !== 'function') {
      this.setState({ flowing: false })
      this.showCaption()
    } else {
      this.setState({ key: undefined, flowing: true, visible: true }, this.spawn)
    }
  }

  private start() {
    this.refill()
    this.schedule(this.begin, Math.max(this.state.key || this.state.flowing ? MESSAGE_FADE_MS : 0, this.between(150, 600)))
  }

  private stop() {
    // Freeze in place while the layer fades, then cancel and remove every flight.
    for (const flight of this.flights) flight.animation.pause()
    this.setState({ visible: false })
    this.schedule(() => {
      this.clearFlights()
      this.setState({ key: undefined, flowing: false })
    }, MESSAGE_FADE_MS)
  }

  private onMotionChange = () => {
    clearTimeout(this.timer)
    this.clearFlights()
    this.setState({ key: undefined, flowing: false, visible: false }, () => {
      if (this.props.active) this.start()
    })
  }

  componentDidMount() {
    this.motion.addEventListener('change', this.onMotionChange)
    if (this.props.active) this.start()
  }

  componentDidUpdate(previous: Props) {
    const { active, items } = this.props
    if (active && previous.items !== items && (previous.items.length !== items.length ||
      items.some((item, i) => item.key !== previous.items[i].key || item.text !== previous.items[i].text || item.kind !== previous.items[i].kind))) {
      // Never leave a highlight in flight when a real message arrives (or
      // stale translated text when the selected language changes).
      clearTimeout(this.timer)
      this.clearFlights()
      this.setState({ key: undefined, flowing: false, visible: false }, () => {
        if (this.props.active && this.props.items.length) this.start()
      })
    } else if (previous.active !== active) {
      if (active && items.length) this.start()
      else this.stop()
    }
  }

  componentWillUnmount() {
    clearTimeout(this.timer)
    this.clearFlights()
    this.motion.removeEventListener('change', this.onMotionChange)
  }

  render({ active, items }: Props, { key, visible, flowing }: typeof this.state) {
    const record = key && items.find(item => item.key === key)
    return flowing || record ? <div class="review-ticker" data-active={active && visible} aria-hidden="true">
      {flowing ? <div class="review-flow-track" ref={this.track} /> : record && <span class="review-caption" data-kind={record.kind} dir="auto">{record.text}</span>}
    </div> : null
  }
}
