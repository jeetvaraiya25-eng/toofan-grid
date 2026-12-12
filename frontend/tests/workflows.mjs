import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const base = 'http://localhost:3174/'
const browser = await chromium.launch({ channel: 'chrome' })
const p = await browser.newPage()
p.setDefaultTimeout(6000)
p.on('dialog', (d) => d.accept())
p.on('pageerror', (e) => console.error(e.message))
const read = async (path) =>
  (await p.request.get(base + 'bridge/' + path, { headers: { 'X-Grid': 'local' } })).json()
const goto = async (path) => {
  await p.goto(base + path)
  await p.waitForLoadState('networkidle')
}
const click = (name) => p.getByRole('button', { name, exact: true }).click()
async function submit(button, path) {
  const response = p.waitForResponse((r) => r.request().method() !== 'GET' && r.url().endsWith(path))
  await click(button)
  const r = await response
  const result = await r.json()
  console.log(button, r.status())
  assert.ok(r.ok(), result.error?.message)
  return result
}
async function actor(name) {
  await p
    .getByRole('button', { name, exact: true })
    .locator('xpath=ancestor::form')
    .locator('input[name=actor]')
    .fill('Synthetic QA')
}
try {
  assert.equal((await read('context')).test, true)
  const before = await read('public/overview')
  const available = await read('dashboard/resources')
  await goto('allocation')
  const latest = (await read('allocation-runs')).data[0]
  assert.equal((await p.locator('code').filter({ hasText: latest.objective_value_exact }).count()) > 0, true)
  assert.equal((await read('allocation-runs/' + latest.id + '/certificate')).valid, true)
  const cf = await submit('Run counterfactuals', 'counterfactuals')
  console.log(
    'counterfactuals',
    Object.keys(cf),
    cf.scenarios?.map((s) => [s.name, s.allocated_kits_delta]),
  )
  await click('New allocation')
  await actor('Generate recommendation')
  const run = await submit('Generate recommendation', 'allocation-runs')
  assert.equal(run.approval_status, 'proposed')
  await p.locator('a[href="/roads?run=' + run.id + '"]').waitFor()
  await actor('Approve plan')
  const approved = await submit('Approve plan', '/' + run.id + '/approval')
  assert.equal(approved.approval_status, 'approved')
  assert.deepEqual((await read('dashboard/resources')).inventory_kits, available.inventory_kits)
  const roads = await read('road-network')
  await goto('roads?run=' + run.id)
  await actor('Save simulation')
  const change = await submit('Save simulation', 'road-closures')
  assert.equal(change.mode, 'simulation')
  await actor('Create revision')
  const next = await submit('Create revision', 'revisions')
  assert.equal(next.mode, 'simulation')
  await p.getByText(/Created simulation revision/).waitFor()
  assert.deepEqual(await read('road-network'), roads)
  assert.equal((await read('allocation-runs/' + run.id)).approval_status, 'approved')
  await goto('allocation?run=' + next.id)
  assert.equal(await p.getByRole('button', { name: 'Approve plan' }).isDisabled(), true)
  for (let i = 0; i < 2; i++) {
    await goto('inbox')
    await p.getByText('Structured SMS simulator', { exact: true }).click()
    await p.locator('textarea').fill('HELP | VILLAGE=Synthetic Danpur | KITS=7')
    const sms = await submit('Store simulation', 'simulations')
    const id = sms.extracted_report.id
    if (!i) assert.equal((await read('public/overview')).verified_kit_demand, before.verified_kit_demand)
    await goto('verification?id=' + id)
    await p.locator('[name=reviewer_label]').fill('Synthetic QA')
    await p.locator('[name=urgency]').selectOption('medium')
    await p.locator('[name=safety]').selectOption('unsafe')
    const rev = await submit('Verify report', 'reviews')
    assert.equal(rev.extracted_report.verified_kit_quantity, 7)
    await p.locator('[name=kits]').fill('8')
    await p.locator('[name=reviewer_label]').fill('Synthetic QA')
    const corrected = await submit('Save correction', 'reviews')
    assert.equal(corrected.extracted_report.verified_kit_quantity, 8)
  }
  await goto('verification?tab=duplicates')
  await p.locator('button.ops-list').first().click()
  await p.locator('[name=reviewer_label]').fill('Synthetic QA')
  await submit('Confirm same incident', 'decisions')
  await goto('audit')
  await p.locator('select').first().selectOption('report_corrected')
  await click('Apply filters')
  await p.getByText('report corrected', { exact: true }).last().waitFor()
  await goto('resources')
  await p.getByText('Edit operational resources').click()
  await actor('Save inventory')
  const amount = Number(await p.locator('[name=stock]').inputValue()) - 1
  await p.locator('[name=stock]').fill(String(amount))
  assert.equal((await submit('Save inventory', 'inventory')).inventory_kits, amount)
  await goto('evidence')
  await click('Critical unmet')
  await p.getByText('-26.32%').waitFor()
  await click('Scenarios')
  await p.locator('.ev-select select').first().selectOption('closure-01')
  await click('Extraction & duplicates')
  await p.getByText(/Historical Gemini pipeline/).waitFor()
  await click('Carrier SMS')
  await p.getByText('Inspect this allocation →').waitFor()
  await goto('command')
  await p.getByRole('button', { name: 'Zoom in' }).click()
  await p.getByRole('button', { name: 'Reset view' }).click()
  assert.equal((await p.request.get(base + 'bridge/messages')).status(), 403)
  assert.equal(
    (
      await p.request.get(base + 'bridge/messages', {
        headers: { 'X-Grid': 'local', Origin: 'https://example.org' },
      })
    ).status(),
    403,
  )
  assert.equal(
    (
      await p.request.get(base + 'bridge/webhooks/android-sms/sms', { headers: { 'X-Grid': 'local' } })
    ).status(),
    404,
  )
  console.log('QA workflows passed')
} finally {
  await browser.close()
}
