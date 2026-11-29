// This node runs inside customers' n8n instances. It must not send telemetry anywhere: no error
// reporting or analytics SDK, no request to any host other than the PDF Vector domain the user configured.
// PDF Vector observes n8n traffic server-side instead, through the `x-pdfvector-source: n8n` header the
// credential adds (stored as api_usage.source = n8n by the instance). These tests keep both properties.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const telemetryPackage =
	/(^|\/)(@sentry|sentry|posthog|mixpanel|@segment|analytics-node|@datadog|dd-trace|bugsnag|@bugsnag|rollbar|newrelic|@orchestero\/watch|@opentelemetry)/i;
const telemetryHost =
	/sentry\.io|ingest\.sentry|posthog\.com|i\.posthog|mixpanel\.com|segment\.(io|com)|datadoghq|bugsnag\.com|rollbar\.com|nr-data\.net|watch-in\.orchestero\.com/i;

function filesUnder(dir) {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? filesUnder(path) : [path];
	});
}

test('ships no runtime dependency and no telemetry SDK', () => {
	assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
	const all = [
		...Object.keys(pkg.devDependencies ?? {}),
		...Object.keys(pkg.peerDependencies ?? {}),
		...Object.keys(pkg.optionalDependencies ?? {}),
	];
	assert.deepEqual(
		all.filter((name) => telemetryPackage.test(name)),
		[],
	);
});

test('built output references no telemetry host or SDK', () => {
	const shipped = filesUnder(join(root, 'dist')).filter((file) => /\.(js|json)$/.test(file));
	assert.ok(shipped.length > 0, 'run npm run build first');
	for (const file of shipped) {
		const text = readFileSync(file, 'utf8');
		assert.doesNotMatch(text, telemetryHost, file);
		assert.doesNotMatch(text, /require\(["'](@sentry|posthog|mixpanel|@orchestero\/watch)/, file);
	}
});

test('credential tags every request with x-pdfvector-source: n8n (server-side attribution)', () => {
	const { PDFVectorApi } = require('../dist/credentials/PDFVectorApi.credentials.js');
	const headers = new PDFVectorApi().authenticate.properties.headers;
	assert.equal(headers['x-pdfvector-source'], 'n8n');
});

test('API calls go only to the configured PDF Vector domain', async () => {
	const { apiRequest } = require('../dist/nodes/PdfVector/shared/helpers.js');
	const calls = [];
	const ef = {
		getNode: () => ({ name: 'PDF Vector', type: 'n8n-nodes-pdfvector.pdfVector' }),
		helpers: {
			httpRequestWithAuthentication: async (credentialType, options) => {
				calls.push({ credentialType, options });
				return { ok: true };
			},
		},
	};
	await apiRequest(ef, 'eu.example-instance.test', '/academic/search', { query: 'llm' });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].credentialType, 'pdfVectorApi');
	assert.equal(new URL(calls[0].options.url).host, 'eu.example-instance.test');
});
