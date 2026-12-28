import { Component, createRef } from 'preact'
import { LanguageContext } from '../i18n'
import { createImpressionObserver } from '../lib/impressions'
import { observeCenteredCards } from '../lib/centeredCards'
import { projectHighlights } from '../lib/highlights'
import type { Language } from '../lib/languages'
import { DEFAULT_AMBIENT_SIZE } from '../lib/localPreferences'
import type { GroupView } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord, ReviewRecord, StatsMetric } from '../lib/wires'
import { personId } from '../lib/wires'
import { animateCards, MAX_FLIP_ITEMS, measureCards, reducedMotionQuery } from '../styles/motion'
import { CardAmbient, ambientPointerQuery } from './CardAmbient'
import { FlowingReviews } from './FlowingReviews'
import type { FlowItem } from './FlowingReviews'
import { ProjectCard } from './ProjectCard'

export const MESSAGE_HOVER_MS = 80

export interface GridProps {
  projects: ProjectRecord[]
  newProjects?: ReadonlySet<string>
  awaitingFeedback?: ReadonlySet<string>
  order: string
  label: string
  groupFor(project: ProjectRecord): GroupView | undefined
  trackProject(id: string, metric: StatsMetric): void
  impressionsActive: boolean
  runtime: Runtime
}

export class ProjectGrid extends Component<GridProps, { finePointer: boolean; centeredProject?: string }> {
  private grid = createRef<HTMLUListElement>()
  private motion = window.matchMedia(reducedMotionQuery)
  private ambientPointer = window.matchMedia(ambientPointerQuery)
  state: { finePointer: boolean; centeredProject?: string } = { finePointer: this.ambientPointer.matches }
  private animations: Animation[] = []
  private hasShown = false
  private impressions?: ReturnType<typeof createImpressionObserver>
  private centered?: ReturnType<typeof observeCenteredCards>

  private watchCentered() {
    if (this.state.finePointer || !this.props.impressionsActive) {
      this.centered?.dispose()
      this.centered = undefined
      return
    }
    this.centered ??= observeCenteredCards(target => this.setState({ centeredProject: target?.closest<HTMLElement>('[data-project]')?.dataset.project }))
    this.centered.setTargets(this.grid.current!.querySelectorAll<HTMLElement>(':scope > li > .work-card > .work-visual'))
  }

  private watchImpressions() {
    this.impressions?.setTargets(this.props.impressionsActive ? this.grid.current!.children : [])
  }

  private cancelAnimations = () => {
    for (const animation of this.animations) animation.cancel()
    this.animations = []
    this.grid.current?.removeAttribute('data-ambient-moving')
  }

  private onMotionChange = () => {
    if (this.motion.matches) this.cancelAnimations()
  }

  private onPointerChange = () => this.setState({ finePointer: this.ambientPointer.matches })

  componentDidMount() {
    this.motion.addEventListener('change', this.onMotionChange)
    this.ambientPointer.addEventListener('change', this.onPointerChange)
    this.play(new Map())
    this.impressions = createImpressionObserver(target => {
      const id = (target as HTMLElement).dataset.project
      if (id) this.props.trackProject(id, 'impression')
    })
    this.watchImpressions()
    this.watchCentered()
  }

  getSnapshotBeforeUpdate(previous: GridProps) {
    const grid = this.grid.current
    if (!grid || previous.order === this.props.order || this.motion.matches ||
      Math.max(previous.projects.length, this.props.projects.length) > MAX_FLIP_ITEMS) return
    // Include in-flight transforms so a second update starts where the cards are now.
    return measureCards(grid)
  }

  componentDidUpdate(previous: GridProps, previousState: typeof this.state, before?: ReturnType<typeof measureCards>) {
    if (previous.order !== this.props.order || previous.impressionsActive !== this.props.impressionsActive) this.watchImpressions()
    if (previous.order !== this.props.order || previous.impressionsActive !== this.props.impressionsActive ||
      previousState.finePointer !== this.state.finePointer) this.watchCentered()
    if (previous.order === this.props.order) return
    this.cancelAnimations()
    this.play(before)
  }

  componentWillUnmount() {
    this.impressions?.dispose()
    this.centered?.dispose()
    this.motion.removeEventListener('change', this.onMotionChange)
    this.ambientPointer.removeEventListener('change', this.onPointerChange)
    this.cancelAnimations()
  }

  private play(before?: ReturnType<typeof measureCards>) {
    const grid = this.grid.current
    if (!grid || this.props.projects.length === 0) return
    if (before) this.animations = animateCards(grid, before, !this.hasShown, this.motion.matches)
    if (this.animations.length) {
      // FLIP transforms temporarily create per-item stacking contexts. Hide
      // the glow until they settle so it never paints over a neighbor's card.
      grid.dataset.ambientMoving = ''
      const current = this.animations
      void Promise.allSettled(current.map(animation => animation.finished)).then(() => {
        if (this.animations === current) grid.removeAttribute('data-ambient-moving')
      })
    }
    this.hasShown = true
  }

  render({ projects, newProjects, awaitingFeedback, label, groupFor, trackProject, runtime, impressionsActive }: GridProps) {
    const reviews = runtime.getCatalog().reviews
    return <ul class="work-grid" aria-label={label} hidden={!projects.length} data-ambient-enabled={impressionsActive}
      data-ambient-size={runtime.preferences.get().ambientSize?.value ?? DEFAULT_AMBIENT_SIZE} ref={this.grid}>
      {projects.map(project => <ProjectGridItem key={project.projectId} project={project}
        isNew={newProjects?.has(project.projectId)}
        awaitsFeedback={awaitingFeedback?.has(project.projectId)}
        hoverEnabled={impressionsActive && this.state.finePointer}
        mobileActive={impressionsActive && !this.state.finePointer && this.state.centeredProject === project.projectId}
        reviews={reviews?.get(project.projectId)}
        group={groupFor(project)} runtime={runtime}
        onOpen={() => trackProject(project.projectId, 'click')} />)}
    </ul>
  }
}

type ItemProps = Parameters<typeof ProjectCard>[0] & { hoverEnabled: boolean; mobileActive: boolean; reviews?: ReviewRecord[] }

// Project records are immutable snapshots. Cache separately by language and
// let old snapshots be collected; never extract text for an inactive card.
const highlightsByProject = new WeakMap<ProjectRecord, Map<Language, FlowItem[]>>()
function highlightsFor(project: ProjectRecord, language: Language): FlowItem[] {
  let byLanguage = highlightsByProject.get(project)
  if (!byLanguage) highlightsByProject.set(project, byLanguage = new Map())
  let items = byLanguage.get(language)
  if (!items) {
    items = (project.highlights?.length ? project.highlights : projectHighlights(project, language)).map((text, index) => ({ key: `highlight:${index}:${text}`, text, kind: 'highlight' }))
    byLanguage.set(language, items)
  }
  return items
}

class ProjectGridItem extends Component<ItemProps, { active: boolean }> {
  static contextType = LanguageContext
  declare context: Language
  private flowItems: FlowItem[] = []
  private card = createRef<HTMLLIElement>()
  private hovered = false
  private focused = false
  private dwell?: ReturnType<typeof setTimeout>
  state = { active: false }

  private activate = () => {
    clearTimeout(this.dwell)
    if (this.props.hoverEnabled) this.setState({ active: true })
  }

  private leave = () => {
    if (this.hovered || this.focused) return
    clearTimeout(this.dwell)
    this.setState({ active: false })
  }

  componentDidUpdate(previous: ItemProps) {
    if (previous.hoverEnabled && !this.props.hoverEnabled) {
      this.hovered = this.focused = false
      clearTimeout(this.dwell)
      this.setState({ active: false })
    }
  }

  componentWillUnmount() {
    clearTimeout(this.dwell)
  }

  render({ hoverEnabled, mobileActive, reviews, ...cardProps }: ItemProps, { active }: { active: boolean }) {
    const flowActive = mobileActive || hoverEnabled && active
    if (flowActive) {
      // Messages and highlights share one shuffled bag, so both keep flowing.
      this.flowItems = [...(reviews ?? []).map((record): FlowItem => ({
        key: `message:${personId(record)} ${record.reviewId}`, text: record.text, kind: 'message',
      })), ...highlightsFor(cardProps.project, this.context)]
    }
    return <li ref={this.card} data-project={cardProps.project.projectId} data-ambient-active={mobileActive}
      onPointerEnter={hoverEnabled ? event => {
        if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
        this.hovered = true
        clearTimeout(this.dwell)
        this.dwell = setTimeout(this.activate, MESSAGE_HOVER_MS)
      } : undefined}
      onPointerLeave={hoverEnabled ? () => { this.hovered = false; this.leave() } : undefined}
      onFocusIn={hoverEnabled ? event => {
        // Pointer-driven focus should not keep the messages flowing after leaving.
        if (this.hovered && !(event.target instanceof HTMLElement && event.target.matches(':focus-visible'))) return
        this.focused = true
        this.activate()
      } : undefined}
      onFocusOut={hoverEnabled ? event => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        this.focused = false
        this.leave()
      } : undefined}>
      <ProjectCard {...cardProps} caption={!!this.flowItems.length && <FlowingReviews active={flowActive} items={this.flowItems} />} />
      <CardAmbient card={this.card} />
    </li>
  }
}
