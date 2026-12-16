import { Component, createRef } from 'preact'
import { useMessages } from '../i18n'
import { ProjectGrid } from './ProjectGrid'
import type { GridProps } from './ProjectGrid'

export const WORK_LIST_STEP = 12
/** Start loading before the end is on screen, so scrolling and tabbing rarely reach it. */
const LOAD_AHEAD = '800px 0px'

type Props = Omit<GridProps, 'order'> & {
  /** Works drawn before any scrolling. */
  initial?: number
  /** Identifies the filters and sort. A new value starts over from the first works. */
  view: string
}
type Anchor = { id: string; top: number }

/** Page position of a card, ignoring the transforms of a running reorder animation. */
const cardTop = (card: HTMLElement) => (card.offsetParent?.getBoundingClientRect().top ?? 0) + card.offsetTop

/**
 * Draws an already filtered and sorted list a step at a time as its end nears.
 * The drawn part is always the head of that one list, so steps cannot repeat or skip works.
 */
export class WorkList extends Component<Props, { limit: number }> {
  private root = createRef<HTMLDivElement>()
  private end = createRef<HTMLDivElement>()
  private observer?: IntersectionObserver
  /** Cards on screen before a data update, which can also resize sections above the list. */
  private before?: Anchor[]
  private unsubscribe?: () => void
  private anchor?: Anchor
  /** Where the reader was when a work opened over the list. */
  private opened?: Anchor
  private focusFrom?: number
  state = { limit: this.props.initial ?? WORK_LIST_STEP }

  private more = () => this.setState(({ limit }) => ({ limit: limit + WORK_LIST_STEP }))

  private cards = () => [...this.root.current?.querySelectorAll<HTMLElement>('.work-grid > li') ?? []]

  componentDidMount() {
    if (typeof IntersectionObserver === 'function') {
      this.observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting && entry.target === this.end.current)) this.more()
      }, { rootMargin: LOAD_AHEAD })
    }
    this.unsubscribe = this.props.runtime.subscribe(() => { this.before = this.cardsInView() })
    this.watchEnd()
  }

  /** Cards on screen once the list has scrolled past its start, the best one to hold still first. */
  private cardsInView(): Anchor[] {
    const cards = this.cards()
    if (!cards.length || cards[0].getBoundingClientRect().top >= 0) return []
    const visible = cards.filter(card => {
      const { top, bottom } = card.getBoundingClientRect()
      return bottom > 0 && top < window.innerHeight
    })
    const best = visible.find(card => card.contains(document.activeElement))
      ?? visible.find(card => card.getBoundingClientRect().top >= 0)
    return (best ? [best, ...visible.filter(card => card !== best)] : visible)
      .map(card => ({ id: card.dataset.project!, top: cardTop(card) }))
  }

  private keepInPlace({ id, top }: Anchor) {
    const card = this.cards().find(card => card.dataset.project === id)
    const moved = card ? cardTop(card) - top : 0
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'instant' })
  }

  componentWillReceiveProps(next: Props) {
    const before = this.before
    this.before = undefined
    this.anchor = before?.[0]
    if (next.view !== this.props.view) {
      this.anchor = undefined
      this.setState({ limit: next.initial ?? WORK_LIST_STEP })
      return
    }
    const { projects } = this.props
    const { limit } = this.state
    const shown = Math.min(limit, projects.length)
    if (projects.slice(0, shown).every((project, index) => project.projectId === next.projects[index]?.projectId)) return
    // Works synced in above the reader must not push away the card being read.
    const positions = new Map(next.projects.map((project, index) => [project.projectId, index]))
    const inView = before ?? this.cardsInView()
    this.anchor = inView.find(({ id }) => id === this.opened?.id && positions.has(id)) ?? inView.find(({ id }) => positions.has(id))
    if (!this.anchor) return
    const { id } = this.anchor
    const moved = positions.get(id)! - projects.findIndex(project => project.projectId === id)
    if (moved > 0) this.setState({ limit: limit + moved })
  }

  componentDidUpdate(previous: Props) {
    const { impressionsActive } = this.props
    const { focusFrom } = this
    const anchor = this.opened ?? this.anchor
    if (anchor) this.keepInPlace(anchor)
    this.anchor = this.focusFrom = undefined
    if (impressionsActive) this.opened = undefined
    else if (previous.impressionsActive) this.opened = this.cardsInView()[0]
    // The button moves down or goes away; continue from the first added work.
    if (focusFrom !== undefined) this.cards()[focusFrom]?.querySelector<HTMLElement>('.card-title')?.focus({ preventScroll: true })
    this.watchEnd()
  }

  componentWillUnmount() {
    this.unsubscribe?.()
    this.observer?.disconnect()
  }

  /** Observing again reports the current state, so short steps keep loading until the screen is filled. */
  private watchEnd() {
    this.observer?.disconnect()
    if (this.end.current && this.props.impressionsActive) this.observer?.observe(this.end.current)
  }

  render(props: Props, { limit }: { limit: number }) {
    const { projects } = props
    const shown = projects.slice(0, limit)
    return <div class="work-list" ref={this.root}>
      <ProjectGrid {...props} projects={shown} order={shown.map(project => project.projectId).join(',')} />
      {shown.length < projects.length && (typeof IntersectionObserver === 'function'
        ? <div class="work-list-end" aria-hidden="true" ref={this.end} />
        : <MoreButton onClick={() => { this.focusFrom = shown.length; this.more() }} />)}
    </div>
  }
}

function MoreButton({ onClick }: { onClick(): void }) {
  return <button type="button" class="work-list-more" onClick={onClick}>{useMessages().showMore}</button>
}
