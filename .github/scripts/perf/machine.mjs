// The runner facts the performance report states for machine-class
// honesty (T-237, D-527): spec §12.2 pins its budgets to "a reference
// machine (4 cores, 16 GB RAM, SSD)", and a GitHub-hosted runner is
// NOT that machine, whatever its nominal class. The report therefore
// records what the machine running the measurements actually reports
// (CPU count, total memory, platform, kernel release) plus the runner
// name and image when the Actions environment provides them — the
// numbers are indicative evidence on a stated machine class, per
// D-135's standing reading that they travel with the machine that ran
// `cargo bench`.
//
// The capture takes injectable os/env handles (tests pass fakes); the
// defaults are node:os and process.env, so the CLI reads the real
// machine.
import os from 'node:os'

/**
 * The machine facts, captured at run time. `cpus()` returning an empty
 * array (never on a real machine) is recorded as 0, not guessed.
 */
export function machineFacts(osLike = os, env = process.env) {
  const cpus = osLike.cpus()
  const facts = {
    platform: osLike.platform(),
    release: osLike.release(),
    cpuCount: Array.isArray(cpus) ? cpus.length : 0,
    totalMemoryBytes: osLike.totalmem(),
  }
  if (typeof env.RUNNER_NAME === 'string' && env.RUNNER_NAME !== '') {
    facts.runnerName = env.RUNNER_NAME
  }
  if (typeof env.ImageOS === 'string' && env.ImageOS !== '') {
    facts.runnerImage = env.ImageOS
  }
  return facts
}

/**
 * One human line for the report header, e.g.
 * `linux 6.8.0-1019, 4 CPUs, 16.0 GB RAM (GitHub runner "runner-01", image ubuntu24)`.
 * The GB value uses binary GiB to match how runner memory is sold
 * ("16 GB" runners report 16 * 2^30 bytes).
 */
export function describeMachine(facts) {
  const gb = facts.totalMemoryBytes / 2 ** 30
  const memory = `${gb >= 10 ? gb.toPrecision(3) : gb.toPrecision(2)} GB RAM`
  let text = `${facts.platform} ${facts.release}, ${facts.cpuCount} CPUs, ${memory}`
  const extras = []
  if (facts.runnerName !== undefined) {
    extras.push(`GitHub runner "${facts.runnerName}"`)
  }
  if (facts.runnerImage !== undefined) {
    extras.push(`image ${facts.runnerImage}`)
  }
  if (extras.length > 0) {
    text += ` (${extras.join(', ')})`
  }
  return text
}
