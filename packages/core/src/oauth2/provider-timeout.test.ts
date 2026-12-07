import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apple } from "../social-providers/apple";
import { facebook } from "../social-providers/facebook";
import { github } from "../social-providers/github";
import { gitlab } from "../social-providers/gitlab";
import { google } from "../social-providers/google";
import { microsoft } from "../social-providers/microsoft-entra-id";
import { validateAuthorizationCode } from "./validate-authorization-code";

/**
 * @see https://github.com/better-auth/better-auth/issues/13086
 */

const TIMEOUT_MS = 150;
// The unfixed code waits forever, so each test fails by hitting this limit
// instead of hanging the run.
const TEST_LIMIT_MS = 5_000;

type Stall = "no-headers" | "stalled-body";

let server: Server | undefined;

/**
 * Starts a local server that never completes a response. `no-headers` accepts
 * the request and stays silent. `stalled-body` sends status and headers plus
 * the start of a JSON body, then stops.
 *
 * `fast` paths answer normally with the given JSON.
 */
async function startStallingServer(
	stall: Stall,
	fast: Record<string, unknown> = {},
) {
	const requests: string[] = [];
	server = createServer((req, res) => {
		const path = new URL(req.url ?? "/", "http://localhost").pathname;
		requests.push(path);
		if (path in fast) {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify(fast[path]));
			return;
		}
		if (stall === "stalled-body") {
			res.writeHead(200, { "content-type": "application/json" });
			res.write('{"access_token":"half');
		}
	});
	await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return { origin, requests };
}

/**
 * Sends requests meant for a provider's fixed HTTPS host to the local server,
 * keeping the path and the caller's `signal`.
 */
function routeFetchTo(origin: string) {
	const realFetch = globalThis.fetch;
	vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(
			input instanceof Request ? input.url : input.toString(),
		);
		return realFetch(`${origin}${url.pathname}${url.search}`, init);
	});
}

afterEach(async () => {
	vi.unstubAllGlobals();
	if (server) {
		server.closeAllConnections();
		await new Promise((resolve) => server!.close(resolve));
		server = undefined;
	}
});

const stalls: Stall[] = ["no-headers", "stalled-body"];

describe.each(stalls)("provider request timeout (%s)", (stall) => {
	it(
		"bounds the authorization code exchange",
		async () => {
			const { origin } = await startStallingServer(stall);
			const started = Date.now();
			await expect(
				validateAuthorizationCode({
					code: "code",
					redirectURI: "http://localhost:3000/api/auth/callback/test",
					options: {
						clientId: "id",
						clientSecret: "secret",
						timeout: TIMEOUT_MS,
					},
					tokenEndpoint: `${origin}/token`,
				}),
			).rejects.toMatchObject({ name: "TimeoutError" });
			expect(Date.now() - started).toBeLessThan(TEST_LIMIT_MS);
		},
		TEST_LIMIT_MS,
	);

	it(
		"bounds a user info request",
		async () => {
			const { origin } = await startStallingServer(stall);
			const provider = gitlab({
				clientId: "id",
				clientSecret: "secret",
				issuer: origin,
				timeout: TIMEOUT_MS,
			});
			await expect(
				provider.getUserInfo({ accessToken: "token" }),
			).rejects.toMatchObject({ name: "TimeoutError" });
		},
		TEST_LIMIT_MS,
	);

	it(
		"bounds the second request of a multi-request user info flow",
		async () => {
			const { origin, requests } = await startStallingServer(stall, {
				"/user": { id: 1, login: "octocat", name: "Octo Cat", email: null },
			});
			routeFetchTo(origin);
			const provider = github({
				clientId: "id",
				clientSecret: "secret",
				timeout: TIMEOUT_MS,
			});
			await expect(
				provider.getUserInfo({ accessToken: "token" }),
			).rejects.toMatchObject({ name: "TimeoutError" });
			expect(requests).toEqual(["/user", "/user/emails"]);
		},
		TEST_LIMIT_MS,
	);

	// Facebook's /me goes through betterFetch directly, so a timeout added only
	// to fetchRefusingRedirects would miss it.
	it(
		"bounds Facebook's Graph /me request",
		async () => {
			const { origin, requests } = await startStallingServer(stall, {
				"/debug_token": {
					data: { is_valid: true, app_id: "fb-app", user_id: "1" },
				},
			});
			routeFetchTo(origin);
			const provider = facebook({
				clientId: "fb-app",
				clientSecret: "fb-secret",
				timeout: TIMEOUT_MS,
			});
			await expect(
				provider.getUserInfo({ accessToken: "token" }),
			).rejects.toMatchObject({ name: "TimeoutError" });
			expect(requests).toEqual(["/debug_token", "/me"]);
		},
		TEST_LIMIT_MS,
	);

	it(
		"bounds Facebook's debug_token request",
		async () => {
			const { origin, requests } = await startStallingServer(stall);
			routeFetchTo(origin);
			const provider = facebook({
				clientId: "fb-app",
				clientSecret: "fb-secret",
				timeout: TIMEOUT_MS,
			});
			await expect(
				provider.getUserInfo({ accessToken: "token" }),
			).rejects.toMatchObject({ name: "TimeoutError" });
			expect(requests).toEqual(["/debug_token"]);
		},
		TEST_LIMIT_MS,
	);

	it(
		"bounds the Google key set request",
		async () => {
			const { origin, requests } = await startStallingServer(stall);
			routeFetchTo(origin);
			const provider = google({
				clientId: "id",
				clientSecret: "secret",
				timeout: TIMEOUT_MS,
			});
			await expect(
				provider.idToken!.jwks!({ alg: "RS256", kid: "key" } as never),
			).rejects.toMatchObject({ name: "TimeoutError" });
			expect(requests).toEqual(["/oauth2/v3/certs"]);
		},
		TEST_LIMIT_MS,
	);

	it(
		"bounds the Apple key set request",
		async () => {
			const { origin, requests } = await startStallingServer(stall);
			routeFetchTo(origin);
			const provider = apple({
				clientId: "id",
				clientSecret: "secret",
				timeout: TIMEOUT_MS,
			});
			await expect(
				provider.idToken!.jwks!({ alg: "RS256", kid: "key" } as never),
			).rejects.toMatchObject({ name: "TimeoutError" });
			expect(requests).toEqual(["/auth/keys"]);
		},
		TEST_LIMIT_MS,
	);
});

describe.each(stalls)("Microsoft Entra ID photo timeout (%s)", (stall) => {
	it(
		"signs in without the photo when its request times out",
		async () => {
			const { origin, requests } = await startStallingServer(stall);
			routeFetchTo(origin);
			const provider = microsoft({
				clientId: "id",
				clientSecret: "secret",
				timeout: TIMEOUT_MS,
			});
			const encode = (value: object) =>
				Buffer.from(JSON.stringify(value)).toString("base64url");
			const idToken = `${encode({ alg: "none" })}.${encode({
				oid: "user-oid",
				email: "user@example.com",
				name: "User",
			})}.`;
			const result = await provider.getUserInfo({
				idToken,
				accessToken: "token",
			});
			expect(result?.user.email).toBe("user@example.com");
			expect(result?.user.image).toBeUndefined();
			expect(requests).toEqual(["/v1.0/me/photos/48x48/%24value"]);
		},
		TEST_LIMIT_MS,
	);
});

describe("provider request timeout (unset)", () => {
	it(
		"leaves a slow but answering endpoint alone",
		async () => {
			server = createServer((_req, res) => {
				setTimeout(() => {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(JSON.stringify({ access_token: "slow-token" }));
				}, TIMEOUT_MS * 2);
			});
			await new Promise<void>((resolve) =>
				server!.listen(0, "127.0.0.1", resolve),
			);
			const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
			const tokens = await validateAuthorizationCode({
				code: "code",
				redirectURI: "http://localhost:3000/api/auth/callback/test",
				options: { clientId: "id", clientSecret: "secret" },
				tokenEndpoint: `${origin}/token`,
			});
			expect(tokens.accessToken).toBe("slow-token");
		},
		TEST_LIMIT_MS,
	);
});
