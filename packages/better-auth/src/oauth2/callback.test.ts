import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { GenericEndpointContext } from "@better-auth/core";
import { gitlab } from "@better-auth/core/social-providers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exchangeOAuthCallback } from "./callback";
import { OAUTH_CALLBACK_ERROR_CODES } from "./errors";

let server: Server | undefined;

afterEach(async () => {
	if (server) {
		server.closeAllConnections();
		await new Promise((resolve) => server!.close(resolve));
		server = undefined;
	}
});

async function startStallingServer(stall: "no-headers" | "stalled-body") {
	server = createServer((_req, res) => {
		if (stall === "stalled-body") {
			res.writeHead(200, { "content-type": "application/json" });
			res.write('{"id":1,"usern');
		}
	});
	await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function createContext() {
	const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
	const ctx = {
		context: { baseURL: "http://localhost:3000/api/auth", logger },
	} as unknown as GenericEndpointContext;
	return { ctx, logger };
}

describe("exchangeOAuthCallback", () => {
	/**
	 * @see https://github.com/better-auth/better-auth/issues/13086
	 */
	it.each(["no-headers", "stalled-body"] as const)(
		"maps a user info request that times out (%s) to unable_to_get_user_info",
		async (stall) => {
			const issuer = await startStallingServer(stall);
			const provider = {
				...gitlab({
					clientId: "id",
					clientSecret: "secret",
					issuer,
					timeout: 150,
				}),
				// The code exchange succeeds so the user info request is the stage under test.
				validateAuthorizationCode: async () => ({ accessToken: "token" }),
			};
			const { ctx, logger } = createContext();

			const result = await exchangeOAuthCallback(ctx, provider, {
				code: "code",
				codeVerifier: "verifier",
			});

			expect(result).toEqual({
				error: OAUTH_CALLBACK_ERROR_CODES.UNABLE_TO_GET_USER_INFO,
			});
			expect(logger.error).toHaveBeenCalledWith(
				"Timed out getting user info",
				expect.objectContaining({ name: "TimeoutError" }),
			);
		},
		5_000,
	);

	it("maps a code exchange that times out to invalid_code", async () => {
		const issuer = await startStallingServer("stalled-body");
		const provider = gitlab({
			clientId: "id",
			clientSecret: "secret",
			issuer,
			timeout: 150,
		});
		const { ctx } = createContext();

		const result = await exchangeOAuthCallback(ctx, provider, {
			code: "code",
			codeVerifier: "verifier",
		});

		expect(result).toEqual({
			error: OAUTH_CALLBACK_ERROR_CODES.INVALID_CODE,
		});
	}, 5_000);

	it("still rethrows user info errors that are not timeouts", async () => {
		const provider = {
			...gitlab({ clientId: "id", clientSecret: "secret" }),
			validateAuthorizationCode: async () => ({ accessToken: "token" }),
			getUserInfo: async () => {
				throw new Error("boom");
			},
		};
		const { ctx } = createContext();

		await expect(
			exchangeOAuthCallback(ctx, provider, {
				code: "code",
				codeVerifier: "verifier",
			}),
		).rejects.toThrow("boom");
	});
});
