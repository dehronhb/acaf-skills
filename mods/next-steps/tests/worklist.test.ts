import { expect, mock, test } from 'claude-code/testing'

// The working list (hooks/worklist.js), driven through the mod the way a real message reaches it. The model is stubbed,
// so these show the wiring (what is written, what goes beside the message), not the keeper's judgment; that is tested
// on the real model in the private test folder check_tests/working_list.

const USAGE = { input_tokens: 10, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const DIR = '/home/.claude/projects/C--dev-app/memory/'

function setup(on, store: Map<string, string>, changes: object[], session = 's1', cwd = 'C:\\dev\\app') {
  const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  mock.env(on, { USERPROFILE: '/home' })
  on('session.cwd', () => ({ value: cwd }))
  on('session.id', () => ({ value: session }))
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'Want me to take the guide item off the list?', toolUses: [] }] }))
  on('fs.exists', ($, e) => ({ value: store.has(key(e.path)) }))
  on('fs.read', ($, e) => ({ value: store.get(key(e.path)) ?? '' }))
  on('fs.write', ($, e) => {
    store.set(key(e.path), e.text)
    return { value: undefined }
  })
  on('agent.list', () => ({ value: [] }))
  on('model.complete', ($, e) => {
    const text = String(e.system).includes('short working list') ? JSON.stringify({ changes }) : '{"pick": []}'
    return { value: { isAnswered: true, text, usage: USAGE } }
  })
  const seen: any[] = []
  on('prompt.submit', ($, e) => {
    seen.push(e)
    return { text: e.text }
  })
  return seen
}

const send = ($, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
const context = (seen: any[]) => (seen.at(-1).context ?? []).join('\n\n')

test('a goal he sets is saved with his words, written for him to read, and rides beside his message', async ($, on) => {
  const store = new Map<string, string>()
  const seen = setup(on, store, [{ op: 'add', kind: 'focus', text: 'The guide is fully accurate for 185', finish: 'a guide check finds nothing real left', scope: 'project', hisWords: 'we need to make sure the guide is fully updated and accurate for 185' }])
  await send($, 'we need to make sure the guide is fully updated and accurate for 185')
  const saved = JSON.parse(store.get(DIR + 'working-list.json')!)
  expect(saved.items[0]).toMatchObject({ id: 'w1', kind: 'focus', scope: 'project', chat: 's1' })
  expect(store.get(DIR + 'working-list.md')).toContain('fully updated and accurate for 185')
  const ctx = context(seen)
  expect(ctx).toContain('In focus until done:\n- The guide is fully accurate for 185 (done when: a guide check finds nothing real left)')
  expect(ctx).toContain('ask him whether to take it off')
  expect(ctx).toContain('Tell him in one line what changed')
})

test('an item set in one chat rides only in that chat; a project item rides in every chat', async ($, on) => {
  const store = new Map<string, string>([[DIR + 'working-list.json', JSON.stringify({ items: [
    { id: 'w1', kind: 'how', text: 'Keep the build-sync thread updated', finish: '', scope: 'chat', chat: 'agent1', since: '2026-11-20', hisWords: 'keep the thread updated' },
    { id: 'w2', kind: 'how', text: 'Never push without asking', finish: '', scope: 'project', chat: 'agent1', since: '2026-11-20', hisWords: 'never push without asking me' },
  ] })]])
  const seen = setup(on, store, [], 'other', 'C:\\dev\\app\\.claude\\worktrees\\calm-owl')
  await send($, 'How is it going?')
  const ctx = context(seen)
  expect(ctx).toContain('Never push without asking')
  expect(ctx).not.toContain('build-sync')
  expect(ctx).not.toContain('Tell him in one line') // nothing changed
})

test('an item comes off only with his words; a change without them is ignored', async ($, on) => {
  const store = new Map<string, string>([[DIR + 'working-list.json', JSON.stringify({ items: [
    { id: 'w1', kind: 'focus', text: 'Guide fully accurate', finish: 'clean check', scope: 'project', chat: 's1', since: '2026-11-29', hisWords: 'fully accurate' },
  ] })]])
  const seen = setup(on, store, [{ op: 'remove', id: 'w1', hisWords: '' }])
  await send($, 'ok')
  expect(JSON.parse(store.get(DIR + 'working-list.json')!).items.length).toBe(1)
  expect(context(seen)).toContain('Guide fully accurate')
})

test('a removal with his words takes it off and tells him', async ($, on) => {
  const store = new Map<string, string>([[DIR + 'working-list.json', JSON.stringify({ items: [
    { id: 'w1', kind: 'focus', text: 'Guide fully accurate', finish: 'clean check', scope: 'project', chat: 's1', since: '2026-11-29', hisWords: 'fully accurate' },
  ] })]])
  const seen = setup(on, store, [{ op: 'remove', id: 'w1', hisWords: 'yes, take it off' }])
  await send($, 'yes, take it off')
  expect(JSON.parse(store.get(DIR + 'working-list.json')!).items.length).toBe(0)
  expect(store.get(DIR + 'working-list.md')).toContain('(none)')
  expect(context(seen)).toContain('taken off: Guide fully accurate')
})

test('a project with no list and no change gets nothing added', async ($, on) => {
  const store = new Map<string, string>()
  const seen = setup(on, store, [])
  await send($, 'Fix the lamp.')
  expect([...store.keys()].some((k) => k.includes('working-list'))).toBe(false)
  expect(context(seen)).not.toContain('working list')
})

test('an item carries the places to read more, beside his message and in his file', async ($, on) => {
  const store = new Map<string, string>()
  const seen = setup(on, store, [{ op: 'add', kind: 'how', text: 'Keep the release record updated', finish: '', scope: 'project', hisWords: 'keep the release record updated', more: [{ where: 'release-record.md', what: 'where it lives' }, { where: '' }, 'junk'] }])
  await send($, 'keep the release record updated')
  const saved = JSON.parse(store.get(DIR + 'working-list.json')!)
  expect(saved.items[0].more).toEqual([{ where: 'release-record.md', what: 'where it lives' }])
  expect(context(seen)).toContain('- Keep the release record updated More: release-record.md (where it lives).')
  expect(store.get(DIR + 'working-list.md')).toContain('More: release-record.md (where it lives).')
})
