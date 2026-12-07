import { describe, expect, it } from "vitest";
import { getRequestSignal, parseStringBoolean } from "./utils";

describe("parseStringBoolean", () => {
	it("reads booleans and their exact string forms", () => {
		expect(parseStringBoolean(true)).toBe(true);
		expect(parseStringBoolean("true")).toBe(true);
		expect(parseStringBoolean(false)).toBe(false);
		expect(parseStringBoolean("false")).toBe(false);
	});

	it("returns undefined for every other value", () => {
		for (const value of [
			"False",
			"TRUE",
			"0",
			"1",
			0,
			1,
			"",
			" ",
			undefined,
			null,
			{},
			[],
			["true"],
		]) {
			expect(parseStringBoolean(value)).toBeUndefined();
		}
	});
});

describe("getRequestSignal", () => {
	it("returns a signal for a positive timeout", () => {
		expect(getRequestSignal(1_000)).toBeInstanceOf(AbortSignal);
	});

	it("returns undefined when no usable timeout is set", () => {
		for (const value of [
			undefined,
			0,
			-1,
			Number.NaN,
			Number.POSITIVE_INFINITY,
		]) {
			expect(getRequestSignal(value)).toBeUndefined();
		}
	});
});
