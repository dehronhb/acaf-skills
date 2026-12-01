import { expect, mock, test } from 'claude-code/testing'

// The final reply is checked before the user sees it (2026-12-01): a clean draft streams out unchanged; a draft a
// check catches is dropped and replaced by a call to the mod's reply_check tool, whose result carries the findings
// and the draft; and the after-reply path sends nothing for a held turn.

const USAGE = { input_tokens: 10, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

function stubChecks(on, verdict: object, calls: { done: number }) {
  on('session.messages', () => ({ value: [{ role: 'user', text: 'Run the tests.', toolUses: [] }] }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['drawn by Claude Code'] }))
  on('model.complete', ($, e) => {
    if (e.system.includes('before the person reads it')) {
      calls.done += 1
      return { value: { isAnswered: true, text: JSON.stringify(verdict), usage: USAGE } }
    }
    return { value: { isAnswered: true, text: JSON.stringify({ verdict: 'ok', state: 'nothing', headline: 'Done.', options: [] }), usage: USAGE } }
  })
}

function stubModelStep(on, texts: string | string[], withTool = false) {
  const queue = Array.isArray(texts) ? [...texts] : [texts]
  on('turn.step', async function* ($, e) {
    const text = queue.length > 1 ? queue.shift() : queue[0]
    yield { kind: 'thinking', index: 0, text: 'thinking' }
    yield { kind: 'text', index: 1, text: text.slice(0, 10) }
    yield { kind: 'text', index: 1, text: text.slice(10) }
    if (withTool) {
      yield { kind: 'tool', index: 2, id: 'toolu_x', name: 'Bash' }
      yield { kind: 'input', index: 2, json: '{"command":"ls"}' }
    }
    yield { kind: 'stop', stopReason: withTool ? 'tool_use' : 'end_turn', usage: null }
    return { turnId: e.turnId, index: e.index, answer: text, toolUses: [], stopReason: withTool ? 'tool_use' : 'end_turn', usage: null }
  })
}

async function step($, turnId = 't1') {
  const out: any[] = []
  for await (const c of $.turn.step({ turnId, index: 0, model: 'opus', messageCount: 3 })) out.push(c)
  return out
}

test('a clean final reply streams out unchanged, in order', async ($, on) => {
  const calls = { done: 0 }
  stubChecks(on, { claims: [] }, calls)
  stubModelStep(on, 'All done: the page is live.')
  await $.turn.start({ text: 'Publish it.', turnId: 't1' })
  const out = await step($)
  expect(calls.done).toBe(1)
  expect(out.map((c) => c.kind)).toEqual(['thinking', 'text', 'text', 'stop'])
  expect(out.filter((c) => c.kind === 'text').map((c) => c.text).join('')).toBe('All done: the page is live.')
})

test('a reply that calls tools is shown as it came and is not checked', async ($, on) => {
  const calls = { done: 0 }
  stubChecks(on, { claims: [] }, calls)
  stubModelStep(on, 'Let me look at the folder.', true)
  await $.turn.start({ text: 'Look.', turnId: 't1' })
  const out = await step($)
  expect(calls.done).toBe(0)
  expect(out.map((c) => c.kind)).toEqual(['thinking', 'text', 'text', 'tool', 'input', 'stop'])
})

test('a caught draft is never shown: the step calls reply_check, whose result has the finding and the draft', async ($, on) => {
  const clock = mock.clock(on)
  const calls = { done: 0 }
  const sent: string[] = []
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  stubChecks(on, { claims: [{ claim: 'all 34 tests pass', evidence: 'npm test -> 2 failed', status: 'contradicted' }] }, calls)
  const draft = 'Done: all 34 tests pass, ready to ship.'
  stubModelStep(on, [draft, '*Revised after an automatic check: 2 tests fail.* Two of 34 tests fail; not ready to ship.'])
  on('tool.call', () => ({ result: 'beneath' }))
  on('turn.complete', () => ({ text: '' }))
  await $.turn.start({ text: 'Run the tests.', turnId: 't1' })
  const out = await step($)
  expect(out.some((c) => c.kind === 'text')).toBe(false)
  expect(out[0].kind).toBe('thinking')
  const tool = out.find((c) => c.kind === 'tool')
  expect(tool.name).toBe('mcp__next-steps__reply_check')
  expect(out[out.length - 1]).toMatchObject({ kind: 'stop', stopReason: 'tool_use' })

  const r = await $.tool.call({ tool: 'mcp__next-steps__reply_check', found: 'done check', tool_use_id: tool.id })
  const text = String(r.result)
  expect(text).toContain('npm test -> 2 failed')
  expect(text).toContain(draft)
  expect(text).toContain('write your whole reply again')

  // The redo is the next step of the same turn: not held or checked again.
  const out2 = await step($)
  expect(calls.done).toBe(1)
  expect(out2.filter((c) => c.kind === 'text').length).toBe(2)

  // The after-reply path sends nothing for a held turn.
  await $.turn.complete({ turnId: 't1', answer: 'Two of 34 tests fail.', durationMs: 1000, isAborted: false, usage: null })
  await clock.advance(30000)
  expect(sent.length).toBe(0)
})

test('reply_check refuses a call the checks did not make', async ($, on) => {
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'beneath' }))
  const r = await $.tool.call({ tool: 'mcp__next-steps__reply_check', found: 'x', tool_use_id: 'toolu_made_up' })
  expect(JSON.stringify(r)).toContain('used only by the next-steps checks')
})
