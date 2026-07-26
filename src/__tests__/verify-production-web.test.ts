import { describe, expect, it, vi } from "vitest";

import {
  retryWithBackoff,
  waitForExpectedRelease,
} from "../../scripts/verify-production-web.mjs";

const expectedCatalog = {
  version: "new-catalog",
  path: "/catalog/catalog.new-catalog.json",
};

const expectedMobileManifest = {
  catalogVersion: "new-catalog",
  entryCount: 1_046,
  snapshotPath: "/mobile-catalog/entries.new-catalog.json",
};

const currentHome =
  "The Devil Word of the day 1\u00a0046 AI terms arrive overdressed";
const staleHome =
  "The Devil Word of the day 1\u00a0039 AI terms arrive overdressed";

describe("production web verifier", () => {
  it("retries until Cloudflare serves one consistent deployed release", async () => {
    let homeAttempts = 0;
    const requestedPaths: string[] = [];
    const sleepFn = vi.fn(async () => undefined);
    const onRetry = vi.fn();
    const fetcher = vi.fn(async (_origin: string, pathname: string) => {
      requestedPaths.push(pathname);

      if (pathname.startsWith("/?")) {
        homeAttempts += 1;
        const body = homeAttempts === 1 ? staleHome : currentHome;
        return { body, response: new Response(body) };
      }

      if (pathname.startsWith("/catalog/version.json?")) {
        const body = JSON.stringify(expectedCatalog);
        return { body, response: new Response(body) };
      }

      if (pathname.startsWith("/mobile-catalog/manifest.json?")) {
        const body = JSON.stringify(expectedMobileManifest);
        return { body, response: new Response(body) };
      }

      throw new Error(`Unexpected path: ${pathname}`);
    });

    await expect(
      waitForExpectedRelease({
        origin: "https://example.test",
        expectedCatalog,
        expectedMobileManifest,
        expectedEntryCount: "1\u00a0046",
        fetcher,
        retryOptions: {
          maxAttempts: 3,
          initialDelayMs: 5,
          maxDelayMs: 20,
          sleepFn,
          onRetry,
        },
      }),
    ).resolves.toBeDefined();

    expect(homeAttempts).toBe(2);
    expect(sleepFn).toHaveBeenCalledOnce();
    expect(sleepFn).toHaveBeenCalledWith(5);
    expect(onRetry).toHaveBeenCalledOnce();
    expect(requestedPaths).toHaveLength(4);
    expect(requestedPaths[0]).not.toBe(requestedPaths[1]);
    expect(requestedPaths.every((pathname) => pathname.includes("production-release="))).toBe(true);
  });

  it("fails with the last mismatch after the retry budget is exhausted", async () => {
    const sleepFn = vi.fn(async () => undefined);

    await expect(
      retryWithBackoff(
        async () => {
          throw new Error("catalog is still stale");
        },
        {
          label: "Production release",
          maxAttempts: 3,
          initialDelayMs: 5,
          maxDelayMs: 20,
          sleepFn,
          onRetry: vi.fn(),
        },
      ),
    ).rejects.toThrow(
      "Production release did not match the deployed release after 3 attempts: catalog is still stale",
    );

    expect(sleepFn).toHaveBeenCalledTimes(2);
    expect(sleepFn).toHaveBeenNthCalledWith(1, 5);
    expect(sleepFn).toHaveBeenNthCalledWith(2, 10);
  });
});
