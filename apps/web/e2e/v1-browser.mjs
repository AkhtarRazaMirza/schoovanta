import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE_PATH ?? '/tmp/pw-runner/node_modules/playwright',
);

const WEB_URL = process.env.E2E_WEB_URL ?? 'http://127.0.0.1:3000';
const SEED = JSON.parse(
  process.env.E2E_SEED_JSON || fs.readFileSync('/tmp/schoovanta_seed.json', 'utf8'),
);
const EXECUTABLE_PATH =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
  '/home/akhtarraza/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';

async function signIn(page, email, password) {
  await page.goto(`${WEB_URL}/login`, { waitUntil: 'networkidle' });
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/dashboard/, { timeout: 15000 });
}

async function signOut(page) {
  const btn = page.getByRole('button', { name: /Sign out/i });
  await btn.dispatchEvent('click');
  await page.waitForURL(/\/login/, { timeout: 15000 });
}

async function run() {
  const browser = await chromium.launch({
    executablePath: EXECUTABLE_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const results = [];

  try {
    // 1. SCHOOL OWNER: Dashboard + Academics + Register Student + CSV Import
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
      const page = await context.newPage();
      await signIn(page, 'owner@e2e.schoovanta.test', 'DemoPass!2026');
      await page.goto(`${WEB_URL}/dashboard/academics`, { waitUntil: 'networkidle' });
      await page.getByText('Class 1').first().waitFor({ timeout: 10000 });

      await page.goto(`${WEB_URL}/dashboard/students`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /Add student/i }).click();
      await page.getByLabel('Full name').fill('Aarav Browser');
      await page.getByLabel(/Admission number/i).fill('BRW-001');
      await page.getByLabel('Admission date').fill('2026-04-01');
      await page.locator('form.student-form-card select').nth(1).selectOption(SEED.classOfferingId);
      await page
        .locator('form.student-form-card select')
        .nth(2)
        .selectOption(SEED.sectionOfferingId);
      await page.locator('form.student-form-card button[type="submit"]').click();
      await page.getByText('Aarav Browser').first().waitFor({ timeout: 10000 });

      // CSV Import via UI
      await page.getByRole('button', { name: /Import CSV/i }).click();
      const csv = [
        'admissionNo,fullName,admissionDate,classOfferingId,sectionOfferingId',
        `BRW-002,Diya CSV Browser,2026-04-01,${SEED.classOfferingId},${SEED.sectionOfferingId}`,
      ].join('\n');
      await page.locator('section[aria-label="Student CSV import"] textarea').fill(csv);
      await page.getByRole('button', { name: /Stage & validate CSV/i }).click();
      await page.getByText(/Import batch staged/i).waitFor({ timeout: 10000 });
      await page.getByRole('button', { name: /Approve & commit batch/i }).click();
      await page.getByText(/Committed 1 imported student/i).waitFor({ timeout: 10000 });
      await page.getByText('Diya CSV Browser').first().waitFor({ timeout: 10000 });

      await signOut(page);
      await context.close();
      results.push('School Owner: PASS (academics, admission, CSV import + commit)');
    }

    // 2. ACCOUNTANT: Fees Charge + Partial Payment + History
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
      const page = await context.newPage();
      page.on('dialog', (dialog) => void dialog.accept());
      await signIn(page, 'accountant@e2e.schoovanta.test', 'DemoPass!2026');
      await page.goto(`${WEB_URL}/dashboard/fees`, { waitUntil: 'networkidle' });

      // Create charge for Aarav Browser
      const chargeForm = page.locator('form.fee-assignment-form');
      const stuOption = await chargeForm
        .locator('select')
        .first()
        .locator('option', { hasText: 'Aarav Browser' })
        .getAttribute('value');
      assert.ok(stuOption, 'Aarav Browser should appear in fee student selector');
      await chargeForm.locator('select').first().selectOption(stuOption);
      const catOption = await chargeForm
        .locator('select')
        .nth(1)
        .locator('option', { hasText: 'Tuition Fee' })
        .getAttribute('value');
      await chargeForm.locator('select').nth(1).selectOption(catOption);
      await chargeForm.getByPlaceholder(/April Tuition/i).fill('Term 1 Browser Fee');
      await chargeForm.locator('input[type="number"]').fill('500');
      await chargeForm.locator('button[type="submit"]').click();
      await page
        .getByText(/Term 1 Browser Fee/i)
        .first()
        .waitFor({ timeout: 10000 });

      // Select student for history & record partial payment of 200
      const historySelect = page.locator('section.payment-entry-panel select').first();
      await historySelect.selectOption(stuOption);
      await page.getByText('Term 1 Browser Fee').first().waitFor({ timeout: 10000 });

      const payForm = page.locator('form.payment-entry-form');
      const chargeVal = await payForm
        .locator('select')
        .first()
        .locator('option', { hasText: 'Term 1 Browser Fee' })
        .getAttribute('value');
      await payForm.locator('select').first().selectOption(chargeVal);
      const methodVal = await payForm
        .locator('select')
        .nth(1)
        .locator('option', { hasText: 'UPI' })
        .getAttribute('value');
      await payForm.locator('select').nth(1).selectOption(methodVal);
      await payForm.locator('input[type="number"]').fill('200');
      await payForm.locator('button[type="submit"]').click();
      await page
        .getByText(/Balance ₹300\.00/i)
        .first()
        .waitFor({ timeout: 10000 });
      await page
        .getByText(/Payments: ₹200\.00 \(UPI/i)
        .first()
        .waitFor({ timeout: 10000 });

      await signOut(page);
      await context.close();
      results.push(
        'Accountant: PASS (charge, partial payment, remaining balance & payment history)',
      );
    }

    // 3. TEACHER: Attendance (no half_day, unmarked submit) + Fees denied
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
      const page = await context.newPage();
      await signIn(page, 'teacher@e2e.schoovanta.test', 'DemoPass!2026');
      await page.goto(`${WEB_URL}/dashboard/attendance`, { waitUntil: 'networkidle' });

      // Open register for 2026-04-15
      await page.locator('input[type="date"]').first().fill('2026-04-15');
      const startForm = page.locator('form', { hasText: 'Start a register' });
      await startForm.locator('select').nth(1).selectOption(SEED.classOfferingId);
      await startForm.locator('select').nth(2).selectOption(SEED.sectionOfferingId);
      await startForm.locator('button[type="submit"]').click();
      await page.getByText('Aarav Browser').first().waitFor({ timeout: 10000 });
      await page.getByText('Diya CSV Browser').first().waitFor({ timeout: 10000 });

      // Verify half_day is NOT in status select
      const optionsText = await page.locator('div.attendance-row select').first().innerText();
      assert.ok(!optionsText.includes('Half day'), 'half_day must not appear in V1 UI');

      // Mark only Aarav Browser as Present + Late, leave Diya unmarked, save and submit
      const firstRow = page.locator('div.attendance-row').filter({ hasText: 'Aarav Browser' });
      await firstRow.locator('select').selectOption('present');
      await firstRow.locator('input[type="checkbox"]').check();
      await page.getByRole('button', { name: /Save marked attendance/i }).click();
      await page.getByText(/attendance records saved/i).waitFor({ timeout: 10000 });

      await page.getByRole('button', { name: /Submit register/i }).click();
      await page.getByText(/submitted and locked/i).waitFor({ timeout: 10000 });

      // Verify Teacher is denied on /dashboard/fees
      await page.goto(`${WEB_URL}/dashboard/fees`, { waitUntil: 'networkidle' });
      const feeChargeBtnCount = await page.getByRole('button', { name: /Record payment/i }).count();
      assert.equal(feeChargeBtnCount, 0, 'Teacher must not see payment recording controls');

      await signOut(page);
      await context.close();
      results.push('Teacher: PASS (no half_day, unmarked submit, fees denied)');
    }

    // 4. PRINCIPAL: Read-only Fees + Reopen Attendance
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
      const page = await context.newPage();
      await signIn(page, 'principal@e2e.schoovanta.test', 'DemoPass!2026');
      await page.getByText(/FEES \(READ-ONLY\)/i).waitFor({ timeout: 10000 });
      await page.goto(`${WEB_URL}/dashboard/fees`, { waitUntil: 'networkidle' });
      await page
        .getByText(/₹500\.00/)
        .first()
        .waitFor({ timeout: 10000 });
      assert.equal(
        await page.getByRole('button', { name: /Create fee charge/i }).count(),
        0,
        'Principal must be read-only on fees',
      );

      await page.goto(`${WEB_URL}/dashboard/attendance`, { waitUntil: 'networkidle' });
      await page.locator('input[type="date"]').first().fill('2026-04-15');
      await page
        .getByRole('button', { name: /Class 1/i })
        .first()
        .click();
      await page
        .locator('div.attendance-reopen-panel input, div.attendance-reopen-panel textarea')
        .first()
        .fill('Verified late note from parent');
      await page.getByRole('button', { name: /Reopen/i }).click();
      await page
        .getByText(/reopened/i)
        .first()
        .waitFor({ timeout: 10000 });

      await page.locator('input[type="month"]').fill('2026-04');
      await page.getByRole('button', { name: /Load monthly summary/i }).click();
      await page
        .getByText(/PRESENT/i)
        .first()
        .waitFor({ timeout: 10000 });

      await signOut(page);
      await context.close();
      results.push('Principal: PASS (read-only fees summary, reopen attendance register)');
    }

    // 5. SCHOOL ADMINISTRATOR: Students & CSV stage (no approve/commit) + Read-only Fees
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
      const page = await context.newPage();
      await signIn(page, 'admin@e2e.schoovanta.test', 'DemoPass!2026');
      await page.goto(`${WEB_URL}/dashboard/students`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /Import CSV/i }).click();
      assert.equal(
        await page.getByRole('button', { name: /Approve & commit batch/i }).count(),
        0,
        'School Administrator must not have approve & commit button',
      );

      await page.goto(`${WEB_URL}/dashboard/fees`, { waitUntil: 'networkidle' });
      await page
        .getByText(/₹500\.00/)
        .first()
        .waitFor({ timeout: 10000 });
      assert.equal(
        await page.getByRole('button', { name: /Create fee charge/i }).count(),
        0,
        'School Administrator must be read-only on fees',
      );

      await signOut(page);
      await context.close();
      results.push('School Administrator: PASS (CSV stage-only, read-only fees)');
    }

    console.log(JSON.stringify({ ok: true, results }, null, 2));
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
