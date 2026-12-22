// node test/send-red.mjs <git-rev> — the two reviewed paths (r12 P1-1 / P1-2) on the code as it was at <git-rev>.
// Not part of `node --test`: it is the "red" half of the red/green pair in test/things.test.js.
import { execFileSync } from 'node:child_process'
import { sendWorld } from './send-world.js'
const rev = process.argv[2] || 'HEAD'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
// A copy without commits (an unpacked archive, a synced folder) has no earlier code to run. A wrong <git-rev> is still an error.
try { git('rev-parse', '--verify', '--quiet', 'HEAD^{commit}') } catch (error) {
  console.log(`SKIP send-red: ${error.code === 'ENOENT' ? 'git is not installed' : 'there is no git history here'}, so the code as it was at ${rev} cannot be read.`)
  process.exit(0)
}
const text = git('show', rev + ':client/src/30-chat.js')
const N = 'clapperboard-note:n1'
const a = sendWorld(text, { legacy: true, drawn: [N] })
a.notes = [{ id: 'n1', rev: 2, state: 'draft' }]; a.queue = ['意见：再慢一点\n' + N + '@2']; a.accept(N, 2)
for (let i = 0; i < 5; i++) { a.pass(300); a.answer() }
console.log('R8 follow-up in the queue, 5 answers: sent events =', a.said('sent'), '| says', JSON.stringify(a.api.chipWent(N)))
const b = sendWorld(text, { legacy: true })
b.notes = [{ id: 'n1', rev: 0, state: 'draft' }]; b.queue = ['意见：太暗\n' + N]; b.accept(N, 0); b.pass(400); b.answer()
b.queue = []; b.look()
for (let i = 0; i < 3; i++) { b.pass(5000); b.answer(100) }
console.log('R9 steered, director still working, 15 s: put back =', JSON.stringify(b.back), '| unsent events =', b.said('unsent'))
