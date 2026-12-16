const OG_NODE_RENDERER_ID =
  "next/dist/compiled/@vercel/og/index.node.js";
const OG_EDGE_RENDERER_ID =
  "next/dist/compiled/@vercel/og/index.edge.js";

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const historicalEdgeImportBranch = new RegExp(
  `([A-Za-z_$][\\w$]*)==="${escapeRegExp(OG_NODE_RENDERER_ID)}"\\?([A-Za-z_$][\\w$]*)=await import\\("${escapeRegExp(OG_EDGE_RENDERER_ID)}"\\):\\2=await import\\(\\1\\)`,
  "g",
);

const safeNodeRendererThrowStub = new RegExp(
  `([A-Za-z_$][\\w$]*)\\s*===\\s*"${escapeRegExp(OG_NODE_RENDERER_ID)}"\\s*\\?\\s*([A-Za-z_$][\\w$]*)\\s*=\\s*await\\s+Promise\\.resolve\\(\\)\\.then\\(\\(\\)\\s*=>\\s*\\(\\s*init_throw\\(\\)\\s*,\\s*throw_exports\\s*\\)\\)\\s*:\\s*\\2\\s*=\\s*await\\s+import\\(\\s*\\1\\s*\\)`,
  "g",
);

function countReferences(source, moduleId) {
  return source.split(moduleId).length - 1;
}

export function patchUnusedOgExternalImportSource(handlerSource) {
  const historicalMatches = handlerSource.match(historicalEdgeImportBranch) ?? [];
  const patchedSource = handlerSource.replace(
    historicalEdgeImportBranch,
    (_match, requestedModule, importedModule) =>
      `${importedModule}=await import(${requestedModule})`,
  );
  const edgeReferenceCount = countReferences(
    patchedSource,
    OG_EDGE_RENDERER_ID,
  );

  if (edgeReferenceCount > 0) {
    throw new Error(
      `OpenNext handler contains ${edgeReferenceCount} unrecognized @vercel/og edge renderer reference(s).`,
    );
  }

  const nodeReferenceCount = countReferences(
    patchedSource,
    OG_NODE_RENDERER_ID,
  );

  if (nodeReferenceCount === 0) {
    return {
      handlerSource: patchedSource,
      historicalPatchCount: historicalMatches.length,
      safeThrowStubCount: 0,
    };
  }

  const safeThrowStubCount =
    patchedSource.match(safeNodeRendererThrowStub)?.length ?? 0;

  if (safeThrowStubCount !== nodeReferenceCount) {
    throw new Error(
      `OpenNext handler contains ${nodeReferenceCount} @vercel/og node renderer reference(s), but only ${safeThrowStubCount} match the recognized throw-stub shape.`,
    );
  }

  return {
    handlerSource: patchedSource,
    historicalPatchCount: historicalMatches.length,
    safeThrowStubCount,
  };
}
