import { expect, mock, test } from 'claude-code/testing'

// The decisions check and the ask check (2026-12-02), on a held draft. Unit tests only: they stub the model, so they
// show the wiring (what is read, what reaches the agent), not the judges' quality. The judges' real-model results live
// in the private test folder check_tests/decisions_check.

const USAGE = { input_tokens: 10, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const INDEX = '- [Guide updated for 185](guide-185.md) — fully accurate\n- [Coupon colours](coupons.md) — orange'
const NOTE = "**Dehron's words (2026-11-29):** \"we need to make sure the guide is fully updated and accurate for 185.\""

function stub(on, opts: { done?: object; pick?: object; judge?: object; seen?: string[] }) {
  on('session.messages', () => ({ value: [{ role: 'user', text: 'Is everything checked?', toolUses: [] }] }))
  on('session.cwd', () => ({ value: 'C:/dev/app' }))
  mock.env(on, { USERPROFILE: '/home' })
  const fwd = (p: string) => p.split(String.fromCharCode(92)).join('/')
  on('fs.exists', ($, e) => ({ value: /memory\/(MEMORY|guide-185)\.md$/.test(fwd(e.path)) }))
  on('fs.read', ($, e) => ({ value: fwd(e.path).endsWith('MEMORY.md') ? INDEX : NOTE }))
  on('fs.write', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['drawn by Claude Code'] }))
  on('tool.call', () => ({ result: 'beneath' }))
  on('model.complete', ($, e) => {
    const say = (v: object) => ({ value: { isAnswered: true, text: JSON.stringify(v), usage: USAGE } })
    if (e.system.includes('pick the saved notes')) {
      opts.seen?.push(e.prompt)
      return say(opts.pick || { places: [] })
    }
    if (e.system.includes('saved as notes')) {
      opts.seen?.push(e.prompt)
      return say(opts.judge || { kind: 'x', conflicts: [], verdict: 'ok' })
    }
    if (e.system.includes('before the person reads it')) return say(opts.done || { claims: [] })
    return say({ verdict: 'ok', state: 'nothing', headline: 'Done.', options: [] })
  })
}

function draftStep(on, text: string) {
  on('turn.step', async function* ($, e) {
    yield { kind: 'text', index: 0, text }
    yield { kind: 'stop', stopReason: 'end_turn', usage: null }
    return { turnId: e.turnId, index: e.index, answer: text, toolUses: [], stopReason: 'end_turn', usage: null }
  })
}

async function held($) {
  const out: any[] = []
  for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'opus', messageCount: 3 })) out.push(c)
  const tool = out.find((c) => c.kind === 'tool')
  if (!tool) return { shown: out.filter((c) => c.kind === 'text').map((c) => c.text).join(''), result: '' }
  const r = await $.tool.call({ tool: 'mcp__next-steps__reply_check', found: 'x', tool_use_id: tool.id })
  return { shown: '', result: String(r.result) }
}

test('a draft that re-asks a settled decision is held, with his words and the note named', async ($, on) => {
  const seen: string[] = []
  stub(on, {
    seen,
    pick: { places: [{ kind: 'options', what: 'guide gaps', notes: ['guide-185.md'] }] },
    judge: { kind: 'offers choice', verdict: 'conflict', conflicts: [{ note: 'guide-185.md', hisWords: 'the guide is fully updated and accurate for 185', draft: 'Fix some, all, or none?', how: 're-asks' }] },
  })
  draftStep(on, 'The guide has 32 gaps. Fix some, all, or none?')
  await $.turn.start({ text: 'Is everything checked?', turnId: 't1' })
  const { result } = await held($)
  expect(result).toContain('Decisions check')
  expect(result).toContain('fully updated and accurate for 185')
  expect(result).toContain('guide-185.md')
  expect(result).toContain('asks them to choose it again')
  // the judge got the note's text, and the picker got the index
  expect(seen[0]).toContain('Guide updated for 185')
  expect(seen[1]).toContain("Dehron's words")
})

test('when the picker finds nothing to judge, the judge is not called and the draft shows', async ($, on) => {
  const seen: string[] = []
  stub(on, { seen, pick: { places: [] } })
  draftStep(on, 'Still running: the test pass, about an hour left.')
  await $.turn.start({ text: 'How is it going?', turnId: 't1' })
  const { shown } = await held($)
  expect(shown).toContain('Still running')
  expect(seen.length).toBe(1)
})

test('a picked file name that is not a plain note name is never read', async ($, on) => {
  const seen: string[] = []
  stub(on, { seen, pick: { places: [{ kind: 'options', what: 'x', notes: ['../../secrets.md', 'MEMORY.md'] }] } })
  draftStep(on, 'Pick A or B?')
  await $.turn.start({ text: 'Options?', turnId: 't1' })
  const { shown } = await held($)
  expect(shown).toContain('Pick A or B?')
  expect(seen.length).toBe(1)
})

test('an ask whose need no step checked is held; a checked one is not', async ($, on) => {
  stub(on, {
    done: {
      claims: [],
      asks: [
        { who: 'Sam', ask: 'send the new service key', needChecked: false, why: 'read what on the PC uses the key' },
        { who: 'Alex', ask: 'start the Mac test pass', needChecked: true, why: 'release checklist step 9' },
      ],
    },
  })
  draftStep(on, 'Draft for Sam: please send me the new service key. Draft for Alex: please start the Mac pass.')
  await $.turn.start({ text: 'What next?', turnId: 't1' })
  const { result } = await held($)
  expect(result).toContain('Ask check')
  expect(result).toContain('Sam to send the new service key')
  expect(result).not.toContain('Alex to start')
})
