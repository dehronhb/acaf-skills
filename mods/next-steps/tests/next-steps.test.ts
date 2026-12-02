import { expect, mock, test } from 'claude-code/testing'

const USAGE = { input_tokens: 10, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

const BAND = (surface: 'terminal' | 'desktop', isWorking = false) => ({
  plugin: 'next-steps',
  component: 'AbovePrompt',
  requestId: 'band',
  surface,
  viewport: { columns: 100, rows: 30 },
  props: { hasSurvey: false, isWorking, maxRows: 10, bodyColumns: 90, scroll: { offset: 0, bodyRows: 10 }, view: {} },
}) as const

function stubModel(on, json: object) {
  on('model.complete', () => ({ value: { isAnswered: true, text: JSON.stringify(json), usage: USAGE } }))
}

function stubBand(on) {
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['drawn by Claude Code'] }))
}

async function finishTurn($, clock, answer = 'Say "1" to build it, or "2" to test first.') {
  await $.turn.complete({ turnId: 't1', answer, durationMs: 1000, isAborted: false, usage: null })
  await clock.advance(2500)
}

test('after a reply that needs a choice, the band shows the decision and each option', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  stubModel(on, {
    state: 'choose',
    headline: 'Build the climb fix now or test first?',
    options: [{ say: '1', does: 'I build the fix and show you.' }, { say: '2', does: 'I test the current version first.' }],
  })

  await finishTurn($, clock)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(BAND(surface))
    expect(await ui.find({ type: 'Text', text: /Your turn: Build the climb fix/ })).toBeDefined()
    expect(await ui.find({ key: 'opt-1' })).toBeDefined()
    await ui.unmount()
  }
})

test('a reply that ends while no screen is attached still gets its band once the session is drawn', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  on('session.surfaces', () => ({ value: [] }))
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('session.messages', () => ({ value: [] }))
  on('model.complete', ($, e) => {
    const text = e.system.includes('before the person reads it')
      ? JSON.stringify({ claims: [] })
      : JSON.stringify({ state: 'choose', headline: 'Ship it now or test first?', options: [{ say: '1', does: 'I ship it.' }] })
    return { value: { isAnswered: true, text, usage: USAGE } }
  })

  await finishTurn($, clock)
  const ui = await $.ui.mount(BAND('desktop'))
  await clock.advance(10)
  await ui.unmount()
  const again = await $.ui.mount(BAND('desktop'))
  expect(await again.find({ type: 'Text', text: /Your turn: Ship it now/ })).toBeDefined()
})

test('a running helper agent turns the band into a wait, whatever the reply said', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [{ id: 'a1', description: 'tests', type: 'general-purpose', status: 'running' }] }))
  stubModel(on, { state: 'nothing', headline: 'Started the tests.', options: [] })

  await finishTurn($, clock)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Wait: a helper agent is still working/ })).toBeDefined()
})

test('while Claude is working the band shows nothing of ours', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  stubModel(on, { state: 'choose', headline: 'Pick one', options: [{ say: 'A', does: 'x' }] })

  await finishTurn($, clock)
  const ui = await $.ui.mount(BAND('terminal', true))
  expect(await ui.find({ type: 'Text', text: 'drawn by Claude Code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Your turn/ })).toBeUndefined()
})

test('a new turn clears the old summary', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('agent.list', () => ({ value: [] }))
  stubModel(on, { state: 'choose', headline: 'Pick one', options: [{ say: 'A', does: 'x' }] })

  await finishTurn($, clock)
  await $.turn.start({ turnId: 't2' })
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await ui.find({ type: 'Text', text: /Your turn/ })).toBeUndefined()
})

test('an unusable model reply shows nothing rather than something wrong', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('model.complete', () => ({ value: { isAnswered: true, text: 'not json at all', usage: USAGE } }))

  await finishTurn($, clock)
  const ui = await $.ui.mount(BAND('terminal'))
  expect(await ui.find({ type: 'Text', text: 'drawn by Claude Code' })).toBeDefined()
})

test('pressing an option sends its words as the user', async ($, on) => {
  const clock = mock.clock(on)
  const sent: { text: string; asUser?: boolean }[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push({ text: e.text, asUser: e.origin && e.origin.asUser })
    return { text: e.text }
  })
  stubModel(on, { state: 'choose', headline: 'Pick one', options: [{ say: 'review it', does: 'I run the reviewer.' }] })

  await finishTurn($, clock)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ key: 'opt-0' })).toBeDefined()
  await ui.press({ key: 'opt-0' })
  expect(sent).toEqual([{ text: 'review it', asUser: true }])
})

test('if sending is refused, the words go into the prompt box', async ($, on) => {
  const clock = mock.clock(on)
  const filled: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', () => {
    throw new Error('not here')
  })
  on('prompt.fill', ($, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  stubModel(on, { state: 'choose', headline: 'Pick one', options: [{ say: 'review it', does: 'I run the reviewer.' }] })

  await finishTurn($, clock)
  const ui = await $.ui.mount(BAND('desktop'))
  await ui.press({ key: 'opt-0' })
  expect(filled).toEqual(['review it'])
})

test("Claude Code's next-prompt guess is given to the summary model", async ($, on) => {
  const clock = mock.clock(on)
  const prompts: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.suggest', () => ({ isShown: true }))
  on('model.complete', ($, e) => {
    prompts.push(e.prompt)
    return { value: { isAnswered: true, text: JSON.stringify({ state: 'nothing', headline: 'Done.', options: [] }), usage: USAGE } }
  })

  await $.turn.complete({ turnId: 't1', answer: 'All done.', durationMs: 1000, isAborted: false, usage: null })
  await $.prompt.suggest({ text: "Close the prototype, I'm done testing", origin: { kind: 'suggestion' } })
  await clock.advance(2500)
  expect(prompts.length).toBe(1)
  expect(prompts[0]).toContain("Close the prototype, I'm done testing")
})

test('a guess that arrives after the summary gets the summary rewritten once', async ($, on) => {
  const clock = mock.clock(on)
  const prompts: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.suggest', () => ({ isShown: true }))
  on('model.complete', ($, e) => {
    prompts.push(e.prompt)
    return { value: { isAnswered: true, text: JSON.stringify({ state: 'nothing', headline: 'Done.', options: [] }), usage: USAGE } }
  })

  await $.turn.complete({ turnId: 't1', answer: 'All done.', durationMs: 1000, isAborted: false, usage: null })
  await clock.advance(2500)
  await $.prompt.suggest({ text: 'Run the tests', origin: { kind: 'suggestion' } })
  await clock.advance(100)
  await $.prompt.suggest({ text: 'Run the tests again', origin: { kind: 'suggestion' } })
  await clock.advance(100)
  expect(prompts.length).toBe(2)
  expect(prompts[1]).toContain('Run the tests')
})

// The done check: the model stub answers the done-check call and the summary call differently.
function stubDoneCheck(on, verdict: object, calls: { done: number }) {
  on('session.messages', () => ({
    value: [
      { role: 'user', text: 'Fix the login bug.', toolUses: [] },
      { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't', tool: 'Edit', input: { file_path: 'login.ts' } }] },
    ],
  }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('model.complete', ($, e) => {
    if (e.system.includes('before the person reads it')) {
      calls.done += 1
      return { value: { isAnswered: true, text: JSON.stringify(verdict), usage: USAGE } }
    }
    return { value: { isAnswered: true, text: JSON.stringify({ state: 'nothing', headline: 'Fixed the login bug.', options: [] }), usage: USAGE } }
  })
}

test("a claim a step's output contradicts sends the agent back to check, and the panel says so", async ($, on) => {
  const clock = mock.clock(on)
  const calls = { done: 0 }
  const sent: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  stubDoneCheck(on, { claims: [{ claim: 'the login bug is fixed', evidence: '13:05 npm test -> 1 failed', status: 'contradicted' }] }, calls)

  await finishTurn($, clock, 'Fixed the login bug.')
  expect(calls.done).toBe(1)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('the login bug is fixed')
  expect(sent[0]).toContain('NOT from the user')
  expect(sent[0]).toContain('The automatic done check asked me to')
  expect(sent[0]).toContain("Don't repeat the rest of your last reply")
  expect(sent[0]).toContain('engineering manager')
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Checking: the agent said "the login bug is fixed"/ })).toBeDefined()
})

test('a checked claim passes and the normal panel shows', async ($, on) => {
  const clock = mock.clock(on)
  const calls = { done: 0 }
  const sent: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  stubDoneCheck(on, { claims: [{ claim: 'the login bug is fixed', evidence: 'a step', status: 'shown' }] }, calls)

  await finishTurn($, clock, 'Fixed the login bug.')
  expect(calls.done).toBe(1)
  expect(sent.length).toBe(0)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Fixed the login bug/ })).toBeDefined()
})

test('a step handed to the user that the agent could do itself sends the agent back to do it', async ($, on) => {
  const clock = mock.clock(on)
  const calls = { done: 0 }
  const sent: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  stubDoneCheck(on, { claims: [], handedSteps: [{ step: 'Press Reset on the four test businesses', onlyThem: false, why: 'it can drive the browser' }] }, calls)

  await finishTurn($, clock, 'Open the admin site and press Reset on each test business.')
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('Steps check')
  expect(sent[0]).toContain('Press Reset on the four test businesses')
  expect(sent[0]).toContain('only they can do')
})

test('a sign-in handed to the user is left alone by the steps check', async ($, on) => {
  const clock = mock.clock(on)
  const calls = { done: 0 }
  const sent: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  stubDoneCheck(on, { claims: [], handedSteps: [{ step: 'Sign in to App Store Connect in the browser pane', onlyThem: true, why: 'a sign-in' }] }, calls)

  await finishTurn($, clock, 'Please sign in to App Store Connect in the browser pane, then tell me.')
  expect(calls.done).toBe(1)
  expect(sent.length).toBe(0)
})

test("the reply to a done-check prompt is not checked again, so it can't loop", async ($, on) => {
  const clock = mock.clock(on)
  const calls = { done: 0 }
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  stubDoneCheck(on, { claims: [{ claim: 'the login bug is fixed', evidence: '13:05 npm test -> 1 failed', status: 'contradicted' }] }, calls)

  await finishTurn($, clock, 'Fixed the login bug.')
  await $.turn.complete({ turnId: 't2', answer: 'I tried it: login works now.', durationMs: 1000, isAborted: false, usage: null })
  await clock.advance(2500)
  expect(calls.done).toBe(1)
})

test('a background turn that ends just after a check is sent is checked itself, and the real answer to the check is not', async ($, on) => {
  const clock = mock.clock(on)
  const calls = { done: 0 }
  const sent: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  stubDoneCheck(on, { claims: [{ claim: 'the login bug is fixed', evidence: '13:05 npm test -> 1 failed', status: 'contradicted' }] }, calls)

  await $.turn.start({ turnId: 't1', text: 'Fix the login bug.' })
  await finishTurn($, clock, 'Fixed the login bug.')
  expect(sent.length).toBe(1)
  // A background notice's turn ends before the check's own turn: it is a reply of its own, so it is checked.
  await $.turn.start({ turnId: 'bg', text: '<task-notification>helper finished</task-notification>' })
  await $.turn.complete({ turnId: 'bg', answer: 'The helper finished; still waiting on one more.', durationMs: 1000, isAborted: false, usage: null })
  await clock.advance(2500)
  expect(calls.done).toBe(2)
  // The turn the check started answers it: not checked again.
  await $.turn.start({ turnId: 'ans', text: sent[0] })
  await $.turn.complete({ turnId: 'ans', answer: 'I ran the tests: one still fails, so it is changed, not yet working.', durationMs: 1000, isAborted: false, usage: null })
  await clock.advance(2500)
  expect(calls.done).toBe(2)
})

test('if the check prompt cannot be sent, the panel says the claim is not checked', async ($, on) => {
  const clock = mock.clock(on)
  const calls = { done: 0 }
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', () => {
    throw new Error('not here')
  })
  stubDoneCheck(on, { claims: [{ claim: 'the login bug is fixed', evidence: '13:05 npm test -> 1 failed', status: 'contradicted' }] }, calls)

  await finishTurn($, clock, 'Fixed the login bug.')
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /The agent said "the login bug is fixed", but one of its steps showed otherwise/ })).toBeDefined()
})

// Habit reminders, the habit check, and the judgment-in-code catch.
const CLAUDE_MD = [
  '# Machine notes',
  '## Top habits (every project)',
  '',
  '1. Size the fix to what I flagged.',
  '2. Look at the result the way I will see it',
  '   before handing it over.',
  '## Write documentation',
].join('\n')
const LESSONS = ['# Lessons', '## Top habits', '', '1. Run every click through the real mouse.', '## Older'].join('\n')

function stubHabitFiles(on) {
  mock.env(on, { USERPROFILE: '/home' })
  on('session.cwd', () => ({ value: '/work' }))
  on('fs.exists', ($, e) => ({ value: /CLAUDE\.md$|\/work\/acaf$/.test(e.path.split(String.fromCharCode(92)).join('/')) }))
  on('fs.list', () => ({ value: [{ name: 'change_log.md', kind: 'file' }, { name: 'lessons_learned.md', kind: 'file' }] }))
  on('fs.read', ($, e) => ({ value: e.path.endsWith('CLAUDE.md') ? CLAUDE_MD : LESSONS }))
  on('fs.write', () => ({ value: undefined }))
}

test('a message gets the habits that fit it, from both lists', async ($, on) => {
  const seen = []
  const prompts: string[] = []
  stubHabitFiles(on)
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'Build 7 is ready for you.', toolUses: [] }] }))
  on('model.complete', ($, e) => {
    if (!String(e.system).includes("short working list")) prompts.push(e.prompt)
    return { value: { isAnswered: true, text: '{"pick": [2, 3]}', usage: USAGE } }
  })
  on('prompt.submit', ($, e) => {
    seen.push(e)
    return { text: e.text }
  })

  await $.prompt.submit({ text: 'Fix the floating lamp.', wait: false, origin: { kind: 'composer' } })
  expect(prompts[0]).toContain('2. Look at the result the way I will see it before handing it over.')
  expect(prompts[0]).toContain('3. Run every click through the real mouse.')
  expect(seen[0].context[0]).toContain('- Look at the result the way I will see it before handing it over.')
  expect(seen[0].context[0]).toContain('- Run every click through the real mouse.')
})

test('a request for something the user will see, with choices open, tells the agent to ask first', async ($, on) => {
  const seen = []
  let answer = '{"pick": [], "askFirst": true}'
  stubHabitFiles(on)
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'The DM page is live.', toolUses: [] }] }))
  on('model.complete', () => ({ value: { isAnswered: true, text: answer, usage: USAGE } }))
  on('prompt.submit', ($, e) => {
    seen.push(e)
    return { text: e.text }
  })

  await $.prompt.submit({ text: 'I need a way to test the survey as each player.', wait: false, origin: { kind: 'composer' } })
  expect(seen[0].context.length).toBe(1)
  expect(seen[0].context[0]).toContain('Ask first (from the next-steps mod, not the user)')
  expect(seen[0].context[0]).toContain('acaf-grill')

  answer = '{"pick": [], "askFirst": false}'
  await $.prompt.submit({ text: '1a, 2b', wait: false, origin: { kind: 'composer' } })
  expect(seen[1].context ?? []).toEqual([])
})

test('outside an ACAF project the ask-first note names ask-first, never acaf-grill', async ($, on) => {
  const seen = []
  mock.env(on, { USERPROFILE: '/home' })
  on('session.cwd', () => ({ value: 'C:/dev/work/app' }))
  on('fs.exists', ($, e) => ({ value: /CLAUDE\.md$/.test(e.path) }))
  on('fs.read', () => ({ value: CLAUDE_MD }))
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'The claim screen is live.', toolUses: [] }] }))
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"pick": [], "askFirst": true}', usage: USAGE } }))
  on('prompt.submit', ($, e) => {
    seen.push(e)
    return { text: e.text }
  })

  await $.prompt.submit({ text: 'Add a screen for sharing a claim with a friend.', wait: false, origin: { kind: 'composer' } })
  expect(seen[0].context[0]).toContain('Follow the ask-first skill')
  expect(seen[0].context[0]).not.toContain('acaf')
})

test("a project memory index past the warning size gets one note per session to shorten it, found from a worktree too", async ($, on) => {
  const seen = []
  mock.env(on, { USERPROFILE: '/home' })
  on('session.id', () => ({ value: 'memory-test' }))
  on('session.cwd', () => ({ value: 'C:\\dev\\work\\app\\.claude\\worktrees\\busy-fox' }))
  const BIG = '- [A fact](a.md) — ' + 'x'.repeat(120) + '\n'
  const index = BIG.repeat(200)
  // The worktree's own folder has no index; the main folder's does.
  on('fs.exists', ($, e) => ({ value: /projects[\\/]C--dev-work-app[\\/]memory[\\/]MEMORY\.md$/.test(e.path) }))
  on('fs.read', () => ({ value: index }))
  on('session.messages', () => ({ value: [] }))
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"pick": [], "askFirst": false}', usage: USAGE } }))
  on('prompt.submit', ($, e) => {
    seen.push(e)
    return { text: e.text }
  })

  await $.prompt.submit({ text: 'Carry on with the build.', wait: false, origin: { kind: 'composer' } })
  const note = (seen[0].context || []).join(' ')
  expect(note).toContain('C--dev-work-app/memory/MEMORY.md')
  expect(note).toContain('24.4 KB')
  expect(note).toContain('Delete no entry')
  await $.prompt.submit({ text: 'And the next part.', wait: false, origin: { kind: 'composer' } })
  expect((seen[1].context || []).join(' ')).not.toContain('MEMORY.md')
})

test('a small project memory index gets no note', async ($, on) => {
  const seen = []
  mock.env(on, { USERPROFILE: '/home' })
  on('session.cwd', () => ({ value: 'C:/dev/work/app' }))
  on('fs.exists', ($, e) => ({ value: /MEMORY\.md$/.test(e.path) }))
  on('fs.read', () => ({ value: '- [A fact](a.md) — short\n'.repeat(40) }))
  on('session.messages', () => ({ value: [] }))
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"pick": [], "askFirst": false}', usage: USAGE } }))
  on('prompt.submit', ($, e) => {
    seen.push(e)
    return { text: e.text }
  })

  await $.prompt.submit({ text: 'Carry on with the build.', wait: false, origin: { kind: 'composer' } })
  expect((seen[0].context || []).join(' ')).not.toContain('MEMORY.md')
})

test("another program's claude -p call (no screen) gets no notes and no model call", async ($, on) => {
  const seen = []
  let modelCalls = 0
  stubHabitFiles(on)
  on('session.surfaces', () => ({ value: [] }))
  on('session.messages', () => ({ value: [] }))
  on('model.complete', () => {
    modelCalls++
    return { value: { isAnswered: true, text: '{"pick": [1], "askFirst": true}', usage: USAGE } }
  })
  on('prompt.submit', ($, e) => {
    seen.push(e)
    return { text: e.text }
  })

  await $.prompt.submit({ text: 'PARENT CLAIM: find what bears on this claim.', wait: false, origin: { kind: 'sdk' } })
  expect(seen[0].context ?? []).toEqual([])
  expect(modelCalls).toBe(0)
})

test('a clearly broken habit sends the agent back once', async ($, on) => {
  const clock = mock.clock(on)
  const sent: string[] = []
  stubBand(on)
  stubHabitFiles(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'Fix the floor.', toolUses: [] }] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('model.complete', ($, e) => {
    const text = e.system.includes('before the person reads it')
      ? JSON.stringify({ claims: [], brokenHabit: 'Look at the result the way I will see it before handing it over.', why: 'handed over build 7 with no pictures' })
      : JSON.stringify({ state: 'nothing', headline: 'Build 7 ready.', options: [] })
    return { value: { isAnswered: true, text, usage: USAGE } }
  })

  await finishTurn($, clock, 'Build 7 is ready for you to walk.')
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('Habit check')
  expect(sent[0]).toContain('handed over build 7 with no pictures')
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Habit check: the agent may have broken/ })).toBeDefined()
})

test('a done check and a broken habit go back together in one message', async ($, on) => {
  const clock = mock.clock(on)
  const sent: string[] = []
  stubBand(on)
  stubHabitFiles(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'Make draft 3.', toolUses: [] }] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('model.complete', ($, e) => {
    const text = e.system.includes('before the person reads it')
      ? JSON.stringify({ claims: [{ claim: 'Draft 3 fixes the elbow', evidence: '13:05 npm test -> 1 failed', status: 'contradicted' }], brokenHabit: 'Look at the result the way I will see it before handing it over.', why: 'no link and nothing opened' })
      : JSON.stringify({ state: 'nothing', headline: 'Draft 3 ready.', options: [] })
    return { value: { isAnswered: true, text, usage: USAGE } }
  })

  await finishTurn($, clock, 'Draft 3 is ready; it fixes the elbow.')
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('Done check')
  expect(sent[0]).toContain('no link and nothing opened')
})

test('code that judges meaning with a word list gets the model option, once per file', async ($, on) => {
  let calls = 0
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('classic.PostToolUse', () => ({}))
  on('model.complete', () => {
    calls += 1
    return { value: { isAnswered: true, text: '{"judgesMeaning": true, "why": "a banned-word list decides if text is rude"}', usage: USAGE } }
  })
  const input = { file_path: '/work/src/check.ts', old_string: 'x', new_string: "const BANNED = ['damn', 'heck', 'darn', 'crap']\nexport const rude = (t: string) => BANNED.some((w) => t.includes(w))" }

  const first = await $.classic.PostToolUse({ tool_name: 'Edit', tool_input: input })
  expect(first.additionalContext[0]).toContain('cheap model')
  const again = await $.classic.PostToolUse({ tool_name: 'Edit', tool_input: input })
  expect(again.additionalContext).toBeUndefined()
  expect(calls).toBe(1)
})

test('instructions another model reads get the acaf-prompt pointer, once per file; CLAUDE.md never does', async ($, on) => {
  let calls = 0
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('classic.PostToolUse', () => ({}))
  on('model.complete', ($, e) => {
    calls += 1
    const text = e.system.includes('another AI model will read')
      ? '{"isPrompt": true, "what": "the story writer\'s rules"}'
      : '{"judgesMeaning": false}'
    return { value: { isAnswered: true, text, usage: USAGE } }
  })
  const rules = { file_path: '/work/app/story_rules.md', old_string: 'x', new_string: 'You write a short story about the hero. Never mention the secret. Reply with the story only.' }

  const first = await $.classic.PostToolUse({ tool_name: 'Edit', tool_input: rules })
  expect(first.additionalContext[0]).toContain('acaf-prompt')
  expect(first.additionalContext[0]).toContain('the story writer')
  const again = await $.classic.PostToolUse({ tool_name: 'Edit', tool_input: rules })
  expect(again.additionalContext).toBeUndefined()
  const before = calls
  await $.classic.PostToolUse({ tool_name: 'Edit', tool_input: { file_path: '/work/CLAUDE.md', new_string: 'You are working in this repo. Never mention secrets.' } })
  expect(calls).toBe(before)
})

test('every 25 pictures since the last condensing, the agent gets the pictures reminder; a condensing resets it', async ($, on) => {
  on('classic.PostToolUse', () => ({}))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  const shot = { tool_name: 'mcp__Claude_Browser__computer', tool_input: { action: 'screenshot' }, tool_response: [{ type: 'image', source: { data: 'x' } }] }

  const notes: string[] = []
  for (let i = 0; i < 26; i++) {
    const r = await $.classic.PostToolUse(shot)
    notes.push(...((r && r.additionalContext) || []))
  }
  expect(notes.filter((n) => n.includes('Pictures check')).length).toBe(1)
  expect(notes[0]).toContain('about 25 pictures')

  await $.session.compact({ messages: [{ role: 'user', text: 'a', toolUses: [] }] })
  const after = await $.classic.PostToolUse(shot)
  expect((after && after.additionalContext) || []).toEqual([])
})

test('a huge step result gets the big-output reminder once; small results and picture data do not count', async ($, on) => {
  on('classic.PostToolUse', () => ({}))
  const small = { tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: 'a\nb\n' } }
  const picture = { tool_name: 'Read', tool_input: { file_path: '/a.png' }, tool_response: { type: 'image', file: { base64: 'x'.repeat(200000) } } }
  const big = { tool_name: 'Bash', tool_input: { command: 'cat big.log' }, tool_response: { stdout: 'line\n'.repeat(30000) } }

  const notes = async (step) => (((await $.classic.PostToolUse(step)) || {}).additionalContext || []).filter((n: string) => n.includes('Big output check'))
  expect(await notes(small)).toEqual([])
  expect(await notes(picture)).toEqual([])
  // An edit's result holds the whole file for hooks, but the agent sees one line: never counted.
  const edit = { tool_name: 'Edit', tool_input: { file_path: 'big.js' }, tool_response: { filePath: 'big.js', originalFile: 'line\n'.repeat(30000) } }
  expect(await notes(edit)).toEqual([])
  const first = await notes(big)
  expect(first.length).toBe(1)
  expect(first[0]).toContain('about 45,000 tokens')
  expect(await notes(big)).toEqual([])
})

test('edits to non-code files, or code with no sign of judging, cost nothing', async ($, on) => {
  let calls = 0
  on('classic.PostToolUse', () => ({}))
  on('model.complete', () => {
    calls += 1
    return { value: { isAnswered: true, text: '{"judgesMeaning": true}', usage: USAGE } }
  })

  await $.classic.PostToolUse({ tool_name: 'Edit', tool_input: { file_path: '/work/notes.md', new_string: "['a', 'b', 'c', 'd']" } })
  await $.classic.PostToolUse({ tool_name: 'Write', tool_input: { file_path: '/work/sum.ts', content: 'export const add = (a: number, b: number) => a + b' } })
  expect(calls).toBe(0)
})

test('after 30 minutes without the user, the agent is asked once to gut-check proportion', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('classic.PostToolUse', () => ({}))
  on('prompt.submit', ($, e) => ({ text: e.text }))

  await $.prompt.submit({ text: 'Make the survey site safe on cost.', wait: false, origin: { kind: 'composer' } })
  const early = await $.classic.PostToolUse({ tool_name: 'Bash', tool_input: { command: 'npm test' } })
  expect(early.additionalContext).toBeUndefined()
  await clock.advance(31 * 60 * 1000)
  const late = await $.classic.PostToolUse({ tool_name: 'Bash', tool_input: { command: 'npm test' } })
  expect(late.additionalContext[0]).toContain('Gut check')
  expect(late.additionalContext[0]).toContain('multiple-choice')
  const right_after = await $.classic.PostToolUse({ tool_name: 'Bash', tool_input: { command: 'npm test' } })
  expect(right_after.additionalContext).toBeUndefined()
})

// Steps every 5 minutes for the given minutes; returns the notes they got back.
async function work($, clock, minutes: number) {
  const notes: string[] = []
  for (let m = 0; m < minutes; m += 5) {
    await clock.advance(5 * 60 * 1000)
    const r = await $.classic.PostToolUse({ tool_name: 'Bash', tool_input: { command: 'run the gate', description: 'Run the pool gate' } })
    notes.push(...((r && r.additionalContext) || []))
    await clock.advance(0)
  }
  return notes
}

function stubJudge(on, verdicts: string[], seen: { calls: any[] }) {
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'Gate run 4: 60 of 62 green.', toolUses: [] }] }))
  on('model.complete', ($, e) => {
    seen.calls.push(e)
    const verdict = verdicts[Math.min(seen.calls.length - 1, verdicts.length - 1)]
    return { value: { isAnswered: true, text: JSON.stringify({ seen: 'the east-ramp pause again', verdict, why: 'the same east-ramp pause for 4 hours' }), usage: USAGE } }
  })
}

test('after two hours of work an outside judge looks; circling sends the agent the stop-and-offer-options note', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('classic.PostToolUse', () => ({}))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  const seen = { calls: [] as any[] }
  stubJudge(on, ['circling'], seen)

  await $.prompt.submit({ text: 'Get the swim fix ready for me to test.', wait: false, origin: { kind: 'composer' } })
  const first = await work($, clock, 115)
  expect(seen.calls.length).toBe(0)
  const notes = [...first, ...(await work($, clock, 15))].filter((n) => n.includes('Struggle check'))
  expect(seen.calls.length).toBe(1)
  expect(seen.calls[0].model).toBe('sonnet')
  expect(seen.calls[0].prompt).toContain('user: Get the swim fix ready for me to test.')
  expect(seen.calls[0].prompt).toContain('Bash: Run the pool gate')
  expect(seen.calls[0].prompt).toContain('Gate run 4: 60 of 62 green.')
  expect(notes.length).toBe(1)
  expect(notes[0]).toContain('the same east-ramp pause for 4 hours')
  expect(notes[0]).toContain('a helper agent spikes the other approaches')
  expect(notes[0]).not.toContain('mistaken')
})

test('progress says nothing to the agent; idle hours do not count as work; a user message does not reset the clock', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('classic.PostToolUse', () => ({}))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  const seen = { calls: [] as any[] }
  stubJudge(on, ['progress'], seen)

  await work($, clock, 60)
  await clock.advance(6 * 60 * 60 * 1000) // the agent sat idle
  await work($, clock, 30)
  expect(seen.calls.length).toBe(0)
  await $.prompt.submit({ text: 'He still swims sideways.', wait: false, origin: { kind: 'composer' } })
  const notes = await work($, clock, 40)
  expect(seen.calls.length).toBe(1)
  expect(seen.calls[0].prompt).toContain('user: He still swims sideways.')
  expect(notes.filter((n) => n.includes('Struggle check'))).toEqual([])
})

test('two unsure verdicts in a row count as circling, and the second look comes sooner', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('classic.PostToolUse', () => ({}))
  const seen = { calls: [] as any[] }
  stubJudge(on, ['unsure', 'unsure'], seen)

  const notes = (await work($, clock, 195)).filter((n) => n.includes('Struggle check'))
  expect(seen.calls.length).toBe(2)
  expect(seen.calls[1].prompt).toContain(': unsure. the east-ramp pause again')
  expect(notes.length).toBe(1)
})

test('after a condensing, an agent two hours or more past the user is told how long it has worked', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  on('classic.PostToolUse', () => ({}))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] }))
  const step = { tool_name: 'Bash', tool_input: { command: 'ls' } }
  const timeNotes = async () => (((await $.classic.PostToolUse(step)) || {}).additionalContext || []).filter((n: string) => n.includes('Time check'))

  await $.prompt.submit({ text: 'Fix the swim.', wait: false, origin: { kind: 'composer' } })
  await clock.advance(90 * 60 * 1000)
  await $.session.compact({ messages: [{ role: 'assistant', text: 'Working on the swim.', toolUses: [] }] })
  expect(await timeNotes()).toEqual([])
  await clock.advance(3 * 60 * 60 * 1000)
  await $.session.compact({ messages: [{ role: 'assistant', text: 'Still on the swim.', toolUses: [] }] })
  const notes = await timeNotes()
  expect(notes.length).toBe(1)
  expect(notes[0]).toContain('about 4.5 hours')
  expect(notes[0]).toContain('condensed 2 times')
  expect(await timeNotes()).toEqual([])
})

const ROW = (text: string, origin: object, isExpanded = false) => ({
  plugin: 'next-steps',
  component: 'UserMessage',
  requestId: 'm1',
  surface: 'desktop',
  viewport: { columns: 100, rows: 30 },
  props: { text, origin, isExpanded },
}) as const

test("the mod's own check messages are drawn as one short grey line", async ($, on) => {
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['drawn by Claude Code'] }))
  const msg = 'The next-steps plugin sent a message: Done check: your last reply says "The Back button now works.", but a step\'s output says otherwise...'
  const ui = await $.ui.mount(ROW(msg, { kind: 'plugin', name: 'next-steps' }))
  expect(await ui.find({ type: 'Text', text: /Done check \(automatic\): one of the agent's steps contradicts "The Back button now works\."/ })).toBeDefined()
})

test("the user's own messages, and the expanded view, are left as Claude Code draws them", async ($, on) => {
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['drawn by Claude Code'] }))
  const mine = await $.ui.mount(ROW('Done check: is this right?', { kind: 'composer' }))
  expect(await mine.find({ type: 'Text', text: 'drawn by Claude Code' })).toBeDefined()
  await mine.unmount()
  const expanded = await $.ui.mount(ROW('Done check: your last reply says "X"', { kind: 'plugin', name: 'next-steps' }, true))
  expect(await expanded.find({ type: 'Text', text: 'drawn by Claude Code' })).toBeDefined()
})

test('the next-step box is turned off: every call is refused with a pointer to the chat', async ($, on) => {
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('tool.call', () => ({ result: [{ type: 'text', text: 'Shown in the next-step box.' }] }))

  const out = await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Click Create new policy.' })
  expect(out.deny).toContain('turned off by the user')
  expect(out.deny).toContain('Write your whole reply in the chat')
})

test("the next-step box's description says it is turned off", async ($, on) => {
  on('tool.describe', ($, e) => ({ description: e.description }))
  const out = await $.tool.describe({ tool: 'mcp__ccd_turn__wrap_up', description: 'Show a next-step box.', provider: { plugin: 'engine', tier: 'core' } })
  expect(out.description).toContain("Turned off by the user. Don't call this tool.")
})

test('the reply check sees actions from earlier turns, marked as such', async ($, on) => {
  const clock = mock.clock(on)
  const prompts: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('session.messages', () => ({ value: [
    { role: 'user', text: 'Fix the back button.', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'a', tool: 'Bash', input: { command: 'flutter build windows' } }] },
    { role: 'user', text: 'Looks good to me.', toolUses: [] },
    { role: 'assistant', text: 'The back button now works.', toolUses: [] },
  ] }))
  on('model.complete', ($, e) => {
    if (e.system.includes('before the person reads it')) prompts.push(e.prompt)
    return { value: { isAnswered: true, text: JSON.stringify({ claims: [{ claim: 'the back button works', evidence: 'a step', status: 'shown' }], state: 'nothing', headline: 'Done.', options: [] }), usage: USAGE } }
  })

  await finishTurn($, clock, 'The back button now works.')
  expect(prompts[0]).toContain('(earlier turn) Bash: flutter build windows')
})

test('the done check sees what each step returned, and marks a step that failed', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const prompts: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('session.messages', () => ({ value: [] }))
  on('classic.PostToolUse', () => ({}))
  on('classic.PostToolUseFailure', () => ({}))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('model.complete', ($, e) => {
    if (e.system.includes('before the person reads it')) prompts.push(e.prompt)
    return { value: { isAnswered: true, text: JSON.stringify({ claims: [], state: 'nothing', headline: 'Done.', options: [] }), usage: USAGE } }
  })

  await $.prompt.submit({ text: 'Fix the login bug.', wait: false, origin: { kind: 'composer' } })
  await clock.advance(60 * 1000)
  await $.classic.PostToolUse({ tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: 'Tests: 34 passed, 34 total', stderr: '' } })
  await $.classic.PostToolUseFailure({ tool_name: 'Bash', tool_input: { command: 'npm run e2e' }, error: 'Exit code 1: login page timed out' })
  await finishTurn($, clock, 'Fixed the login bug; all 34 tests pass.')
  expect(prompts[0]).toContain('user: Fix the login bug.')
  expect(prompts[0]).toContain('Bash: npm test\n      -> Tests: 34 passed, 34 total')
  expect(prompts[0]).toContain('Bash: npm run e2e (failed)\n      -> Exit code 1: login page timed out')
})

test('an unshown claim shows nothing in the panel and sends no message to the agent', async ($, on) => {
  const clock = mock.clock(on)
  const sent: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  const calls = { done: 0 }
  stubDoneCheck(on, { claims: [
    { claim: 'all 34 tests pass', evidence: '13:05 npm test -> 34 passed', status: 'shown' },
    { claim: 'the fix costs about a cent per use', evidence: 'none', status: 'unshown' },
  ] }, calls)

  await finishTurn($, clock, 'All 34 tests pass, and the fix costs about a cent per use.')
  expect(sent.length).toBe(0)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Fixed the login bug/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Not checked/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /the fix costs about a cent per use/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /all 34 tests pass/ })).toBeUndefined()
})

test('when a reply makes a shown claim and a contradicted one, the contradicted one is sent back', async ($, on) => {
  const clock = mock.clock(on)
  const sent: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  const calls = { done: 0 }
  stubDoneCheck(on, { claims: [
    { claim: 'the page is published', evidence: '13:01 publish -> ok', status: 'shown' },
    { claim: 'all 34 tests pass', evidence: '13:05 npm test -> 32 passed, 2 failed', status: 'contradicted' },
  ] }, calls)

  await finishTurn($, clock, 'The page is published and all 34 tests pass.')
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('all 34 tests pass')
  expect(sent[0]).toContain('32 passed, 2 failed')
  expect(sent[0]).not.toContain('the page is published')
})

test('a turn started by an artifact comment skips the done check; the next turn from the composer gets it', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  const calls = { done: 0 }
  stubDoneCheck(on, { claims: [{ claim: 'the tests pass', evidence: '13:05 npm test -> 2 failed', status: 'contradicted' }] }, calls)

  await $.prompt.submit({ text: '[Artifact comment sent to Claude] Make this heading smaller.', wait: false, origin: { kind: 'composer' } })
  await finishTurn($, clock, 'Heading is smaller, and the tests pass.')
  expect(calls.done).toBe(0)

  await $.prompt.submit({ text: 'Is it live?', wait: false, origin: { kind: 'composer' } })
  await finishTurn($, clock, 'It is live, and the tests pass.')
  expect(calls.done).toBe(1)
})

test('a send-back asks the open question again in brief, and the panel still reads the reply before the check', async ($, on) => {
  const clock = mock.clock(on)
  const sent: string[] = []
  const summaryPrompts: string[] = []
  stubBand(on)
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', ($, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('session.messages', () => ({ value: [{ role: 'user', text: 'Fix it.', toolUses: [] }] }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('model.complete', ($, e) => {
    if (e.system.includes('before the person reads it')) {
      return { value: { isAnswered: true, text: JSON.stringify({ claims: [{ claim: 'the tests pass', evidence: '13:05 npm test -> 2 failed', status: 'contradicted' }] }), usage: USAGE } }
    }
    summaryPrompts.push(e.prompt)
    return { value: { isAnswered: true, text: JSON.stringify({ state: 'nothing', headline: 'Done.', options: [] }), usage: USAGE } }
  })

  await finishTurn($, clock, 'The tests pass. Ship today or tomorrow?')
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('ask it again in brief')
  expect(sent[0]).not.toContain('still stands')

  summaryPrompts.length = 0
  await finishTurn($, clock, 'Two tests fail, so I fixed them. That question still stands.')
  expect(sent.length).toBe(1) // the reply to a check is never checked again
  expect(summaryPrompts.length).toBe(1)
  expect(summaryPrompts[0]).toContain('Ship today or tomorrow?')
  expect(summaryPrompts[0]).toContain('That question still stands.')
})

// The send check: the model stub answers the send-check call and the summary call differently.
function stubSend(on, unbacked: string[] | 'fail', seen: { prompts: string[]; logged: string[] }) {
  on('classic.PostToolUse', () => ({}))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'Tell the team about the build.', toolUses: [] }] }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', ($, e) => {
    seen.logged.push(String(e.content ?? e.text ?? e.data ?? ''))
    return { value: undefined }
  })
  on('model.complete', ($, e) => {
    if (e.system.includes('sent to other people')) {
      seen.prompts.push(e.prompt)
      if (unbacked === 'fail') throw new Error('no model')
      return { value: { isAnswered: true, text: JSON.stringify({ unbacked }), usage: USAGE } }
    }
    return { value: { isAnswered: true, text: '{}', usage: USAGE } }
  })
}
const SLACK = 'mcp__a6a959a1__slack_'
const noteOf = (r) => ((r && r.additionalContext) || []).filter((n: string) => n.includes('Send check')).join(' ')

test('a Slack send with an unread channel and an unbacked fact warns the agent, not the panel, and logs no message text', async ($, on) => {
  mock.clock(on, { now: 1000 })
  stubBand(on)
  const seen = { prompts: [] as string[], logged: [] as string[] }
  stubSend(on, ['Build 170 is on TestFlight'], seen)
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.prompt.submit({ text: 'Tell the team about the build.', wait: false, origin: { kind: 'composer' } })
  await $.classic.PostToolUse({ tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run the tests' } })

  const r = await $.classic.PostToolUse({ tool_name: SLACK + 'send_message', tool_input: { channel_id: 'C1', message: 'Build 170 is on TestFlight, secret plan inside.' } })
  const note = noteOf(r)
  expect(note).toContain('have not read that channel')
  expect(note).toContain('"Build 170 is on TestFlight"')
  expect(note).toContain('do not post one yourself')
  expect(seen.prompts[0]).toContain('secret plan inside')
  expect(seen.prompts[0]).toContain('user: Tell the team about the build.')

  const logged = seen.logged.join('\n')
  expect(logged).toContain('send check: channel read recently no, 1 unbacked')
  expect(logged).not.toContain('Build 170')
  expect(logged).not.toContain('secret plan')

  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Sent to Slack/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Build 170 is on TestFlight/ })).toBeUndefined()
})

test('reading the channel within the hour clears the read warning; a read two hours ago does not', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  const seen = { prompts: [] as string[], logged: [] as string[] }
  stubSend(on, [], seen)
  const send = { tool_name: SLACK + 'send_message', tool_input: { channel_id: 'C1', message: 'Thanks!' } }

  await $.classic.PostToolUse({ tool_name: SLACK + 'read_channel', tool_input: { channel_id: 'C1' } })
  await clock.advance(30 * 60 * 1000)
  expect(noteOf(await $.classic.PostToolUse(send))).toBe('')

  await clock.advance(2 * 60 * 60 * 1000)
  expect(noteOf(await $.classic.PostToolUse(send))).toContain('have not read that channel')

  await $.classic.PostToolUse({ tool_name: SLACK + 'read_thread', tool_input: { channel_id: 'C2' } })
  expect(noteOf(await $.classic.PostToolUse(send))).toContain('have not read that channel') // another channel's read doesn't count
})

test('the slack-bot script is a send route too, and its reads count; other commands are ignored', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const seen = { prompts: [] as string[], logged: [] as string[] }
  stubSend(on, ['The build is out'], seen)
  const bash = (command: string) => $.classic.PostToolUse({ tool_name: 'Bash', tool_input: { command } })

  expect(noteOf(await bash('node "$B" post build-sync "The build is out"'))).toContain('have not read that channel')
  expect(seen.prompts[0]).toContain('The build is out')

  await bash('node "$HOME/.claude/skills/slack-bot/bot.mjs" read build-sync --limit 5')
  const after = noteOf(await bash('node "$B" post build-sync "The build is out"'))
  expect(after).not.toContain('have not read that channel')
  expect(after).toContain('"The build is out"')

  const count = seen.prompts.length
  expect(noteOf(await bash('git commit -m "post about the build"'))).toBe('')
  expect(seen.prompts.length).toBe(count)
})

test('the send check never blocks: a model failure leaves only the read warning, and never throws', async ($, on) => {
  mock.clock(on, { now: 1000 })
  const seen = { prompts: [] as string[], logged: [] as string[] }
  stubSend(on, 'fail', seen)

  const r = await $.classic.PostToolUse({ tool_name: SLACK + 'send_message', tool_input: { channel_id: 'C1', message: 'Build 170 is out.' } })
  expect(noteOf(r)).toContain('have not read that channel')
  expect(noteOf(r)).not.toContain('Nothing in your recent steps')
  expect(r.decision).toBeUndefined()
})

test("a helper agent's send is not seen by the send check", async ($, on) => {
  mock.clock(on, { now: 1000 })
  const seen = { prompts: [] as string[], logged: [] as string[] }
  stubSend(on, ['Build 170 is out'], seen)

  const r = await $.classic.PostToolUse({ agent_id: 'a1', tool_name: SLACK + 'send_message', tool_input: { channel_id: 'C1', message: 'Build 170 is out.' } })
  expect(noteOf(r)).toBe('')
  expect(seen.prompts.length).toBe(0)
})


// The proof and ending checks: what a choice needs goes back to the agent, never onto the panel.
function stubChecks(on, { claims = [] as any[], notes = [] as any[], ending = null as any, seen = [] as any[], doneGate = null as Promise<void> | null }) {
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('session.messages', () => ({ value: [] }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('model.complete', async ($, e) => {
    seen.push(e)
    let text
    if (e.system.includes('before the person reads it')) {
      if (doneGate) await doneGate
      text = JSON.stringify({ claims })
    } else if (e.system.includes('about to press')) {
      text = JSON.stringify({ notes })
    } else if (e.system.includes('You check the final message an AI coding agent sends')) {
      text = JSON.stringify(ending || { kind: 'merge or test', verdict: 'ok', missing: '' })
    } else {
      text = JSON.stringify({
        state: 'choose',
        headline: 'Merge the fix or try it first?',
        options: [{ say: 'Merge it', does: 'Merges the fix to main.' }, { say: 'Try it first', does: 'Rebuilds so you can test.' }],
      })
    }
    return { value: { isAnswered: true, text, usage: USAGE } }
  })
}

const UNSHOWN = [{ claim: 'The login crash is fixed', evidence: 'none', status: 'unshown' }]
const isProof = (e) => e.system.includes('about to press')
const isEnding = (e) => e.system.includes('You check the final message an AI coding agent sends')
const checksSent = (sent: string[]) => sent.filter((t) => t.includes('NOT from the user'))
// The checks take a few steps after the buttons are drawn: the proof call, its log line, the send.
async function settle(clock) {
  for (let k = 0; k < 5; k++) await clock.advance(10)
}

test('a button that rests on an unproved claim sends the agent back to prove it, and the panel stays buttons only', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  const seen = []
  const sent: string[] = []
  stubChecks(on, { claims: UNSHOWN, notes: [{ button: 1, about: 'merging the fix', note: "Login fix hasn't been tried" }], seen })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } })

  await finishTurn($, clock)
  await settle(clock)
  const asked = seen.find(isProof)
  expect(asked.prompt).toContain('1. Merge it: Merges the fix to main.')
  expect(asked.prompt).toContain('The login crash is fixed')
  expect(checksSent(sent).length).toBe(1)
  const text = checksSent(sent)[0]
  expect(text).toContain('Proof check: the button "Merge it"')
  expect(text).toContain("Login fix hasn't been tried")
  expect(text).toContain('Prove it now')
  expect(text).toContain('ask your question again, complete this time')
  expect(text).toContain('The automatic proof check asked me to')
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Proof check: the "Merge it" choice/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /⚠️/ })).toBeUndefined()
})

test('the proof check still runs when the done check finishes after the buttons are drawn', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  const sent: string[] = []
  let release
  const doneGate = new Promise<void>((r) => { release = r })
  stubChecks(on, { claims: UNSHOWN, notes: [{ button: 1, about: 'merging', note: "Login fix hasn't been tried" }], doneGate })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } })

  await finishTurn($, clock)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ key: 'opt-0' })).toBeDefined()
  expect(checksSent(sent).length).toBe(0)
  release()
  await settle(clock)
  expect(checksSent(sent).length).toBe(1)
  expect(checksSent(sent)[0]).toContain('Proof check')
})

test('no unproved claim means no proof call and no send-back', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  const seen = []
  const sent: string[] = []
  stubChecks(on, { claims: [{ claim: 'All tests pass', evidence: '10:00 pass', status: 'shown' }], notes: [{ button: 1, note: 'x' }], seen })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } })

  await finishTurn($, clock)
  await settle(clock)
  expect(seen.some(isProof)).toBe(false)
  expect(seen.filter(isEnding).length).toBe(1)
  expect(checksSent(sent).length).toBe(0)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ key: 'opt-1' })).toBeDefined()
})

test('a garbled or out-of-range proof answer sends nothing back', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  const sent: string[] = []
  stubChecks(on, { claims: UNSHOWN, notes: [{ button: 9, note: 'nope' }, { button: 2, note: '' }, null] })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } })

  await finishTurn($, clock)
  await settle(clock)
  expect(checksSent(sent).length).toBe(0)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ key: 'opt-0' })).toBeDefined()
})

test("an ending that leaves out what the user needs to choose sends the agent back to ask again, with the user's message judged too", async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  const seen = []
  const sent: string[] = []
  stubChecks(on, { ending: { kind: 'merge or test', verdict: 'gap', missing: 'what merging risks, and which one the agent recommends' }, seen })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } })

  await $.prompt.submit({ text: 'Is the fix ready?', wait: false, origin: { kind: 'composer' } })
  await finishTurn($, clock)
  await settle(clock)
  expect(seen.find(isEnding).prompt).toContain('Is the fix ready?')
  expect(checksSent(sent).length).toBe(1)
  const text = checksSent(sent)[0]
  expect(text).toContain('Ending check')
  expect(text).toContain('what merging risks, and which one the agent recommends')
  expect(text).toContain('ask your question again, complete this time')
  expect(text).not.toContain("don't repeat the question or its options")
})

test('an "ok" ending, and a gap with nothing named as missing, send nothing back', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  const sent: string[] = []
  stubChecks(on, { ending: { kind: 'merge', verdict: 'gap', missing: '' } })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } })

  await finishTurn($, clock)
  await settle(clock)
  expect(checksSent(sent).length).toBe(0)
})

test('a contradicted claim, an ending gap and a proof gap go back together in one message', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  const sent: string[] = []
  stubChecks(on, {
    claims: [...UNSHOWN, { claim: 'all 34 tests pass', evidence: '13:05 npm test -> 2 failed', status: 'contradicted' }],
    notes: [{ button: 1, about: 'merging', note: "Login fix hasn't been tried" }],
    ending: { kind: 'merge or test', verdict: 'gap', missing: 'no pick between merging and testing' },
  })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } })

  await finishTurn($, clock)
  await settle(clock)
  expect(checksSent(sent).length).toBe(1)
  const text = checksSent(sent)[0]
  expect(text).toContain('Done check')
  expect(text).toContain('Proof check')
  expect(text).toContain('Ending check')
  expect(text).toContain('The automatic done check asked me to')
})

test('if the user has already replied when the checks finish, ending and proof findings are dropped', async ($, on) => {
  const clock = mock.clock(on)
  stubBand(on)
  const sent: string[] = []
  let release
  const doneGate = new Promise<void>((r) => { release = r })
  stubChecks(on, {
    claims: UNSHOWN,
    notes: [{ button: 1, about: 'merging', note: "Login fix hasn't been tried" }],
    ending: { kind: 'merge or test', verdict: 'gap', missing: 'no pick' },
    doneGate,
  })
  on('prompt.submit', ($, e) => { sent.push(e.text); return { text: e.text } })

  await finishTurn($, clock)
  await $.prompt.submit({ text: 'Merge it', wait: false, origin: { kind: 'composer' } })
  release()
  await settle(clock)
  expect(checksSent(sent).length).toBe(0)
})

test("the mod's ending and proof messages are drawn as one short grey line in the chat", async ($, on) => {
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['drawn by Claude Code'] }))
  const proof = await $.ui.mount(ROW('[Automatic proof check from the next-steps mod. This message is NOT from the user.] Proof check: the button "Merge it" (Merges.) commits the user', { kind: 'plugin', name: 'next-steps' }))
  expect(await proof.find({ type: 'Text', text: /Proof check \(automatic\): the "Merge it" choice/ })).toBeDefined()
  const ending = await $.ui.mount({ ...ROW('[Automatic ending check from the next-steps mod.] Ending check: your last reply asks the user to choose. Missing: "no pick".', { kind: 'plugin', name: 'next-steps' }), requestId: 'm2' })
  expect(await ending.find({ type: 'Text', text: /Ending check \(automatic\): .*\("no pick"\)/ })).toBeDefined()
})
