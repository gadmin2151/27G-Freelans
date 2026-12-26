const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { createHash, randomBytes } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const { createInterface } = require("node:readline");
const testGuestPortal = require("./guest.cjs");

async function listen(child) {
	const lines = createInterface({ input: child.stderr });
	const timer = setTimeout(() => child.kill(), 15000);
	try {
		for await (const line of lines) {
			const match = line.match(
				/Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/,
			);
			if (match) return match[1];
		}
		throw new Error("Isolated server failed to start");
	} finally {
		clearTimeout(timer);
		lines.close();
	}
}

async function test() {
	const browser = await chromium.launch({ headless: true });
	const temp = fs.mkdtempSync(path.join(os.tmpdir(), "worktask-test-"));
	const token = randomBytes(32).toString("hex");
	const password = randomBytes(18).toString("hex");
	const server = spawn(
		".venv/bin/python",
		[
			"-m",
			"uvicorn",
			"app.main:create_app",
			"--factory",
			"--no-access-log",
			"--no-use-colors",
			"--host",
			"127.0.0.1",
			"--port",
			"0",
		],
		{
			cwd: path.resolve(__dirname, ".."),
			env: {
				...process.env,
				WORKTASK_DB: path.join(temp, "test.sqlite3"),
				WORKTASK_TOKEN_SHA256: createHash("sha256").update(token).digest("hex"),
			},
		},
	);
	try {
		const url = await listen(server);
		const page = await browser.newPage({
			viewport: { width: 1440, height: 1000 },
			locale: "ru-RU",
			reducedMotion: "no-preference",
		});
		const errors = [];
		page.setDefaultTimeout(5000);
		page.on("pageerror", (e) => {
			console.error(e.message);
			errors.push(e.message);
		});
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text().slice(0, 100));
		});
		page.on("response", (r) => {
			if (!r.ok() && r.status() !== 304) console.error(r.status(), r.url());
		});
		const shot = async (name) =>
			page.screenshot({
				path: path.join(os.tmpdir(), `worktask-${name}.png`),
				animations: "disabled",
			});
		const button = (name) => page.getByRole("button", { name, exact: true });
		const signUp = async (target, secret) => {
			await target.locator("#password").fill(secret);
			await target.locator("#confirm").fill(secret);
			await target.locator(".signin button[type=submit]").click();
		};
		const mobile = async (name) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await page.waitForFunction(() => {
				const graph = document.querySelector(".plot svg");
				return (
					!graph ||
					Math.abs(graph.viewBox.baseVal.width - graph.clientWidth) < 1
				);
			});
			assert.ok(
				await page
					.locator(".plot text")
					.evaluateAll((labels) => labels.every((el) => el.getBBox().x >= 0)),
			);
			await shot(name);
			assert.equal(
				await page.evaluate(() => document.documentElement.scrollWidth),
				390,
			);
			await page.setViewportSize({ width: 1440, height: 1000 });
		};
		await page.goto(`${url}/docs`);
		await page.locator(".swagger-ui .opblock").first().waitFor();
		await page
			.getByRole("button", { name: /Authorize/ })
			.first()
			.click();
		await page.locator(".auth-container input").first().fill(token);
		await page.locator(".auth-container button.authorize").click();
		await page.locator(".dialog-ux button.close-modal").click();
		const summary = page
			.locator(".opblock")
			.filter({ hasText: "/api/v1/report" })
			.first();
		await summary.locator(".opblock-summary").click();
		await summary.locator("button.try-out__btn").click();
		const response = page.waitForResponse(
			(r) => r.url() === `${url}/api/v1/report`,
		);
		await summary.locator("button.execute").click();
		assert.equal((await response).status(), 200);
		await page.goto(url);
		await page.locator("#owner").waitFor();
		await page.evaluate(() => document.fonts.ready);
		await shot("setup");
		await mobile("setup-mobile");
		await page.locator("input[type=file]").setInputFiles({
			name: "worktask.token",
			mimeType: "text/plain",
			buffer: Buffer.from(token),
		});
		await page.waitForFunction(
			() => document.querySelector("#owner").value.length === 64,
		);
		await signUp(page, password);
		await page.locator(".metrics").waitFor();
		await page.reload();
		await page.locator(".plot").waitFor();
		await page
			.getByText("Нет работ за выбранный период", { exact: false })
			.waitFor();
		const debts = page.getByRole("region", {
			name: "Задолженность за всё время",
		});
		const owed = debts.getByRole("button", { name: /Общий долг/ });
		const overdue = debts.getByRole("button", { name: /Просрочено/ });
		const licenses = debts.getByRole("button", { name: /Долг по лицензиям/ });
		const amount = async (widget, expected) => {
			const value = widget.locator(".metric-value");
			await value.waitFor();
			assert.equal(
				(await value.textContent()).replaceAll(/\s/g, ""),
				`${expected}MDL`,
			);
		};
		await amount(owed, "0");
		await debts.getByText("Неоплаченных чеков нет").waitFor();
		await shot("empty");
		for (const [section, action] of [
			["Таймер и пакеты", "Новый таймер"],
			["Реестр лицензий", "Добавить устройство"],
			["Кабинеты", "Создать ссылку"],
		]) {
			await button(section).click();
			await button(action).waitFor();
		}
		await button("Обзор").click();
		await button("Свернуть меню").click();
		await button("Развернуть меню").click();
		await button("Пользователи").click();
		await button("Новый пользователь").click();
		const modal = page.getByRole("dialog");
		await modal.locator("[name=login]").fill("reader");
		await modal.locator("[name=name]").fill("Сотрудник");
		await shot("rights");
		await button("Сохранить").click();
		const activation = await modal
			.getByLabel("Код активации", { exact: true })
			.inputValue();
		await button("Готово").click();
		await page.getByText("Ожидает входа").waitFor();
		await shot("users");
		const reader = await browser.newPage({
			locale: "ru-RU",
			viewport: { width: 390, height: 844 },
			reducedMotion: "reduce",
		});
		reader.setDefaultTimeout(5000);
		reader.on("pageerror", (e) => errors.push(e.message));
		await reader.goto(url);
		const sunrise = (target) =>
			target
				.locator(".landscape")
				.evaluate((el) => getComputedStyle(el, "::before").animationName);
		assert.equal(await sunrise(reader), "none");
		await reader.getByText("Ввести код активации").click();
		await reader.locator("[name=code]").fill(activation);
		await signUp(reader, randomBytes(18).toString("hex"));
		await reader.getByText("Нет работ за выбранный период").waitFor();
		assert.equal(
			await reader
				.locator("main header")
				.evaluate((el) => getComputedStyle(el).animationName),
			"none",
		);
		await reader.getByRole("button", { name: "Меню" }).click();
		await reader.getByRole("button", { name: "Компании" }).waitFor();
		for (const name of [
			"Добавить работу",
			"Пользователи",
			"Отчёты",
			"Оплаты",
		]) {
			assert.equal(
				await reader.getByRole("button", { name, exact: true }).count(),
				0,
			);
		}

		await button("Моя учётная запись").click();
		await button("Выйти").click();
		await button("Войти").waitFor();
		assert.notEqual(await sunrise(page), "none");
		await shot("login");
		await mobile("login-mobile");
		await page.locator("[name=login]").fill("gadmin");
		await page.locator("#current_password").fill(password);
		await button("Войти").click();
		assert.notEqual(
			await page
				.locator(".metrics")
				.evaluate((el) => getComputedStyle(el).animationName),
			"none",
		);
		await button("Обзор").click();
		await button("Добавить работу").first().click();
		await shot("form");
		const dialog = page.getByRole("dialog").last();
		const submit = () => dialog.locator("button[type=submit]").click();
		await dialog.locator("[name=title]").fill("Работа через посредника");
		await button("Добавить клиента").click();
		await dialog.locator("[name=name]").fill("Новый клиент SRL");
		await dialog.locator("#rate").fill("500");
		await submit();
		await button("Добавить плательщика").click();
		await dialog.locator("[name=name]").fill("Demo Partner SRL");
		await submit();
		await dialog.getByLabel("Часы").fill("2");
		await dialog.getByLabel("Минуты").fill("30");
		assert.equal(
			(await dialog.locator(".total strong").textContent()).replaceAll(
				/\s/g,
				"",
			),
			"1250MDL",
		);
		await submit();
		await button("Работа через посредника").click();
		await dialog.getByText("Demo Partner SRL", { exact: true }).waitFor();
		await button("Внести оплату").click();
		await dialog.locator("#payment").fill("250,40");
		await submit();
		await dialog.getByText(/999,60/).waitFor();
		await shot("details");
		const documentName = "demo-contract.pdf";
		const payload = Buffer.from("%PDF-1.7\n% demo fixture\n%%EOF");
		await dialog.locator("input[type=file]").setInputFiles({
			name: documentName,
			mimeType: "application/pdf",
			buffer: payload,
		});
		await dialog.getByText(documentName, { exact: true }).waitFor();
		const [download] = await Promise.all([
			page.waitForEvent("download"),
			button(`Скачать ${documentName}`).click(),
		]);
		assert.equal(download.suggestedFilename(), documentName);
		assert.deepEqual(fs.readFileSync(await download.path()), payload);
		await mobile("files-mobile");
		await page.keyboard.press("Escape");
		await page.keyboard.press("Control+k");
		await dialog.getByRole("searchbox").fill("demo-contract");
		await dialog.getByRole("button", { name: /demo-contract/ }).click();
		await dialog.getByText(documentName, { exact: true }).waitFor();
		await button(`Удалить ${documentName}`).click();
		await button("Удалить").click();
		await dialog
			.getByText(documentName, { exact: true })
			.waitFor({ state: "detached" });
		await page.keyboard.press("Escape");
		await button("Журнал действий").click();
		await page
			.getByLabel("Все действия", { exact: true })
			.selectOption("add_attachment");
		await page
			.locator(".audit-panel tbody")
			.getByText("Добавлено вложение")
			.waitFor();
		await shot("audit");
		await mobile("audit-mobile");
		await page.locator(".audit-panel tbody button").first().click();
		await dialog
			.getByText("Работа через посредника", { exact: true })
			.waitFor();
		await page.keyboard.press("Escape");
		await button("Обзор").click();
		await amount(owed, "999,60");
		await debts.getByRole("button", { name: /Demo Partner SRL/ }).click();
		await button("Работа через посредника").click();
		assert.equal(
			await page.getByLabel("Период", { exact: true }).inputValue(),
			"all",
		);
		assert.equal(
			await page.getByLabel("Статус", { exact: true }).inputValue(),
			"outstanding",
		);
		assert.equal(
			await page
				.getByLabel("Все плательщики")
				.locator("option:checked")
				.textContent(),
			"Demo Partner SRL",
		);
		await button("Отменить оплату").click();
		await button("Подтвердить отмену").click();
		await dialog.getByText("Отменена").waitFor();
		await page.keyboard.press("Escape");
		await button("Обзор").click();
		await amount(owed, "1250");
		await button("Подписки").click();
		await button("Добавить подписку").click();
		await dialog.locator("[name=title]").fill("Лицензия для проверки");
		await dialog
			.getByLabel("Выберите клиента")
			.selectOption({ label: "Новый клиент SRL" });
		await dialog.locator("#price").fill("1350");
		const first = dialog.getByLabel("Начало подписки");
		const month = await first.inputValue();
		assert.match(month, /^\d{4}-\d{2}-01$/);
		assert.equal(await dialog.locator("[name=days]").count(), 0);
		const monthlyDue = dialog.getByLabel("Дата оплаты", { exact: true });
		assert.equal(await monthlyDue.inputValue(), "");
		await monthlyDue.fill(month);
		const prev = new Date(month);
		prev.setUTCMonth(prev.getUTCMonth() - 1, 15);
		await first.fill(prev.toISOString().slice(0, 10));
		await shot("subscription");
		await submit();
		await page.getByText("Лицензия для проверки", { exact: true }).waitFor();
		await page
			.getByRole("row")
			.filter({ hasText: "Лицензия для проверки" })
			.getByText("Чеки", { exact: true })
			.click();
		await button("Лицензия для проверки").first().click();
		const firstDay = month.split("-").reverse().join(".");
		await dialog
			.locator("dd")
			.getByText(firstDay, { exact: true })
			.first()
			.waitFor();
		assert.equal(
			await dialog.locator("dd").getByText(firstDay, { exact: true }).count(),
			2,
		);
		await dialog
			.getByText("Новый клиент SRL", { exact: true })
			.first()
			.waitFor();
		await page.keyboard.press("Escape");
		await button("Компании").click();
		await page
			.getByRole("row")
			.filter({ hasText: "Новый клиент SRL" })
			.getByText("Отчёт", { exact: true })
			.click();
		await page.locator("tbody").getByText("Demo Partner SRL").waitFor();
		await button("По месяцам").click();
		await shot("report");
		await button("Сроки долга").click();
		await page.getByRole("columnheader", { name: "Без просрочки" }).waitFor();
		await page.locator("tbody").getByText("Demo Partner SRL").waitFor();
		const csv = page.waitForEvent("download");
		await button("Чеки CSV").click();
		const file = await csv;
		assert.equal(await file.failure(), null);
		assert.match(
			require("node:fs").readFileSync(await file.path(), "utf8"),
			/Работа через посредника/,
		);
		await button("Обзор").click();
		await amount(owed, "3950");
		await amount(licenses, "2700");
		await licenses.click();
		await button("Лицензия для проверки").first().waitFor();
		assert.equal(await button("Лицензия для проверки").count(), 2);
		assert.equal(await button("Работа через посредника").count(), 0);
		await button("Обзор").click();
		await button("Предыдущий месяц").click();
		await page
			.locator(".metrics")
			.getByText(/1\s350/)
			.first()
			.waitFor();
		await amount(owed, "3950");
		await overdue.click();
		await button("Лицензия для проверки").first().waitFor();
		assert.equal(
			await page.getByLabel("Период", { exact: true }).inputValue(),
			"all",
		);
		assert.equal(
			await page.getByLabel("Статус", { exact: true }).inputValue(),
			"overdue",
		);
		await button("Обзор").click();
		await owed.click();
		await button("Работа через посредника").waitFor();
		assert.equal(await button("Лицензия для проверки").count(), 2);
		await button("Обзор").click();
		await button("Все плательщики").click();
		await page.getByRole("combobox", { name: "За период" }).waitFor();
		assert.equal(await page.getByLabel("За период").inputValue(), "all");
		await button("Обзор").click();
		await button("Следующий месяц").click();
		await page.locator(".metrics").waitFor();
		await page
			.getByRole("button", { name: "Работа через посредника" })
			.waitFor();
		await page.locator(".toast").waitFor({ state: "hidden" });
		await page.mouse.move(0, 0);
		await shot("desktop");
		await mobile("mobile");
		await owed.click();
		const all = page.getByRole("checkbox", { name: "Выбрать все на странице" });
		const boxes = page.getByRole("checkbox", { name: /Выбрать чек №/ });
		const settle = button("Отметить оплаченными");
		await all.check();
		assert.equal(await page.locator("tbody input:checked").count(), 3);
		await button("Снять выбор").click();
		assert.equal(await settle.count(), 0);
		await boxes.first().check();
		await page.getByLabel("Тип работы").selectOption("monthly");
		await button("Лицензия для проверки").first().waitFor();
		assert.equal(await page.locator("tbody input:checked").count(), 0);
		await page.getByLabel("Тип работы").selectOption("");
		await button("Работа через посредника").click();
		await button("Внести оплату").click();
		await dialog.locator("#payment").fill("250,40");
		await submit();
		await dialog.getByText(/999,60/).waitFor();
		await page.keyboard.press("Escape");
		await all.check();
		await boxes.last().uncheck();
		assert.equal(await all.evaluate((el) => el.indeterminate), true);
		await page
			.locator(".selection-bar")
			.getByText(/2\s349,60/)
			.waitFor();
		await page.locator(".toast").waitFor({ state: "hidden" });
		await shot("selection");
		await mobile("selection-mobile");
		await settle.click();
		await dialog.getByText(/2\s349,60/).waitFor();
		assert.equal(await dialog.locator("input[name=date]").inputValue(), "");
		await shot("confirm");
		await button("Отмена").click();
		assert.equal(await page.locator("tbody input:checked").count(), 2);
		await settle.click();
		await button("Подтвердить оплату").click();
		await page.getByText(/Оплачено 2 · 2\s349,60 MDL/).waitFor();
		await all.waitFor();
		assert.equal(await boxes.count(), 1);
		assert.equal(await page.locator("tbody input:checked").count(), 0);
		await button("Обзор").click();
		await amount(owed, "1350");
		await amount(licenses, "1350");
		await amount(overdue, "1350");
		await owed.click();
		await boxes.first().check();
		await settle.click();
		await dialog
			.locator("input[name=date]")
			.fill(prev.toISOString().slice(0, 10));
		await button("Подтвердить оплату").click();
		await page
			.getByText("Нет работ за выбранный период", { exact: false })
			.waitFor();
		await button("Обзор").click();
		await amount(owed, "0");
		await debts.getByText("Неоплаченных чеков нет").waitFor();
		// Verify page-local selection and persistence across pages of the same filter.
		await button("Подписки").click();
		await button("Добавить подписку").click();
		await dialog.locator("[name=title]").fill("Архивная лицензия");
		await dialog
			.getByLabel("Выберите клиента")
			.selectOption({ label: "Новый клиент SRL" });
		await dialog.locator("#price").fill("10");
		await first.fill("2021-01-01");
		await dialog.locator("[name=end]").fill("2022-09-30");
		await submit();
		await page.getByText("Архивная лицензия", { exact: true }).waitFor();
		await button("Обзор").click();
		await amount(owed, "210");
		await amount(overdue, "0");
		await owed.click();
		await all.check();
		assert.equal(await page.locator("tbody input:checked").count(), 20);
		await button("Далее").click();
		await all.waitFor();
		assert.equal(await boxes.count(), 1);
		assert.equal(await all.isChecked(), false);
		await all.check();
		await button("Назад").click();
		await all.waitFor();
		assert.ok(await all.isChecked());
		await settle.click();
		assert.equal(await dialog.locator(".settlement-list > div").count(), 21);
		await button("Подтвердить оплату").click();
		await page
			.getByText("Нет работ за выбранный период", { exact: false })
			.waitFor();
		await button("Обзор").click();
		await amount(owed, "0");
		// Language and currency are independent settings shared across browser contexts.
		const login = await browser.newPage({
			locale: "ro-MD",
			viewport: { width: 390, height: 844 },
		});
		login.setDefaultTimeout(5000);
		login.on("pageerror", (e) => errors.push(e.message));
		await login.goto(url);
		await login
			.getByRole("heading", { name: "Autentificare", exact: true })
			.waitFor();
		assert.equal(await login.locator("html").getAttribute("lang"), "ro");
		const language = page.locator("select[name=language]");
		const currency = page.locator("select[name=currency]");
		const save = page.locator(".preferences button[type=submit]");
		const changeLanguage = async (value, heading) => {
			await language.selectOption(value);
			await save.click();
			await page.getByRole("heading", { name: heading, exact: true }).waitFor();
			assert.equal(await language.inputValue(), value);
			assert.equal(await currency.inputValue(), "MDL");
		};
		await button("Настройки").click();
		assert.equal(await language.inputValue(), "auto");
		await changeLanguage("ro", "Setări");
		const cabinet = await browser.newPage({ locale: "en-US" });
		cabinet.setDefaultTimeout(5000);
		await cabinet.goto(`${url}/#cabinet`);
		await cabinet
			.getByRole("heading", { name: "Portalul plătitorului", exact: true })
			.waitFor();
		assert.equal(await cabinet.locator("html").getAttribute("lang"), "ro");
		await cabinet.close();
		await mobile("settings-ro");
		await reader.reload();
		await reader.getByRole("heading", { name: "Lucrări și facturi" }).waitFor();
		assert.equal(await reader.locator("html").getAttribute("lang"), "ro");
		await reader.close();
		await login.goto(`${url}/docs`);
		await login
			.locator(".swagger-ui .info .title")
			.filter({ hasText: "Documentația API" })
			.waitFor();
		await login
			.getByText("Rezumat, datorii și încasări", { exact: true })
			.waitFor();
		await changeLanguage("en", "Settings");
		await page.reload();
		await button("Reports").click();
		const englishCsv = page.waitForEvent("download");
		await button("Invoices CSV").click();
		assert.match(
			fs.readFileSync(await (await englishCsv).path(), "utf8"),
			/Date;Work;Client;Payer/,
		);
		await button("Reconciliation statement").click();
		assert.equal(await page.getByLabel("PDF language").inputValue(), "en");
		await login.reload();
		await login
			.getByText("Summary, debts and payments received", { exact: true })
			.waitFor();
		await login.goto(url);
		await login.getByRole("button", { name: "Sign in", exact: true }).waitFor();
		await login.locator("[name=login]").fill("reader");
		await login
			.locator("#current_password")
			.fill(randomBytes(18).toString("hex"));
		await login.getByRole("button", { name: "Sign in", exact: true }).click();
		await login.getByText("Incorrect username or password").waitFor();
		assert.equal(await login.locator("html").getAttribute("lang"), "en");
		await button("Settings").click();
		await currency.selectOption("EUR");
		assert.equal(await save.isDisabled(), true);
		await page.locator(".currency-warning input").check();
		await save.click();
		await page.locator(".preferences button[type=submit]:disabled").waitFor();
		await page.locator(".currency-warning").waitFor({ state: "hidden" });
		assert.equal(await currency.inputValue(), "EUR");
		assert.equal(await language.inputValue(), "en");
		await language.selectOption("auto");
		await save.click();
		await button("Настройки").waitFor();
		assert.equal(await currency.inputValue(), "EUR");
		assert.equal(await language.inputValue(), "auto");
		await login.reload();
		await login
			.getByRole("heading", { name: "Autentificare", exact: true })
			.waitFor();
		await login.close();
		const fallback = await browser.newPage({ locale: "fr-FR" });
		fallback.setDefaultTimeout(5000);
		await fallback.goto(url);
		await fallback
			.getByRole("heading", { name: "Sign in", exact: true })
			.waitFor();
		await fallback.evaluate(() => {
			Object.defineProperty(navigator, "languages", {
				value: ["de-DE", "ro-RO", "en-US"],
			});
			window.dispatchEvent(new Event("languagechange"));
		});
		await fallback
			.getByRole("heading", { name: "Autentificare", exact: true })
			.waitFor();
		await fallback.close();
		await testGuestPortal(browser, url, token);
		await require("./cabinet.cjs")(browser, url, token, page);
		await page.reload();
		await button("Компании").click();
		await button("Кабинет плательщика · Demo Studio SRL").click();
		const issue = page.getByRole("dialog");
		assert.equal(await issue.getByLabel("Роль").inputValue(), "payer");
		assert.equal(
			await issue
				.locator("select")
				.first()
				.locator("option:checked")
				.textContent(),
			"Demo Studio SRL",
		);
		await issue.getByRole("button", { name: "Отмена" }).click();
		await issue.waitFor({ state: "hidden" });
		await button("Создать ссылку").click();
		assert.equal(await issue.getByLabel("Роль").inputValue(), "client");
		await issue.getByRole("button", { name: "Отмена" }).click();
		assert.deepEqual(errors, []);
		console.log("Isolated browser workflow passed. Screenshots:", os.tmpdir());
	} finally {
		if (server.exitCode === null && server.signalCode === null) {
			const stopped = once(server, "exit");
			server.kill();
			await stopped;
		}
		fs.rmSync(temp, { recursive: true, force: true });
		await browser.close();
	}
}
test().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
