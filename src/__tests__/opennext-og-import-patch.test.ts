import { describe, expect, it } from "vitest";

import { patchUnusedOgExternalImportSource } from "../../scripts/opennext-og-import-patch.mjs";

const nodeRendererId = "next/dist/compiled/@vercel/og/index.node.js";
const edgeRendererId = "next/dist/compiled/@vercel/og/index.edge.js";

describe("OpenNext Open Graph import patch", () => {
  it("patches the historical edge-renderer import branch", () => {
    const source = `async function externalImport(id){let raw;id==="${nodeRendererId}"?raw=await import("${edgeRendererId}"):raw=await import(id);return raw}`;
    const result = patchUnusedOgExternalImportSource(source);

    expect(result.historicalPatchCount).toBe(1);
    expect(result.safeThrowStubCount).toBe(0);
    expect(result.handlerSource).toBe(
      "async function externalImport(id){let raw;raw=await import(id);return raw}",
    );
  });

  it("accepts only fully recognized node-renderer throw stubs", () => {
    const safeStub = `id==="${nodeRendererId}"?raw=await Promise.resolve().then(()=>(init_throw(),throw_exports)):raw=await import(id)`;
    const source = `${safeStub};${safeStub}`;
    const result = patchUnusedOgExternalImportSource(source);

    expect(result.handlerSource).toBe(source);
    expect(result.historicalPatchCount).toBe(0);
    expect(result.safeThrowStubCount).toBe(2);
  });

  it("accepts handlers with no Open Graph renderer references", () => {
    const source = "const workerHandler = createHandler();";

    expect(patchUnusedOgExternalImportSource(source)).toEqual({
      handlerSource: source,
      historicalPatchCount: 0,
      safeThrowStubCount: 0,
    });
  });

  it("rejects unrecognized or partially safe renderer shapes", () => {
    const safeStub = `id==="${nodeRendererId}"?raw=await Promise.resolve().then(()=>(init_throw(),throw_exports)):raw=await import(id)`;

    expect(() =>
      patchUnusedOgExternalImportSource(
        `${safeStub};const unresolved="${nodeRendererId}";`,
      ),
    ).toThrow(/only 1 match the recognized throw-stub shape/);

    expect(() =>
      patchUnusedOgExternalImportSource(
        `raw=await import("${edgeRendererId}")`,
      ),
    ).toThrow(/unrecognized @vercel\/og edge renderer/);
  });
});
