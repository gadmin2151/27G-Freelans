// This page never loads a remote schema or persists credentials in browser storage.
window.SwaggerUIBundle({
	url: "/openapi.json",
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
