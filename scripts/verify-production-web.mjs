#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_TARGET = "https://thedevilsaidictionary.com";
const LOCAL_TARGET = "http://localhost:3000";
const RELEASE_MAX_ATTEMPTS = 7;
const RELEASE_INITIAL_DELAY_MS = 2_000;
const RELEASE_MAX_DELAY_MS = 10_000;
const CLOUDFLARE_ERROR_PATTERNS = [
  /error\s*1102/i,
  /worker exceeded/i,
  /exceeded the cpu time limit/i,
  /cloudflare ray id/i,
  /cloudflare workers? error/i,
];

function parseArgs(argv) {
  const args = { target: undefined, help: false };

  for (const raw of argv) {
    if (raw === "--help" || raw === "-h") {
      args.help = true;
      continue;
    }

    const [key, ...rest] = raw.split("=");
    const value = rest.join("=");

    if (key === "--target") {
      args.target = value || undefined;
    }
  }

  return args;
}

function resolveTarget(rawTarget) {
  if (!rawTarget || rawTarget === "prod" || rawTarget === "production") {
    return DEFAULT_TARGET;
  }

  if (rawTarget === "local" || rawTarget === "dev") {
    return LOCAL_TARGET;
  }

  try {
    const parsed = new URL(rawTarget);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    throw new Error(`--target must be a URL, "local", or "prod" (got ${rawTarget}).`);
  }
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), relativePath), "utf8"));
}

function printHelp() {
  console.log(
    `Usage: node scripts/verify-production-web.mjs [options]

Options:
  --target=<url|local|prod>   Origin to test. Defaults to ${DEFAULT_TARGET}.
                              "local" maps to ${LOCAL_TARGET}.
  -h, --help                  Show this message.`,
  );
}

async function fetchText(origin, pathname) {
  const url = `${origin}${pathname}`;
  let response;

  try {
    response = await fetch(url, {
      headers: { accept: "text/html,application/json,text/plain;q=0.8" },
      redirect: "manual",
    });
  } catch (error) {
    throw new Error(`${pathname} could not be reached: ${error instanceof Error ? error.message : String(error)}`);
  }

  const body = await response.text().catch(() => "");

  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${pathname} returned HTTP ${response.status}: ${body.slice(0, 240).trim()}`);
  }

  for (const pattern of CLOUDFLARE_ERROR_PATTERNS) {
    if (pattern.test(body)) {
      throw new Error(`${pathname} returned a Cloudflare/Worker error page matching ${pattern}.`);
    }
  }

  return { body, response };
}

function assertIncludes(label, body, expected) {
  if (!body.includes(expected)) {
    throw new Error(`${label} did not include expected text: ${expected}`);
  }
}

function assertJsonField(label, observed, expected) {
  if (observed !== expected) {
    throw new Error(`${label} mismatch: got ${JSON.stringify(observed)}, expected ${JSON.stringify(expected)}.`);
  }
}

function sleep(delayMs) {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function cacheBustedPath(pathname, attempt) {
  const separator = pathname.includes("?") ? "&" : "?";
  return `${pathname}${separator}production-release=${Date.now()}-${attempt}`;
}

export async function retryWithBackoff(
  operation,
  {
    label = "Verification",
    maxAttempts = RELEASE_MAX_ATTEMPTS,
    initialDelayMs = RELEASE_INITIAL_DELAY_MS,
    maxDelayMs = RELEASE_MAX_DELAY_MS,
    sleepFn = sleep,
    onRetry = ({ attempt, delayMs, error }) => {
      console.warn(
        `${label} attempt ${attempt} did not see the deployed release yet: ${error.message}. ` +
          `Retrying in ${delayMs}ms.`,
      );
    },
  } = {},
) {
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      if (attempt === maxAttempts) {
        break;
      }

      const delayMs = Math.min(
        initialDelayMs * 2 ** (attempt - 1),
        maxDelayMs,
      );
      onRetry({ attempt, delayMs, error: lastError });
      await sleepFn(delayMs);
    }
  }

  throw new Error(
    `${label} did not match the deployed release after ${maxAttempts} attempts: ${lastError?.message ?? "unknown error"}`,
  );
}

export async function waitForExpectedRelease({
  origin,
  expectedCatalog,
  expectedMobileManifest,
  expectedEntryCount,
  fetcher = fetchText,
  retryOptions,
}) {
  return retryWithBackoff(
    async (attempt) => {
      const home = await fetcher(origin, cacheBustedPath("/", attempt));
      assertIncludes("Homepage", home.body, "The Devil");
      assertIncludes("Homepage", home.body, "Word of the day");
      assertIncludes("Homepage", home.body, expectedEntryCount);
      assertIncludes("Homepage", home.body, "AI terms arrive overdressed");

      const catalogVersion = await fetcher(
        origin,
        cacheBustedPath("/catalog/version.json", attempt),
      );
      const observedCatalog = JSON.parse(catalogVersion.body);
      assertJsonField("Catalog version", observedCatalog.version, expectedCatalog.version);
      assertJsonField("Catalog path", observedCatalog.path, expectedCatalog.path);

      const mobileManifest = await fetcher(
        origin,
        cacheBustedPath("/mobile-catalog/manifest.json", attempt),
      );
      const observedMobileManifest = JSON.parse(mobileManifest.body);
      assertJsonField(
        "Mobile catalog version",
        observedMobileManifest.catalogVersion,
        expectedMobileManifest.catalogVersion,
      );
      assertJsonField(
        "Mobile entry count",
        observedMobileManifest.entryCount,
        expectedMobileManifest.entryCount,
      );
      assertJsonField(
        "Mobile snapshot path",
        observedMobileManifest.snapshotPath,
        expectedMobileManifest.snapshotPath,
      );

      return { home, catalogVersion, mobileManifest };
    },
    {
      label: "Production release",
      ...retryOptions,
    },
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }

  const origin = resolveTarget(args.target);
  const expectedCatalog = readJson("public/catalog/version.json");
  const expectedMobileManifest = readJson("public/mobile-catalog/manifest.json");
  const expectedEntryCount = new Intl.NumberFormat("en-ZA").format(
    expectedMobileManifest.entryCount,
  );
  const smokeSlugs = ["tool-broker", "exception-budget", "agent-reliability"];

  console.log(`Verifying public web surface at ${origin}.`);

  await waitForExpectedRelease({
    origin,
    expectedCatalog,
    expectedMobileManifest,
    expectedEntryCount,
  });

  for (let index = 1; index <= 10; index += 1) {
    const cacheBustedHome = await fetchText(origin, `/?production-smoke=${index}`);
    assertIncludes(`Homepage smoke ${index}`, cacheBustedHome.body, "The Devil");
    assertIncludes(`Homepage smoke ${index}`, cacheBustedHome.body, "Word of the day");
  }

  for (const slug of smokeSlugs) {
    const entry = await fetchText(origin, `/dictionary/${slug}`);
    assertIncludes(`/dictionary/${slug}`, entry.body, `<title>`);
    assertIncludes(`/dictionary/${slug}`, entry.body, "The Devil");
  }

  console.log("Public web surface looks healthy:");
  console.log(`  homepage includes ${expectedEntryCount} entries and Word of the day`);
  console.log(`  catalog version ${expectedCatalog.version}`);
  console.log(`  checked entries ${smokeSlugs.join(", ")}`);
}

const isDirectRun =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((error) => {
    console.error(`verify-production-web: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
