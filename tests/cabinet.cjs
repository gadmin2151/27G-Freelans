const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");

// Use only the browser suite's temporary ledger. The account and staff user
// must have independent cookies throughout the request and dispute workflow.
module.exports = async function testCabinet(browser, url, token, staff) {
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
	const payer = await api("save_company", { name: "Cabinet Agency SRL" });
	const client = await api("save_company", { name: "Cabinet Store SRL" });
	const login = "cabinet.agency";
	const password = randomBytes(24).toString("hex");
	const title = "Подключение принтера";
	const note = "Касса в торговом зале";
	const task = "Пробная печать";
	const comment = "Тестовая страница напечатана";
	const reason = "Проверьте качество печати";
	const reply = "Печать проверена на месте";
	const context = await browser.newContext({
		locale: "ru-RU",
		viewport: { width: 390, height: 844 },
		reducedMotion: "reduce",
	});
	const page = await context.newPage();
	page.setDefaultTimeout(5000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.name));
	const button = (scope, name) =>
		scope.getByRole("button", { name, exact: true });
	async function submit(tab, path, trigger) {
		const [response] = await Promise.all([
			tab.waitForResponse((r) => r.url() === `${url}${path}`),
			trigger.click(),
		]);
		assert.equal(response.status(), 200, path);
		return response.json();
	}
	async function snapshot(name) {
		await page.evaluate(() => document.fonts.ready);
		assert(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth,
			),
		);
		await page.screenshot({
			path: require("node:path").join(
				require("node:os").tmpdir(),
				`worktask-cabinet-${name}.png`,
			),
			animations: "disabled",
		});
	}
	try {
		await staff.reload();
		await button(staff, "Кабинеты").click();
		await button(staff, "Аккаунты").click();
		await button(staff, "Создать аккаунт").click();
		const editor = staff.locator(".portal-account-editor");
		await editor.locator("select").selectOption(String(payer.id));
		await editor.locator("[name=login]").fill(login);
		await editor.locator(`[name=client_ids][value="${client.id}"]`).check();
		for (const name of ["password", "confirm"]) {
			await editor
				.locator(`[name=${name}]`)
				.fill(password)
				.catch(() => {
					throw new Error("Could not fill the new account password");
				});
		}
		const account = await submit(
			staff,
			"/api/v1/save_portal_account",
			button(editor, "Сохранить"),
		);
		assert.equal(account.allow_details, true);
		assert.deepEqual(account.client_ids, [client.id]);
		await page.goto(`${url}/#cabinet`);
		const signin = page.locator(".portal-login .signin");
		await signin.waitFor();
		await snapshot("login");
		assert.equal(await page.locator("html").getAttribute("lang"), "ru");
		await signin.locator("[name=login]").fill(login);
		const secret = signin.locator("[name=current_password]");
		await secret.waitFor();
		await secret.fill(password).catch(() => {
			throw new Error("Could not fill the cabinet password");
		});
		await button(signin, "Войти").click();
		await page
			.getByRole("heading", { name: payer.name, exact: true })
			.waitFor();
		await button(page, "Новая задача").click();
		const form = page.locator(".portal-task");
		await form.locator("[name=client_id]").selectOption(String(client.id));
		await form.locator("[name=title]").fill(title);
		await form.locator("[name=note]").fill(note);
		const { work_id } = await submit(
			page,
			"/portal/create_task",
			button(form, "Отправить"),
		);
		const row = page.locator(".guest-row").filter({ hasText: title });
		await row.getByText("В работе", { exact: true }).waitFor();
		assert.equal(
			await button(page, "В работе").getAttribute("aria-pressed"),
			"true",
		);
		assert.match(await row.innerText(), /Cabinet Store SRL/);
		assert.equal(
			await page.locator(".payer-totals, .guest-charges").count(),
			0,
		);
		assert.doesNotMatch(await row.innerText(), /EUR|MDL|USD|Цена/);
		await snapshot("active");

		const notice = (tab, kind) =>
			tab.locator(
				`.notification-row[data-kind="${kind}"][data-work-id="${work_id}"]`,
			);
		const staffDetail = staff.locator("dialog .details");
		const openStaffNotice = async (kind) => {
			await staff.bringToFront();
			await staff.reload();
			await button(staff, "Уведомления").click();
			await notice(staff, kind).filter({ hasText: title }).click();
			await staffDetail.getByText(title, { exact: true }).waitFor();
		};
		await openStaffNotice("request");
		await staffDetail.getByText("Цена не задана", { exact: true }).waitFor();
		await button(staff.getByRole("dialog"), "Закрыть").click();
		const { id: task_id } = await api("save_work_task", {
			work_id,
			title: task,
		});
		await api("add_work_comment", { work_id, task_id, message: comment });
		await api("add_attachment", {
			work_id,
			task_id,
			category: "photo",
			name: "test.png",
			content_base64:
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
		});
		const { version, work_date } = await api("get_work", { id: work_id });
		await api("save_work", {
			id: work_id,
			version,
			work_date,
			client_id: client.id,
			payer_id: payer.id,
			title,
			note,
			state: "done",
			price_minor: 42500,
			minutes: 45,
		});

		await page.bringToFront();
		await page.reload();
		await button(page, "Уведомления").click();
		for (const kind of ["task", "comment", "file", "completed"]) {
			await notice(page, kind).filter({ hasText: title }).waitFor();
		}
		await notice(page, "completed").click();
		const details = page.locator(".guest-details");
		await details.getByText(note, { exact: true }).waitFor();
		await button(page.getByRole("dialog"), "Закрыть").click();
		await button(page, "Выполненные работы").click();
		await button(row, title).click();
		await button(details, task).click();
		await details.locator(".guest-comment").getByText(comment).waitFor();
		await snapshot("details");
		await button(details, "Открыть фото test.png").click();
		await page.waitForFunction(() => {
			const image = document.querySelector(".guest-gallery img");
			return image?.complete && image.naturalWidth > 0;
		});
		await button(
			page.getByRole("dialog", { name: "Фотографии" }),
			"Закрыть",
		).click();
		await button(details, "Оспорить задачу").click();
		await page.locator("textarea[name=reason]").fill(reason);
		await submit(page, "/portal/dispute", button(page, "Отправить спор"));
		await details.getByText(reason, { exact: true }).waitFor();
		await openStaffNotice("dispute");
		await staffDetail.getByText(reason, { exact: true }).waitFor();
		assert.equal(await button(staffDetail, "Внести оплату").count(), 0);
		await button(staffDetail, "Завершить").click();
		await staff.locator("dialog textarea[name=reason]").fill(reply);
		await submit(
			staff,
			"/api/v1/resolve_dispute",
			button(staff, "Подтвердить завершение"),
		);
		await staff.getByRole("dialog").waitFor({ state: "hidden" });
		await page.bringToFront();
		await page.reload();
		await button(row, title).click();
		await details.getByText(reply, { exact: false }).waitFor();
		assert.equal(await button(details, "Оспорить задачу").count(), 0);
		await button(page.getByRole("dialog"), "Закрыть").click();
		await button(page, "Сменить пароль").click();
		const rotation = page.locator(".portal-password");
		const replacement = randomBytes(24).toString("hex");
		for (const field of ["current_password", "password", "confirm"]) {
			await rotation
				.locator(`[name=${field}]`)
				.fill(field === "current_password" ? password : replacement)
				.catch(() => {
					throw new Error("Could not change the cabinet password");
				});
		}
		await submit(page, "/portal/password", button(rotation, "Сохранить"));
		await signin.waitFor();
		await signin.locator("[name=login]").fill(login);
		await secret.fill(replacement).catch(() => {
			throw new Error("Could not fill the cabinet password");
		});
		await button(signin, "Войти").click();
		await button(page, "Выйти").click();
		await signin.waitFor();
		assert.deepEqual(errors, []);
	} finally {
		await context.close();
		await staff.bringToFront();
	}
};
