import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { documentLanguages, LanguageContext, languageNames, languages, useMessages } from '../i18n'
import type { Language } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { getDisplayName, getProfile } from '../lib/identity'
import { emptyDraft } from '../lib/localPreferences'
import type { Draft } from '../lib/localPreferences'
import { draftToFields, foldLegacyCover } from '../lib/draftMedia'
import { previewUrlFor } from '../lib/cover'
import { isHttpUrl, LIMITS, projectKinds, validHighlights } from '../lib/wires'
import { explicitProjectKind } from '../lib/projectKind'
import { splitHighlights } from '../lib/highlights'
import { MISTL_RELEASES_URL } from '../lib/mistlSite'
import type { ProjectFields, ProjectRecord, ProjectText } from '../lib/wires'
import { useAction } from '../hooks/useAction'
import { useMediaAccess } from '../hooks/useAdultSettings'
import { useAutoGrowTextarea } from '../hooks/useAutoGrowTextarea'
import { aiConfigured, subscribeAiSettings } from '../lib/ai/settings'
import { PostingApprovalNotice } from './PostingApprovalNotice'
import { JoinGuide } from './JoinGuide'
import { BackLink, ErrorText } from './common'
import { InfoHint } from './InfoHint'
import { BgmPreview } from './BgmPreview'
import { Icon } from './Icon'
import { LanguageSwitcher } from './LanguageSwitcher'
import type { LanguageStatus } from './LanguageSwitcher'
import { MediaEditor } from './MediaEditor'
import { ProjectPreviewDialog } from './ProjectPreview'
import { RecruitmentEditor } from './ProjectRecruitment'
import { showAdvancedSettings, showAiSettings } from './Settings'
import { Select } from './Select'
import { mergeTags, TagInput } from './TagInput'
import { ToastContext } from './Toast'
import { ValidatedForm } from './ValidatedForm'

export function ApprovalPrompt({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const action = useAction()
  const showToast = useContext(ToastContext)
  const self = runtime.getSelf()
  const pending = runtime.hasPendingApprovalRequest()
  const publicNoteId = useId()
  return <section class="content-width">
    <BackLink />
    <div class="panel">
      <JoinGuide />
      <div class="section-divider">
        <PostingApprovalNotice linked={!!self.delegation} pending={pending} publicNoteId={publicNoteId} detailed />
      </div>
      {!self.delegation && <p class="muted"><a href="#/settings" onClick={showAdvancedSettings}>{t.shareApproval}</a></p>}
      {!pending && <ValidatedForm class="form-stack section-divider" onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const data = new FormData(form)
        void action.run(async () => {
          const requested = await runtime.requestApproval(String(data.get('name') ?? '').trim(), String(data.get('message') ?? '').trim())
          form.reset()
          if (requested) showToast({ message: t.requestSaved, kind: 'status' })
        })
      }}>
        <label>{t.displayName}<input name="name" required maxLength={LIMITS.displayName} defaultValue={runtime.preferences.get().displayName?.value ?? ''} /></label>
        <label>{t.message}<textarea name="message" rows={4} maxLength={LIMITS.request}
          aria-describedby={publicNoteId} /></label>
        <ErrorText message={action.error} />
        <div><button type="submit" class="primary" disabled={action.busy}>{t.requestAccess}</button></div>
      </ValidatedForm>}
    </div>
  </section>
}

function fromProject(project: ProjectRecord): Draft {
  const { title, summary, description, lang, translations, url, gameUrl, bgmUrl, highlights, repoUrl, tags,
    thumbnailCid, thumbnailUrl, media, groupId, recruitment, vrchatWorld, contentRating, reviewQuestion, visibility } = project
  return foldLegacyCover({ title, summary, description, kind: explicitProjectKind(project), lang, translations, url: url ?? '', gameUrl, bgmUrl, highlights: highlights?.join('\n'), repoUrl: repoUrl ?? '', tags: tags.join(', '), thumbnailCid, thumbnailUrl, media, groupId,
    ...(vrchatWorld ? { vrchatWorld } : {}),
    ...(contentRating === 'adult' ? { contentRating } : {}),
    ...(reviewQuestion ? { reviewQuestion } : {}),
    ...(visibility ? { visibility } : {}),
    ...(recruitment ? { recruitment: { ...recruitment, enabled: true } } : {}) })
}

const emptyText: ProjectText = { title: '', summary: '', description: '' }
const textFor = (draft: Draft, primary: Language, language: Language): ProjectText =>
  language === primary ? draft : draft.translations?.[language] ?? emptyText
const hasText = ({ title, summary, description }: ProjectText) => !!(title.trim() || summary.trim() || description.trim())
const sameText = (a: ProjectText, b: ProjectText) => a.title === b.title && a.summary === b.summary && a.description === b.description
type TextIssue = { language: Language; field: 'title' | 'summary' }
const sections = ['basic', 'media', 'links', 'recruitment'] as const
const sectionIcons = { basic: 'edit', media: 'image', links: 'link', recruitment: 'users' } as const
type Section = typeof sections[number]
const linkFields = ['bgmUrl', 'url', 'gameUrl', 'repoUrl'] as const
type LinkField = typeof linkFields[number]
const invalidLink = (draft: Draft, field: LinkField) => {
  const value = draft[field]?.trim()
  return !!value && !isHttpUrl(value)
}
const invalidHighlights = (draft: Draft) => {
  const items = splitHighlights(draft.highlights ?? '')
  return items.length > 0 && !validHighlights(items)
}

function textIssues(fields: ProjectFields, primary: Language): TextIssue[] {
  const filled = [{ language: fields.lang ?? primary, text: fields },
    ...languages.flatMap(language => {
      const text = fields.translations?.[language]
      return text ? [{ language, text }] : []
    })]
  return filled.flatMap(({ language, text }) => (['title', 'summary'] as const)
    .filter(field => !text[field]).map(field => ({ language, field })))
}

export function ProjectForm({ runtime, project, onCreated }: {
  runtime: Runtime; project?: ProjectRecord
  /** Called for a newly posted work only, just before its page opens. */
  onCreated?(projectId: string): void
}) {
  const t = useMessages()
  const uiLanguage = useContext(LanguageContext)
  const ids = useId()
  const slot = project?.projectId ?? 'new'
  useEffect(() => runtime.presence.startDeveloping(project?.projectId), [runtime, project?.projectId])
  const baseline = project ? fromProject(project) : emptyDraft()
  const stored = runtime.preferences.get().drafts[slot]?.value
  const load = () => foldLegacyCover(runtime.preferences.get().drafts[slot]?.value ?? baseline)
  const draft = load()
  const [defaultLanguage] = useState(uiLanguage)
  const primary = draft.lang ?? [defaultLanguage, ...languages].find(language => !draft.translations?.[language]) ?? defaultLanguage
  const [tab, setTab] = useState(primary)
  const [section, setSection] = useState<Section>('basic')
  const [validated, setValidated] = useState(false)
  const [mediaInvalid, setMediaInvalid] = useState(false)
  const [mediaPending, setMediaPending] = useState(false)
  const [focusRequest, setFocusRequest] = useState<{ selector: string }>()
  const [pendingTag, setPendingTag] = useState('')
  const [pendingRole, setPendingRole] = useState('')
  const form = useAction()
  const [mediaBusy, setMediaBusy] = useState(false)
  const translation = useAction()
  const generation = useAction()
  const [configured, setConfigured] = useState(aiConfigured)
  const [needsAiSettings, setNeedsAiSettings] = useState(false)
  const [translateOpen, setTranslateOpen] = useState(false)
  const translateButton = useRef<HTMLButtonElement>(null)
  const summaryTextarea = useAutoGrowTextarea()
  const highlightsTextarea = useAutoGrowTextarea()
  const mounted = useRef(true)
  const [autoPreview, setAutoPreview] = useState<string>()
  const [previewing, setPreviewing] = useState(false)
  const update = (fields: Partial<Draft>) => runtime.preferences.setDraft(slot, { ...load(), ...fields })
  const previewAccess = useMediaAccess(draft)
  const autoUrl = !draft.media?.length && draft.contentRating !== 'adult'
    ? previewUrlFor({ url: draft.url.trim(), gameUrl: draft.gameUrl?.trim(), visibility: draft.visibility }) : undefined
  const tabId = (language: Language) => `${ids}-tab-${language}`
  const panelId = (language: Language) => `${ids}-panel-${language}`
  const sectionTabId = (value: Section) => `${ids}-section-tab-${value}`
  const sectionPanelId = (value: Section) => `${ids}-section-panel-${value}`
  const linkId = (field: LinkField) => `${ids}-${field}`
  const canTranslate = !!draft.title.trim()
  const self = runtime.getSelf().id
  const myGroups = [...runtime.getCatalog().groups.values()].filter(group => group.members.includes(self))
  // A group the author has since left is dropped rather than blocking the save.
  const groupId = myGroups.some(group => group.record.groupId === draft.groupId) ? draft.groupId : undefined
  const missingGroup = (visibility: Draft['visibility'], chosen = groupId) => visibility === 'group' && !chosen
  const groupMissing = validated && missingGroup(draft.visibility)
  const setVisibility = (visibility: Draft['visibility']) => update({ visibility,
    // With a single group there is nothing to choose.
    ...(visibility === 'group' && !groupId && { groupId: myGroups.length === 1 ? myGroups[0].record.groupId : undefined }) })
  const emptyLanguages = languages.filter(language => language !== primary && !hasText(textFor(draft, primary, language)))

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => subscribeAiSettings(() => {
    const next = aiConfigured()
    setConfigured(next)
    if (next) setNeedsAiSettings(false)
  }), [])

  useEffect(() => {
    if (stored && ('thumbnailCid' in stored || 'thumbnailUrl' in stored)) {
      const latest = runtime.preferences.get().drafts[slot]?.value
      if (latest === stored) runtime.preferences.setDraft(slot, foldLegacyCover(stored))
    }
  }, [runtime, slot, stored])

  useEffect(() => {
    if (!autoUrl) return
    const timer = setTimeout(() => setAutoPreview(autoUrl), 350)
    return () => clearTimeout(timer)
  }, [autoUrl])
  useLayoutEffect(() => {
    if (focusRequest) document.querySelector<HTMLElement>(focusRequest.selector)?.focus()
  }, [focusRequest])

  function editText(field: keyof ProjectText, value: string) {
    const current = load()
    if (tab === primary) update({ lang: primary, [field]: value })
    else update({
      lang: primary,
      translations: { ...current.translations, [tab]: { ...textFor(current, primary, tab), [field]: value } },
    })
  }

  function setOriginal(language: Language) {
    if (language === primary || translation.busy || form.busy || mediaBusy) return
    const current = load()
    const translations = { ...current.translations }
    const next = translations[language] ?? emptyText
    delete translations[language]
    // Swap only the text fields, retaining all other translations and draft data.
    translations[primary] = { title: current.title, summary: current.summary, description: current.description }
    update({ ...next, lang: language, translations })
    setTranslateOpen(false)
  }

  function translateTargets(targets: Language[], bulk: boolean) {
    if (translation.busy || form.busy || mediaBusy) return
    void translation.run(async () => {
      if (!aiConfigured()) {
        setNeedsAiSettings(true)
        return
      }
      setNeedsAiSettings(false)
      const { title, summary, description } = load()
      const source = { title, summary, description }
      if (!source.title.trim()) return
      for (const target of targets) {
        if (!mounted.current) return
        const before = textFor(load(), primary, target)
        if (hasText(before) && (bulk || !window.confirm(t.aiTranslateOverwrite(languageNames[target])))) continue
        const { translateProjectText } = await import('../lib/ai/translate')
        const translated = await translateProjectText(source, primary, target)
        if (!mounted.current) return
        const latest = load()
        if (latest.lang && latest.lang !== primary) throw new Error(t.aiTranslationChanged)
        const current = textFor(latest, primary, target)
        // Bulk never overwrites a nonempty tab, even if it was filled while
        // awaiting the provider. Single-tab confirmation covers only the text
        // that was present when the request was sent.
        if (bulk && hasText(current)) continue
        if (!sameText(before, current)) throw new Error(t.aiTranslationChanged)
        runtime.preferences.setDraft(slot, {
          ...latest, lang: primary, translations: { ...latest.translations, [target]: translated },
        })
      }
    })
  }

  function generate() {
    void generation.run(async () => {
      const { title, summary, description, highlights } = load()
      const source = { title, summary, description }
      const { generateHighlights } = await import('../lib/ai/highlights')
      const result = await generateHighlights(source)
      if (!mounted.current) return
      const latest = load()
      if (latest.highlights !== highlights || !sameText(source, latest)) throw new Error(t.aiHighlightsChanged)
      update({ highlights: result.join('\n') })
    })
  }

  const currentText = textFor(draft, primary, tab)
  const highlightCount = splitHighlights(draft.highlights ?? '').length
  const highlightCountId = `${ids}-highlights-count`
  const automatic = autoPreview === autoUrl ? autoPreview : undefined
  const issues = validated ? textIssues(draftToFields(draft, primary), primary) : []
  const missingText = (field: TextIssue['field']) => issues.some(entry => entry.language === tab && entry.field === field)
  const textIssueId = (field: TextIssue['field']) => panelId(tab) + '-' + field + '-error'
  const required = tab === primary || hasText(currentText)
  function languageStatus(language: Language): LanguageStatus {
    const text = textFor(draft, primary, language)
    const state = issues.some(entry => entry.language === language) ? 'error'
      : !hasText(text) ? 'empty' : text.title.trim() && text.summary.trim() ? 'complete' : 'partial'
    return { state, original: language === primary, mark: { error: '!', empty: '○', complete: '✓', partial: '…' }[state],
      label: `${language === primary ? t.projectForm.originalBadge + ' · ' : ''}${t.projectForm[state]}` }
  }
  const invalidLinks = linkFields.filter(field => invalidLink(draft, field))
  const sectionErrors: Record<Section, boolean> = {
    basic: issues.length > 0 || groupMissing || validated && invalidHighlights(draft), media: mediaInvalid || validated && (mediaPending || invalidLinks.includes('bgmUrl')), links: validated && invalidLinks.some(field => field !== 'bgmUrl'), recruitment: false,
  }

  function validate() {
    if (form.busy || mediaBusy || translation.busy || generation.busy) return false
    setValidated(true)
    const latest = load()
    const fields = draftToFields(latest, primary)
    const incomplete = textIssues(fields, primary)[0]
    if (incomplete) {
      setSection('basic')
      setTab(incomplete.language)
      setFocusRequest({ selector: '#' + panelId(incomplete.language) + '-' + incomplete.field })
      return false
    }
    if (missingGroup(latest.visibility)) {
      setSection('basic')
      setFocusRequest({ selector: `#${ids}-visibility-group button` })
      return false
    }
    if (invalidHighlights(latest)) {
      setSection('basic')
      setFocusRequest({ selector: '#' + ids + '-highlights' })
      return false
    }
    if (mediaInvalid || mediaPending) {
      setSection('media')
      setFocusRequest({ selector: `#${sectionPanelId('media')} .media-editor-url input:not(:disabled), #${sectionPanelId('media')} .media-editor-discard` })
      return false
    }
    const invalid = linkFields.find(field => invalidLink(latest, field))
    if (invalid) {
      setSection(invalid === 'bgmUrl' ? 'media' : 'links')
      setFocusRequest({ selector: '#' + linkId(invalid) })
      return false
    }
    return true
  }

  return <section class="content-width">
    <BackLink href={project ? `#/p/${project.projectId}` : '#/'} />
    <ValidatedForm class="panel form-stack project-form" aria-label={project ? t.edit : t.newProject} aria-busy={form.busy || mediaBusy || translation.busy || generation.busy} onValidate={validate} onSubmit={event => {
      event.preventDefault()
      if (form.busy || mediaBusy || translation.busy || generation.busy) return
      const fields = draftToFields({ ...load(), groupId }, primary, pendingTag, pendingRole)
      void form.run(async () => {
        const id = await runtime.saveProject(fields, project?.projectId)
        runtime.preferences.setDraft(slot, null)
        if (!project) onCreated?.(id)
        location.hash = `#/p/${id}`
      })
    }}>
      <div class="project-form-tabs" role="tablist" aria-label={t.projectFormTabs.label}>
        {sections.map((value, index) => <button type="button" role="tab" key={value} id={sectionTabId(value)}
          aria-controls={sectionPanelId(value)} aria-selected={section === value}
          tabIndex={section === value ? 0 : -1} data-error={sectionErrors[value]}
          onClick={() => setSection(value)} onKeyDown={event => {
            const next = event.key === 'ArrowLeft' ? (index + sections.length - 1) % sections.length
              : event.key === 'ArrowRight' ? (index + 1) % sections.length
                : event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : undefined
            if (next === undefined) return
            event.preventDefault()
            setSection(sections[next])
            document.getElementById(sectionTabId(sections[next]))?.focus()
          }}>
          <Icon name={sectionIcons[value]} /><span>{t.projectFormTabs[value]}</span>
          {sectionErrors[value] && <><span class="project-tab-error" aria-hidden="true">!</span><span class="sr-only">{t.projectFormTabs.error}</span></>}
          {value === 'recruitment' && draft.recruitment?.enabled && <><span class="project-tab-active" aria-hidden="true" /><span class="sr-only">{t.recruitment.active}</span></>}
        </button>)}
      </div>
      <fieldset disabled={form.busy || mediaBusy} class="form-stack">
        <div class="project-form-panel form-stack" role="tabpanel" id={sectionPanelId('basic')}
          aria-labelledby={sectionTabId('basic')} hidden={section !== 'basic'}>
          <div class="post-languages">
            <div class="row-between">
              <LanguageSwitcher mode="tabs" value={tab} label={t.postLanguages} onChange={language => { setTab(language); setTranslateOpen(false) }}
                tabId={tabId} panelId={panelId} status={languageStatus} />
              <span class="muted">{languageStatus(tab).mark} {t.projectForm[languageStatus(tab).state]}</span>
            </div>
            <div class="row-between">
              <strong><span class="language-original-mark" aria-hidden="true">◆</span> {t.projectForm.original(languageNames[primary])}</strong>
              <button type="button" disabled={translation.busy || tab === primary} inert={tab === primary}
                class="set-original-language" onClick={() => setOriginal(tab)}><Icon name="check" />{t.projectForm.setOriginal}</button>
            </div>
            <div class="post-translation" onKeyDown={event => {
              if (event.key === 'Escape' && translateOpen) { event.stopPropagation(); setTranslateOpen(false); translateButton.current?.focus() }
            }}>
              <div class="field-label">
                <button type="button" class="ai-field-button" ref={translateButton} aria-expanded={translateOpen && !translation.busy}
                  aria-controls={`${ids}-translate-options`} disabled={!canTranslate || translation.busy || (tab === primary && !emptyLanguages.length)}
                  onClick={() => setTranslateOpen(!translateOpen)}><Icon name="sparkles" />{t.projectForm.translation}<Icon name="chevron" /></button>
                <InfoHint>{t.aiReview}</InfoHint>
              </div>
              <div id={`${ids}-translate-options`} class="translation-options" hidden={!translateOpen || translation.busy}>
                {tab !== primary && <button type="button" disabled={!canTranslate || translation.busy}
                  onClick={() => { setTranslateOpen(false); translateTargets([tab], false) }}>{t.aiTranslateFrom(languageNames[primary])}</button>}
                <button type="button" disabled={!canTranslate || translation.busy || !emptyLanguages.length}
                  onClick={() => { setTranslateOpen(false); translateTargets(emptyLanguages, true) }}>{t.aiTranslateEmpty}</button>
              </div>
            </div>
            {translation.busy && <p role="status" class="muted">{t.aiTranslating}</p>}
            {needsAiSettings && <p class="muted" role="status">{t.aiNotConfigured} <a href="#/settings" onClick={showAiSettings}>{t.aiOpenSettings}</a></p>}
            <ErrorText message={translation.error} />
            {languages.map(language => <div key={language} role="tabpanel" id={panelId(language)}
              aria-labelledby={tabId(language)} hidden={language !== tab}>
              {language === tab && <div class="form-stack post-language-fields">
                <div class="field-label muted"><span><span class="required-mark" aria-hidden="true">*</span> {required ? t.projectForm.required : t.projectForm.optionalRequired}</span><InfoHint>{t.projectForm.requiredHint}</InfoHint></div>
                <label><span class="field-label"><Icon name="text" />{t.title}<span class="required-mark" aria-hidden="true">*</span></span><input id={panelId(tab) + '-title'} lang={documentLanguages[tab]} maxLength={LIMITS.title} required={required}
                  aria-invalid={missingText('title') || undefined}
                  aria-describedby={missingText('title') ? textIssueId('title') : undefined}
                  value={currentText.title} onInput={e => editText('title', e.currentTarget.value)} />
                  {missingText('title') && <small id={textIssueId('title')} class="error" role="alert">{t.missingPostField(languageNames[tab], t.title)}</small>}
                </label>
                <label><span class="field-label"><Icon name="alignLeft" />{t.summary}<span class="required-mark" aria-hidden="true">*</span></span><textarea ref={summaryTextarea} class="project-summary-textarea" id={panelId(tab) + '-summary'} lang={documentLanguages[tab]} rows={2} maxLength={LIMITS.summary} required={required}
                  aria-invalid={missingText('summary') || undefined}
                  aria-describedby={missingText('summary') ? textIssueId('summary') : undefined}
                  value={currentText.summary} onInput={e => editText('summary', e.currentTarget.value)} />
                  {missingText('summary') && <small id={textIssueId('summary')} class="error" role="alert">{t.missingPostField(languageNames[tab], t.summary)}</small>}
                </label>
                <div class="project-description-field">
                  <div class="row-between"><div class="field-label"><label for={`${panelId(tab)}-description`}><span class="field-label"><Icon name="alignLeft" />{t.projectForm.description}</span></label><InfoHint>{t.projectForm.markdown}</InfoHint></div>
                    <span class="muted text-count" id={`${panelId(tab)}-count`}>{currentText.description.length}/{LIMITS.description}</span></div>
                  <textarea id={`${panelId(tab)}-description`} lang={documentLanguages[tab]} rows={7} maxLength={LIMITS.description}
                    aria-describedby={`${panelId(tab)}-count`} value={currentText.description} onInput={e => editText('description', e.currentTarget.value)} />
                </div>
              </div>}
            </div>)}
          </div>
          <div class="project-kind-field">
            <span id={`${ids}-kind`}>{t.projectKind.label}</span>
            <div class="language-switcher project-kind-switcher" role="group" aria-labelledby={`${ids}-kind`}>
              <button type="button" aria-pressed={draft.kind === undefined} onClick={() => update({ kind: undefined })}>{t.projectKind.unset}</button>
              {projectKinds.map(kind => <button key={kind} type="button" aria-pressed={draft.kind === kind} onClick={() => update({ kind })}>
                <Icon name={kind === 'game' ? 'gamepad' : kind === 'tool' ? 'tool' : 'palette'} />{t.projectKind[kind]}
              </button>)}
            </div>
          </div>
          <div class="project-kind-field">
            <div class="field-label"><span id={`${ids}-visibility`}>{t.visibility.label}</span><InfoHint>{t.visibility.hint}</InfoHint></div>
            <div class="language-switcher project-kind-switcher visibility-switcher" role="group" aria-labelledby={`${ids}-visibility`} aria-describedby={`${ids}-visibility-readers`}>
              <button type="button" aria-pressed={!draft.visibility} onClick={() => setVisibility(undefined)}><Icon name="globe" />{t.visibility.public}</button>
              <button type="button" aria-pressed={draft.visibility === 'members'} onClick={() => setVisibility('members')}><Icon name="lock" />{t.visibility.members}</button>
              <button type="button" aria-pressed={draft.visibility === 'group'} disabled={!myGroups.length && draft.visibility !== 'group'}
                onClick={() => setVisibility('group')}><Icon name="users" />{t.visibility.group}</button>
            </div>
            <small id={`${ids}-visibility-readers`} class="muted">{t.visibility.readers[draft.visibility ?? 'public']}{!myGroups.length && ` ${t.visibility.needsGroup}`}</small>
            {project && !project.visibility && draft.visibility && <small class="muted" role="status">{t.visibility.alreadyPublic}</small>}
          </div>
          {draft.visibility === 'group' && myGroups.length > 0 && <div class="project-description-field" id={`${ids}-visibility-group`}>
            <Select label={t.visibility.chooseGroup} labelIcon="users" value={groupId ?? ''} onChange={value => update({ groupId: value || undefined })}
              options={[...(groupId ? [] : [{ value: '', label: '—' }]), ...myGroups.map(group => ({ value: group.record.groupId, label: group.record.name }))]} />
          </div>}
          {groupMissing && <small class="error" role="alert">{t.visibility.missingGroup}</small>}
          <div class="project-kind-field">
            <div class="field-label"><span id={`${ids}-rating`}>{t.projectForm.contentRating}</span><InfoHint>{t.projectForm.contentRatingHint}</InfoHint></div>
            <div class="language-switcher project-kind-switcher" role="group" aria-labelledby={`${ids}-rating`}>
              <button type="button" aria-pressed={draft.contentRating !== 'adult'} onClick={() => update({ contentRating: undefined })}>{t.projectForm.contentRatingAll}</button>
              <button type="button" aria-pressed={draft.contentRating === 'adult'} onClick={() => update({ contentRating: 'adult' })}>{t.projectForm.contentRatingAdult}</button>
            </div>
          </div>
          <div class="project-description-field">
            <label for={`${ids}-review-question`}>{t.projectForm.reviewQuestion}</label>
            <input id={`${ids}-review-question`} name="review-question" type="text" maxLength={LIMITS.reviewQuestion}
              aria-describedby={`${ids}-review-question-hint`} value={draft.reviewQuestion ?? ''}
              onInput={event => update({ reviewQuestion: event.currentTarget.value })} />
            <small id={`${ids}-review-question-hint`} class="muted">{t.projectForm.reviewQuestionHint}</small>
          </div>
          <TagInput tags={mergeTags([], draft.tags)} pending={pendingTag} onPendingChange={setPendingTag}
            placeholder={t.projectForm.addTag} hint={t.projectForm.tagHint} limitMessage={t.tagLimitReached(LIMITS.tags)} labelIcon="tag"
            onChange={tags => update({ tags: tags.join(', ') })} />
          <div class="project-description-field project-highlights">
            <div class="row-between">
              <div class="field-label"><label for={`${ids}-highlights`}><span class="field-label"><Icon name="sparkles" />{t.highlights}</span></label><InfoHint>{t.highlightsHint}</InfoHint></div>
              {configured && <button type="button" class="ai-field-button" disabled={!hasText(draft) || generation.busy || translation.busy}
                onClick={generate}><Icon name="sparkles" />{t.aiGenerateHighlights}</button>}
            </div>
            <textarea ref={highlightsTextarea} class="project-highlights-textarea" id={`${ids}-highlights`} rows={3} maxLength={LIMITS.recordBytes} lang={documentLanguages[primary]} placeholder={t.highlightsPlaceholder}
              value={draft.highlights ?? ''} aria-invalid={validated && invalidHighlights(draft) || undefined}
              aria-describedby={validated && invalidHighlights(draft) ? `${highlightCountId} ${ids}-highlights-error` : highlightCountId}
              onInput={event => update({ highlights: event.currentTarget.value || undefined })} />
            <span class="muted text-count highlights-count" id={highlightCountId}>{highlightCount}/{LIMITS.highlights}</span>
            {validated && invalidHighlights(draft) && <small id={`${ids}-highlights-error`} class="error" role="alert">{t.invalidHighlights}</small>}
            {generation.busy && <p role="status" class="muted">{t.aiGeneratingHighlights}</p>}
            <ErrorText message={generation.error} />
          </div>
        </div>
        <div class="project-form-panel form-stack" role="tabpanel" id={sectionPanelId('media')}
          aria-labelledby={sectionTabId('media')} hidden={section !== 'media'}>
          <MediaEditor key={slot} items={draft.media ?? []} title={currentText.title || draft.title}
            autoPreviewUrl={automatic} previewAccess={previewAccess} disabled={form.busy || mediaBusy} onBusyChange={setMediaBusy}
            onUrlErrorChange={setMediaInvalid}
            onPendingUrlChange={setMediaPending} showPendingUrlWarning={validated && mediaPending}
            onChange={media => update({ media: media.length ? media : undefined })} />
          <div class="project-description-field section-divider">
            <div class="field-label"><label for={linkId('bgmUrl')}><span class="field-label"><Icon name="speaker" />{t.bgm}</span></label><InfoHint>{t.bgmHint}</InfoHint></div>
            <div class="bgm-field">
              <input id={linkId('bgmUrl')} type="text" inputMode="url" maxLength={LIMITS.url} placeholder="https://"
                aria-invalid={validated && invalidLinks.includes('bgmUrl') || undefined}
                aria-describedby={validated && invalidLinks.includes('bgmUrl') ? linkId('bgmUrl') + '-error' : undefined}
                value={draft.bgmUrl ?? ''} onInput={event => update({ bgmUrl: event.currentTarget.value || undefined })} />
              <BgmPreview key={draft.bgmUrl?.trim()} url={draft.bgmUrl?.trim()} active={section === 'media' && !previewing} />
            </div>
            {validated && invalidLinks.includes('bgmUrl') && <small id={linkId('bgmUrl') + '-error'} class="error" role="alert">{t.invalidProjectLink(t.bgm)}</small>}
          </div>
        </div>
        <div class="project-form-panel form-stack" role="tabpanel" id={sectionPanelId('links')}
          aria-labelledby={sectionTabId('links')} hidden={section !== 'links'}>
          <div class="form-columns">
            <div class="project-description-field">
              <div class="field-label"><label for={linkId('url')}><span class="field-label"><Icon name="link" />{t.projectUrl}</span></label>
                <InfoHint>{t.officialPageHint}</InfoHint></div>
              <input id={linkId('url')} type="url" maxLength={LIMITS.url} placeholder="https://"
                aria-invalid={validated && invalidLinks.includes('url') || undefined}
                aria-describedby={validated && invalidLinks.includes('url') ? linkId('url') + '-error' : undefined}
                value={draft.url} onInput={e => update({ url: e.currentTarget.value })} />
              {validated && invalidLinks.includes('url') && <small id={linkId('url') + '-error'} class="error" role="alert">{t.invalidProjectLink(t.projectUrl)}</small>}
            </div>
            <div class="project-description-field">
              <div class="field-label"><label for={linkId('gameUrl')}><span class="field-label"><Icon name="play" />{t.gameUrl}</span></label>
                <InfoHint>{t.gameUrlHint}<br />{t.projectUrlHint}<br />{t.projectUrlMistlHelp}{' '}
                  <a href={MISTL_RELEASES_URL} target="_blank" rel="noopener noreferrer">{t.getMistl}</a>
                </InfoHint></div>
              <input id={linkId('gameUrl')} type="url" maxLength={LIMITS.url} placeholder="https://"
                aria-invalid={validated && invalidLinks.includes('gameUrl') || undefined}
                aria-describedby={validated && invalidLinks.includes('gameUrl') ? linkId('gameUrl') + '-error' : undefined}
                value={draft.gameUrl ?? ''} onInput={e => update({ gameUrl: e.currentTarget.value })} />
              {validated && invalidLinks.includes('gameUrl') && <small id={linkId('gameUrl') + '-error'} class="error" role="alert">{t.invalidProjectLink(t.gameUrl)}</small>}
            </div>
            <label><span class="field-label"><Icon name="repo" />{t.projectForm.repository}</span><input id={linkId('repoUrl')} type="url" maxLength={LIMITS.url} placeholder="https://"
              aria-invalid={validated && invalidLinks.includes('repoUrl') || undefined}
              aria-describedby={validated && invalidLinks.includes('repoUrl') ? linkId('repoUrl') + '-error' : undefined}
              value={draft.repoUrl} onInput={e => update({ repoUrl: e.currentTarget.value })} />
              {validated && invalidLinks.includes('repoUrl') && <small id={linkId('repoUrl') + '-error'} class="error" role="alert">{t.invalidProjectLink(t.projectForm.repository)}</small>}</label>
          </div>
          <label class="check-row">
            <input type="checkbox" name="vrchat-world" checked={!!draft.vrchatWorld}
              onChange={event => update({ vrchatWorld: event.currentTarget.checked ? true : undefined })} />{t.projectForm.vrchatWorld}
          </label>
          {myGroups.length > 0 && draft.visibility !== 'group' && <Select label={t.group} labelIcon="users" value={groupId ?? ''} onChange={value => update({ groupId: value || undefined })}
            options={[{ value: '', label: t.noGroup }, ...myGroups.map(group => ({ value: group.record.groupId, label: group.record.name }))]} />}
        </div>
        <div class="project-form-panel form-stack" role="tabpanel" id={sectionPanelId('recruitment')}
          aria-labelledby={sectionTabId('recruitment')} hidden={section !== 'recruitment'}>
          <RecruitmentEditor recruitment={draft.recruitment} onChange={recruitment => update({ recruitment })}
            pendingRole={pendingRole} onPendingRoleChange={setPendingRole} />
        </div>
      </fieldset>
      <ErrorText message={form.error} />
      <div class="actions project-form-actions">
        <button type="button" onClick={() => setPreviewing(true)}><Icon name="eye" />{t.preview}</button>
        <button type="submit" class="primary" disabled={form.busy || mediaBusy || translation.busy || generation.busy}><Icon name={project ? 'save' : 'send'} />{project ? t.projectForm.save : t.projectForm.publish}</button>
      </div>
    </ValidatedForm>
    {previewing && <ProjectPreviewDialog fields={draftToFields({ ...draft, groupId }, primary, pendingTag, pendingRole)}
      authorDid={self} authorName={getDisplayName(self, runtime)} authorImageCid={getProfile(self, runtime)?.imageCid} authorLegacyImage={getProfile(self, runtime)?.legacyImage}
      group={myGroups.find(group => group.record.groupId === groupId)} onClose={() => setPreviewing(false)} />}
  </section>
}
