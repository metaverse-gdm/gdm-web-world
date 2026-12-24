import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Icon } from '../Icon'

export type PickOption = { value: string; label: string; mark: ComponentChildren; tone?: string }

/** A listbox that stays inside its dialog; the shared Select opens on the page behind it. */
export function PickMenu({ name, value, options, disabled, onChange }: {
  name: string; value: string; options: readonly PickOption[]; disabled?: boolean; onChange(value: string): void
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const selected = options.findIndex(option => option.value === value)
  const current = options[selected]
  useLayoutEffect(() => {
    if (!open) return
    const dismiss = (event: Event) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [open])
  useLayoutEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active])
  function show() { setActive(Math.max(0, selected)); setOpen(true) }
  function pick(index: number) { setOpen(false); if (options[index]) onChange(options[index].value) }
  function onKeyDown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const end = options.length - 1
    switch (event.key) {
      case 'Tab': setOpen(false); return
      case 'Escape': if (!open) return; setOpen(false); break
      case 'Enter': case ' ': if (open) pick(active); else show(); break
      case 'ArrowDown': if (open) setActive(Math.min(end, active + 1)); else show(); break
      case 'ArrowUp': if (open) setActive(Math.max(0, active - 1)); else show(); break
      case 'Home': if (!open) return; setActive(0); break
      case 'End': if (!open) return; setActive(end); break
      default: return
    }
    event.preventDefault()
    // The dialog must not take the same Escape as its own.
    event.stopPropagation()
  }
  return <div class="library-pick" ref={root} data-open={open}>
    <button type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-label={name}
      aria-activedescendant={open ? `${id}-${active}` : undefined} disabled={disabled} data-empty={!current}
      onKeyDown={onKeyDown} onBlur={() => setOpen(false)} onClick={() => open ? setOpen(false) : show()}>
      {current && <span class="library-pick-mark" data-tone={current.tone} aria-hidden="true">{current.mark}</span>}
      <span class="library-pick-label">{current?.label ?? name}</span><Icon name="chevron" />
    </button>
    <ul id={id} ref={list} role="listbox" aria-label={name} aria-hidden={!open} onMouseDown={event => event.preventDefault()}>
      {options.map((option, index) => <li key={option.value} id={`${id}-${index}`} role="option" aria-selected={index === selected}
        data-active={index === active} onClick={() => pick(index)}>
        <span class="library-pick-mark" data-tone={option.tone} aria-hidden="true">{option.mark}</span>
        <span class="library-pick-label">{option.label}</span>{index === selected && <Icon name="check" />}
      </li>)}
    </ul>
  </div>
}
