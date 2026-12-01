import { expect, mock, test } from 'claude-code/testing'

// The skill check (2026-12-01): a cheap model names the one skill that fits the person's message, and whether the
// work needs research first; the agent gets a short note. These tests hold the project-kind filter (no acaf-* names
// outside ACAF projects, no plain copies inside them) and that a quiet verdict adds nothing.

const USAGE = { input_tokens: 10, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const SKILL = (description: string) => '---\nname: x\ndescription: "' + description + '"\n---\n\n# Body\n'
const FILES: Record<string, string> = {
  'acaf-explore': SKILL('The option study, for ACAF projects.'),
  'explore-options': SKILL('The option study, for projects without an acaf/ folder.'),
  'ask-first': SKILL('Ask the user first.'),
  'claude-api': SKILL('Reference for the Claude API.'),
}

function setup(on, cwd: string, acaf: boolean, verdict: string, seen: any[], prompts: string[]) {
  mock.env(on, { USERPROFILE: '/home' })
  on('session.cwd', () => ({ value: cwd }))
  on('fs.exists', ($, e) => {
    const p = e.path.split(String.fromCharCode(92)).join('/')
    return { value: /\/home\/\.claude\/skills(\/[^/]+\/SKILL\.md)?$/.test(p) || (acaf && /\/game\/acaf$/.test(p)) }
  })
  on('fs.list', () => ({ value: Object.keys(FILES).map((name) => ({ name, isDirectory: true })) }))
  on('fs.read', ($, e) => {
    const m = e.path.replace(/\\/g, '/').match(/skills\/([^/]+)\/SKILL\.md$/)
    return { value: m ? FILES[m[1]] : '' }
  })
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'Done with the last part.', toolUses: [] }] }))
  on('model.complete', ($, e) => {
    if (String(e.system).includes('start the right skill')) {
      prompts.push(String(e.prompt))
      return { value: { isAnswered: true, text: verdict, usage: USAGE } }
    }
    return { value: { isAnswered: true, text: '{"pick": [], "askFirst": false}', usage: USAGE } }
  })
  on('prompt.submit', ($, e) => {
    seen.push(e)
    return { text: e.text }
  })
}

test('outside an ACAF project the skill check offers only the plain copies and names the one that fits', async ($, on) => {
  const seen = [], prompts = []
  setup(on, 'C:/dev/work/app', false, '{"skill": "explore-options", "why": "no proven approach", "research": true}', seen, prompts)
  await $.prompt.submit({ text: 'The AI jobs keep going over budget; make sure that cannot happen.', wait: false, origin: { kind: 'composer' } })
  expect(prompts[0]).toContain('- explore-options:')
  expect(prompts[0]).toContain('- claude-api:')
  expect(prompts[0]).not.toContain('acaf-explore')
  expect(prompts[0]).not.toContain('ask-first')
  const notes = (seen[0].context || []).join('\n')
  expect(notes).toContain('the explore-options skill looks like it fits')
  expect(notes).toContain('Research first')
})

test('in an ACAF project a plain copy is never named, even if the model names one', async ($, on) => {
  const seen = [], prompts = []
  setup(on, 'C:/dev/game', true, '{"skill": "explore-options", "why": "x", "research": false}', seen, prompts)
  await $.prompt.submit({ text: 'Nothing works the way we hoped; what are our options?', wait: false, origin: { kind: 'composer' } })
  expect(prompts[0]).toContain('- acaf-explore:')
  expect(prompts[0]).not.toContain('explore-options')
  expect((seen[0].context || []).join('\n')).not.toContain('Skill check')
})

test('a quiet verdict adds no note, and a check send-back is not judged at all', async ($, on) => {
  const seen = [], prompts = []
  setup(on, 'C:/dev/work/app', false, '{"skill": "", "why": "", "research": false}', seen, prompts)
  await $.prompt.submit({ text: 'thanks, that is all for today', wait: false, origin: { kind: 'composer' } })
  expect(seen[0].context ?? []).toEqual([])
  await $.prompt.submit({ text: 'The next-steps plugin sent a message: check', wait: false, origin: { kind: 'plugin', name: 'next-steps' } })
  expect(prompts.length).toBe(1)
})
