// This script is copied as-is, without the React application or its dependencies.
(() => {
	const summaries = {
		get_settings: [
			"Obțineți limba, moneda și versiunea setărilor",
			"Get the language, currency and settings version",
		],
		save_settings: [
			"Schimbați limba interfeței sau moneda pentru toți utilizatorii, fără recalcularea sumelor",
			"Change the global interface language or currency without converting amounts",
		],
		list_companies: [
			"Companii și datorii curente",
			"Companies and current debts",
		],
		save_company: [
			"Creați sau actualizați o companie",
			"Create or update a company",
		],
		list_works: ["Lucrări după perioadă și stare", "Work by period and status"],
		get_work: ["Detaliile facturii", "Invoice details"],
		save_work: [
			"Creați sau actualizați o lucrare",
			"Create or update a work item",
		],
		cancel_work: [
			"Anulați o factură și indicați motivul",
			"Void an invoice and specify the reason",
		],
		list_subscriptions: [
			"Abonamente după client și punct de lucru",
			"Subscriptions by client and site",
		],
		save_subscription: [
			"Creați sau modificați o licență",
			"Create or edit a license",
		],
		license_overview: [
			"Stare și prognoză pentru 3, 6 sau 12 luni",
			"Status and forecast for 3, 6 or 12 months",
		],
		license_history: [
			"Istoricul condițiilor și tarifelor",
			"Terms and rate history",
		],
		list_payments: ["Istoricul încasărilor", "Payment history"],
		record_payment: [
			"Înregistrați o plată integrală sau parțială",
			"Record a full or partial payment",
		],
		settle_works: [
			"Achitați soldurile facturilor selectate",
			"Settle the balances of selected invoices",
		],
		reverse_payment: ["Anulați o plată", "Reverse a payment"],
		preview_allocation: [
			"Previzualizați repartizarea unui transfer fără a-l înregistra",
			"Preview how a transfer would be allocated without recording it",
		],
		report: [
			"Rezumat, datorii și încasări",
			"Summary, debts and payments received",
		],
		compare_work: [
			"Comparați lucrările directe cu cele prin intermediari",
			"Compare direct work with work through intermediaries",
		],
		export_csv: ["Exportați facturile în CSV", "Export invoices as CSV"],
		preview_statement: [
			"Calculați soldurile la data aleasă",
			"Preview reconciliation as of a given date",
		],
		issue_statement: [
			"Salvați versiunea verificată a actului",
			"Save the reviewed statement",
		],
		list_statements: [
			"Arhiva actelor de verificare",
			"Reconciliation statement archive",
		],
		set_statement_status: [
			"Înregistrați expedierea sau răspunsul",
			"Mark a statement as sent or record a response",
		],
		statement_pdf: [
			"Descărcați actul în format PDF în rusă, română sau engleză",
			"Download the statement as a PDF in Russian, Romanian or English",
		],
		list_users: ["Utilizatori și permisiuni", "Users and permissions"],
		save_user: ["Creați sau modificați un cont", "Create or edit an account"],
		set_user_token: [
			"Gestionați cheia personală veche",
			"Manage a legacy personal key",
		],
	};
	const tags = {
		Компании: ["Companii", "Companies"],
		"Работы и чеки": ["Lucrări și facturi", "Work and invoices"],
		Лицензии: ["Licențe", "Licenses"],
		Платежи: ["Plăți", "Payments"],
		Отчёты: ["Rapoarte", "Reports"],
		"Акты сверки": ["Acte de verificare", "Reconciliation statements"],
		Администрирование: ["Administrare", "Administration"],
	};
	const errors = {
		401: [
			"Verificați tokenul și perioada de valabilitate",
			"Check the token and its expiration date",
		],
		403: ["Nu aveți permisiunile necesare", "Insufficient permissions"],
		404: ["Înregistrarea nu a fost găsită", "Record not found"],
		409: [
			"Datele s-au schimbat sau condițiile operațiunii nu sunt îndeplinite",
			"The data has changed or the operation requirements are not met",
		],
		413: ["Cererea depășește 64 KiB", "The request exceeds 64 KiB"],
		422: ["Verificați câmpurile cererii", "Check the request fields"],
		503: [
			"Baza de date este temporar ocupată",
			"The database is temporarily busy",
		],
	};
	const instructions = [
		`În panou, accesați **API și MCP** → **Token nou**. Selectați accesul la API, apoi lipiți doar valoarea tokenului în **Authorize**. Începeți cu \`report\` și corpul cererii \`{}\`.

**Cererile se execută în baza de date de lucru.** Folosiți POST cu JSON. Instrumentele de la \`/mcp\` au aceleași denumiri.
Sumele se exprimă în sutimi din moneda indicată de \`get_settings\`. Datele au formatul AAAA-LL-ZZ, iar lunile AAAA-LL. Fusul orar este Europe/Chisinau. Clientul beneficiază de serviciu, iar plătitorul achită datoria.

Pentru modificări, folosiți valorile curente ale câmpurilor \`id\` și \`version\`. La repetarea unei operațiuni de scriere, transmiteți același \`request_id\` și datele inițiale. Pentru liste, folosiți \`limit\` și \`offset\`. Unde este disponibil, \`with_totals\` oferă totalurile pentru toate rezultatele filtrate.`,
		`In the dashboard, open **API and MCP** → **New token**. Select API access, then paste only the token value into **Authorize**. Start with \`report\` and a request body of \`{}\`.

**Requests run against the live database.** Use POST with JSON. Tool names are the same on \`/mcp\`.
Amounts are in hundredths of the currency returned by \`get_settings\`. Use YYYY-MM-DD for dates and YYYY-MM for months. The time zone is Europe/Chisinau. The client receives the service and the payer settles the debt.

For updates, use the current \`id\` and \`version\`. When retrying a write, send the same \`request_id\` and the original data. For lists, use \`limit\` and \`offset\`. Where supported, \`with_totals\` includes totals across all filtered results.`,
	];

	function localize(spec, lang) {
		if (lang === "ru") return;
		const index = lang === "ro" ? 0 : 1;
		spec.info.description = instructions[index];
		spec.components.securitySchemes.Freelance27G.description = [
			"Token cu acces la HTTP API",
			"Token with HTTP API access",
		][index];
		const permission = ["Permisiune necesară", "Required permission"][index];
		for (const { post } of Object.values(spec.paths)) {
			if (!post || !Object.hasOwn(summaries, post.operationId)) continue;
			post.summary = summaries[post.operationId][index];
			post.tags = post.tags.map((tag) => tags[tag]?.[index] ?? tag);
			post.description = post.description.replace(
				/^Требуемое право/,
				permission,
			);
			for (const [code, response] of Object.entries(post.responses)) {
				if (Object.hasOwn(errors, code))
					response.description = errors[code][index];
			}
		}
	}

	function language(preference) {
		const supported = ["ru", "ro", "en"];
		if (supported.includes(preference)) return preference;
		const languages = navigator.languages?.length
			? navigator.languages
			: [navigator.language];
		return (
			languages
				.map((tag) => tag.toLowerCase().split("-")[0])
				.find((code) => supported.includes(code)) ?? "en"
		);
	}

	async function read(path, method) {
		const response = await fetch(path, {
			method,
			credentials: "omit",
			mode: "same-origin",
			redirect: "error",
			signal: AbortSignal.timeout(15000),
		});
		if (!response.ok) throw new Error("Request failed");
		return response.json();
	}

	async function start() {
		const [session, schema] = await Promise.allSettled([
			read("/session/start", "POST"),
			read("/openapi.json", "GET"),
		]);
		const lang = language(
			session.status === "fulfilled" ? session.value?.language : "auto",
		);
		document.documentElement.lang = lang;
		const title = {
			ru: "Документация API",
			ro: "Documentația API",
			en: "API documentation",
		}[lang];
		document.title = `27G Freelance · ${title}`;
		document.querySelector("header a").textContent = {
			ru: "Перейти в панель",
			ro: "Deschideți panoul",
			en: "Open dashboard",
		}[lang];
		if (
			schema.status === "rejected" ||
			!schema.value?.info?.title ||
			!schema.value.paths ||
			!schema.value.components?.securitySchemes?.Freelance27G
		) {
			document.getElementById("swagger-ui").textContent = {
				ru: "Не удалось загрузить описание API. Обновите страницу.",
				ro: "Descrierea API nu a putut fi încărcată. Reîncărcați pagina.",
				en: "Could not load the API specification. Reload the page.",
			}[lang];
			return;
		}
		const spec = schema.value;
		spec.info.title = `${spec.info.title} · ${title}`;
		localize(spec, lang);
		window.SwaggerUIBundle({
			spec,
			dom_id: "#swagger-ui",
			validatorUrl: null,
			deepLinking: true,
			filter: true,
			docExpansion: "list",
			defaultModelsExpandDepth: -1,
			displayRequestDuration: true,
			persistAuthorization: false,
			queryConfigEnabled: false,
			// Require an explicit API credential even when the panel is open.
			requestInterceptor: (req) => {
				req.credentials = "omit";
				return req;
			},
		});
	}
	start();
})();
