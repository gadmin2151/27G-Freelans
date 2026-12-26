const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");

// Uses the isolated browser suite's owner token and temporary ledger only.
module.exports = async function testGuestPortal(browser, url, token) {
	async function api(operation, data) {
		const response = await fetch(`${url}/api/v1/${operation}`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(data),
			redirect: "error",
			signal: AbortSignal.timeout(5000),
		});
		assert.equal(response.status, 200, operation);
		return response.json();
	}
	const payer = await api("save_company", { name: "Demo Studio SRL" });
	const client = await api("save_company", { name: "Demo Retail SRL" });
	const direct = "Настройка рабочего места";
	const partner = "Запуск второй торговой точки";
	const paid = "Консультация по отчётам";
	const external = "Обслуживание офиса";
	for (const [title, customer, debtor, date, price, payment] of [
		[direct, payer, payer, "2025-11-13", 84000, 0],
		[partner, client, payer, "2025-10-20", 125000, 32000],
		[paid, payer, payer, "2025-10-05", 15000, 15000],
		[external, payer, client, "2025-11-14", 42000, 0],
	]) {
		const work = await api("save_work", {
			title,
			client_id: customer.id,
			payer_id: debtor.id,
			work_date: date,
			due_date: title === partner ? "2025-10-31" : null,
			price_minor: price,
			minutes: 90,
			note: "Internal note",
		});
		if (payment) {
			await api("record_payment", {
				work_id: work.id,
				version: work.version,
				amount_minor: payment,
				paid_date: date,
			});
		}
	}

	const page = await browser.newPage({
		locale: "ru-RU",
		viewport: { width: 1440, height: 1000 },
		reducedMotion: "reduce",
	});
	page.setDefaultTimeout(5000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.name));
	const button = (name) => page.getByRole("button", { name, exact: true });
	const status = page.getByLabel("Статус оплаты", { exact: true });
	async function open(role) {
		const link = await api("issue_portal_link", { company_id: payer.id, role });
		await page.goto("about:blank");
		// Keep the guest credential out of navigation error messages.
		await page.evaluate(
			(target) => location.replace(target),
			`${url}/#portal=${link.token}`,
		);
		await page.locator(".guest-head h1").waitFor();
		return link.id;
	}
	async function rows(...titles) {
		await page.waitForFunction((expected) => {
			const visible = Array.from(
				document.querySelectorAll(".guest-list .guest-row"),
			);
			return (
				visible.length === expected.length &&
				expected.every((title) =>
					visible.some((row) => row.textContent.includes(title)),
				)
			);
		}, titles);
		assert.doesNotMatch(
			await page.locator(".guest-view").innerText(),
			/Internal note/,
		);
	}
	const shot = async (name) => {
		await page.evaluate(() => document.fonts.ready);
		await page.screenshot({
			path: path.join(os.tmpdir(), `worktask-${name}.png`),
			animations: "disabled",
			fullPage: true,
		});
	};
	const id = await open("payer");
	await rows(direct, partner);
	assert.equal(await status.inputValue(), "outstanding");
	assert.match(await page.locator(".guest-head").innerText(), /1\s*770\s*EUR/);
	assert.match(
		await page.locator(".guest-row").filter({ hasText: partner }).innerText(),
		/930/,
	);
	await shot("payer");
	await page.setViewportSize({ width: 375, height: 812 });
	await shot("payer-mobile");
	assert.equal(
		await page.evaluate(() => document.documentElement.scrollWidth),
		375,
	);
	await button("Для нас").focus();
	await page.keyboard.press("Enter");
	await rows(direct);
	await button("Для других компаний").click();
	await rows(partner);
	await button("Все работы").click();
	await rows(direct, partner);
	await status.selectOption("partial");
	await rows(partner);
	await status.selectOption("paid");
	await rows(paid);
	await status.selectOption("overdue");
	await rows(partner);
	await status.selectOption("all");
	await rows(direct, partner, paid);
	await page.getByLabel("Месяц работы", { exact: true }).fill("2025-10");
	await rows(partner, paid);
	await page.getByLabel("Поиск работ", { exact: true }).fill("retail");
	await rows(partner);
	await button("Сбросить").click();
	await rows(direct, partner);
	await button("Оплаты").click();
	await rows(partner, paid);
	await button("Выполненные работы").click();
	await rows(direct, partner);
	await page
		.locator(".guest-row")
		.filter({ hasText: partner })
		.getByRole("button", { name: "Ответить" })
		.click();
	await button("Подтвердить работу").click();
	await page.getByText("Работа подтверждена", { exact: true }).waitFor();
	await rows(direct, partner);
	assert.match(
		await page.locator(".payer-totals").innerText(),
		/1\s*770\s*EUR/,
	);
	await page.getByLabel("Поиск работ", { exact: true }).fill("NotInDemo");
	await page.getByText("Нет записей", { exact: true }).waitFor();
	await button("Сбросить").click();
	await rows(direct, partner);
	for (const [locale, lang, width] of [
		["en-US", "en", 320],
		["ro-RO", "ro", 390],
		["ru-RU", "ru", 900],
	]) {
		const tab = await browser.newPage({
			locale,
			hasTouch: true,
			viewport: { width, height: 740 },
		});
		tab.setDefaultTimeout(5000);
		const link = await api("issue_portal_link", {
			company_id: payer.id,
			role: "payer",
			allow_statements: true,
		});
		await tab.evaluate(
			(target) => location.replace(target),
			`${url}/#portal=${link.token}`,
		);
		await tab.locator(".payer-totals").waitFor();
		assert.equal(await tab.locator("html").getAttribute("lang"), lang);
		assert.equal(
			await tab.evaluate(() => document.documentElement.scrollWidth),
			width,
		);
		await tab.locator(".payer-scope button").last().tap();
		await tab.waitForFunction(
			() => document.querySelectorAll(".guest-list .guest-row").length === 1,
		);
		assert.ok(
			(await tab.locator(".guest-list .guest-row").innerText()).includes(
				partner,
			),
		);
		await tab.close();
	}
	await api("revoke_portal_link", { id });
	await button("Обновить").click();
	await page.getByText(/Ссылка недоступна/).waitFor();
	assert.equal(await page.locator(".guest-row").count(), 0);
	await open("client");
	await rows(direct, paid, external);
	assert.equal(await status.count(), 0);
	assert.doesNotMatch(
		await page.locator(".guest-view").innerText(),
		/EUR|Demo Retail/,
	);
	assert.deepEqual(errors, []);
	await page.close();
};
