/**
 * Deployment smoke test — verify a RUNNING deployment (local or remote).
 *
 * Usage:  node scripts/smoke-deploy.mjs [baseUrl]
 *         BASE_URL=https://iqra.example.com node scripts/smoke-deploy.mjs
 *
 * Checks (read-only, no mutations, no credentials):
 *   • GET /api/version → ok + version 179 (contract parity)
 *   • GET /api/health  → ok
 *   • GET /            → 200 text/html (the app shell)
 *   • GET /fonts.css   → 200 (self-contained fonts, no external fetch)
 *   • GET /api/does-not-exist → 404 JSON (API 404 guard)
 *   • security headers present (nosniff, X-Frame-Options)
 *   • serves no reference to fonts.googleapis.com at runtime
 *
 * Exit code 0 = all pass; 1 = at least one failure.
 */
const base = (process.argv[2] || process.env.BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const results = [];
const rec = (name, ok, detail = "") => results.push({ name, ok, detail });

async function get(p, opts = {}) {
  const r = await fetch(base + p, { redirect: "manual", ...opts });
  const text = await r.text().catch(() => "");
  return { status: r.status, headers: r.headers, text };
}

try {
  const v = await get("/api/version");
  let vj = {}; try { vj = JSON.parse(v.text); } catch {}
  rec("GET /api/version → ok, version 179", v.status === 200 && vj.ok === true && Number(vj.version) === 179, `status=${v.status} version=${vj.version}`);

  const h = await get("/api/health");
  rec("GET /api/health → ok", h.status === 200 && /"ok"\s*:\s*true/.test(h.text), `status=${h.status}`);

  const root = await get("/");
  rec("GET / → 200 text/html shell", root.status === 200 && /text\/html/.test(root.headers.get("content-type") || "") && /<html/i.test(root.text), `status=${root.status}`);
  rec("shell self-contained (no fonts.googleapis.com)", !/fonts\.googleapis\.com/.test(root.text), root.text.includes("/fonts.css") ? "/fonts.css present" : "no /fonts.css");

  const fonts = await get("/fonts.css");
  rec("GET /fonts.css → 200", fonts.status === 200, `status=${fonts.status}`);

  const nf = await get("/api/does-not-exist");
  let nfj = {}; try { nfj = JSON.parse(nf.text); } catch {}
  rec("unknown /api path → 404 JSON", nf.status === 404 && nfj.ok === false, `status=${nf.status}`);

  rec("security header nosniff", root.headers.get("x-content-type-options") === "nosniff", root.headers.get("x-content-type-options") || "missing");
  rec("security header X-Frame-Options", Boolean(root.headers.get("x-frame-options")), root.headers.get("x-frame-options") || "missing");
} catch (e) {
  rec("reachability", false, e.message);
}

for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${r.detail ? "  [" + r.detail + "]" : ""}`);
const passed = results.filter((r) => r.ok).length;
console.log(`\nSMOKE: ${passed}/${results.length} — ${base}`);
process.exit(passed === results.length ? 0 : 1);
