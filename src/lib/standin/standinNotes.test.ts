import { signWireWithDelegation } from '@tik-choco/mistai/identity'
import { expect, it, vi } from 'vitest'
import { approve, identities, PROJECT_ID, revoke, upsert } from '../../test/fixtures'
import { deriveCatalog } from '../catalogStore'
import { gardenEvents } from '../gardenFeed'
import { narrate } from '../gardenNarration'
import { messages } from '../../i18n'
import { isCatalog, LIMITS, makeWire, readRecord } from '../wires'
import { draftStandInNote, noteWorks } from './standinNotes'

it('validates signed note bounds, dates, project identifiers and permanent retractions', async () => {
  const [author, owner] = await identities()
  const createdAt = Date.now()
  const note = await makeWire(author, { type: 'gdmw:standin-note', subject: owner.did, text: '🌸'.repeat(LIMITS.standinNote), projectId: PROJECT_ID, createdAt })
  expect(isCatalog(note)).toBe(true)
  expect(readRecord(JSON.parse(JSON.stringify(note)))).toEqual(note)
  for (const fields of [{ text: '🌸'.repeat(LIMITS.standinNote + 1) }, { text: ' ' }, { text: 'Hello\nWorld' },
    { text: 'Hello\u0000' }, { text: 'a' + '\u0300'.repeat(1000) }, { subject: 'invalid' },
    { projectId: 'invalid' }, { createdAt: 0 }, { createdAt: createdAt + 86400000 }, { updatedAt: createdAt }]) {
    expect(readRecord(await signWireWithDelegation({ ...note, ...fields }, author))).toBeUndefined()
  }
  const deletion = await makeWire(author, { type: 'gdmw:standin-note-delete', subject: owner.did, noteSignature: note.signature, deletedAt: createdAt })
  expect(readRecord(JSON.parse(JSON.stringify(deletion)))).toEqual(deletion)
  expect(readRecord(await signWireWithDelegation({ ...deletion, noteSignature: 'invalid' }, author))).toBeUndefined()
})

it('derives only approved notes, newest 50, excludes misattributed work, and honors only author retractions', async () => {
  const [root, owner, author, outsider, other] = await identities()
  const now = Date.now()
  const grants = await Promise.all([owner, author, other].map(person => approve(root, person, 'member', 1)))
  const work = await upsert(other)
  const notes = await Promise.all(Array.from({ length: LIMITS.standinNotes + 2 }, (_, i) => makeWire(author, {
    type: 'gdmw:standin-note', subject: owner.did, text: 'Note ' + i, createdAt: now - 100 + i,
  })))
  const latest = notes.at(-1)!
  const records = [...grants, work, ...notes, await makeWire(outsider, { type: 'gdmw:standin-note', subject: owner.did, text: 'Not approved', createdAt: now }),
    await makeWire(author, { type: 'gdmw:standin-note', subject: outsider.did, text: 'Unapproved subject', createdAt: now }),
    await makeWire(author, { type: 'gdmw:standin-note', subject: owner.did, text: 'Wrong work', projectId: PROJECT_ID, createdAt: now }),
    await makeWire(owner, { type: 'gdmw:standin-note-delete', subject: owner.did, noteSignature: latest.signature, deletedAt: now })]
  const base = deriveCatalog(records, [root.did], now)
  expect(base.standinNotes.size).toBe(1)
  expect(base.standinNotes.get(owner.did)).toEqual(notes.slice(-LIMITS.standinNotes).reverse())
  const deletion = await makeWire(author, { type: 'gdmw:standin-note-delete', subject: owner.did, noteSignature: latest.signature, deletedAt: now })
  const after = deriveCatalog([deletion, ...records.reverse()], [root.did], now)
  expect(after.standinNotes.get(owner.did)).toEqual(notes.slice(1, -1).reverse())
  expect(deriveCatalog([...records, await revoke(root, author, now)], [root.did], now).standinNotes.size).toBe(0)
  expect(deriveCatalog([...records, await revoke(root, owner, now)], [root.did], now).standinNotes.size).toBe(0)
})

it('includes notes only for the owner and strictly since the last visit, with optional work', async () => {
  const [root, owner, author] = await identities()
  const notes = await Promise.all([40, 50].map(createdAt => makeWire(author, {
    type: 'gdmw:standin-note', subject: owner.did, text: 'Discussed the app.', projectId: PROJECT_ID, createdAt,
  })))
  const catalog = deriveCatalog([await approve(root, owner, 'member', 1), await approve(root, author, 'member', 1), await upsert(owner), ...notes], [root.did], 100)
  const events = gardenEvents(catalog, { viewerDid: owner.did, since: 40 })
  expect(events).toEqual([{ type: 'standin.note', actor: author.did, mine: true, at: 50, noteSignature: notes[1].signature, projectId: PROJECT_ID, text: 'Discussed the app.' }])
  expect(narrate(events, messages.ja)).toBe(messages.ja.garden.narration.noteMine)
  expect(gardenEvents(catalog, { viewerDid: author.did, since: 40 })).toEqual([])
  const works = noteWorks(catalog, owner.did)
  const chat = vi.fn(async () => JSON.stringify({ text: '“Discussed the app.”', work: 0 }))
  expect(await draftStandInNote([{ text: author.did, user: true }, { text: 'Hello' }], works, 'en', chat)).toEqual({ text: 'Discussed the app.', projectId: PROJECT_ID })
  const prompt = chat.mock.calls[0]
  expect(JSON.stringify(prompt)).not.toContain(author.did)
  expect(JSON.stringify(prompt)).not.toContain(PROJECT_ID)
  expect(await draftStandInNote([], works, 'en', async () => '{"text":"Hello","work":1}')).toEqual({ text: 'Hello' })
  expect(await draftStandInNote([], works, 'en', async () => { throw new Error() })).toEqual({ text: '' })
})
