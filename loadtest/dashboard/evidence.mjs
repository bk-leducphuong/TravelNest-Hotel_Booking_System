// Only committed documentation is exposed; raw results and env files stay private.
export function isEvidencePath(file) {
  return (
    file === "RESULTS.md" ||
    file === "loadtest/RUNBOOK.md" ||
    file === "loadtest/provider-sim/README.md" ||
    /^loadtest\/reports\/[a-zA-Z0-9_-]+\.md$/.test(file)
  );
}

export function evidenceLink(target, current) {
  const url = new URL(target, `https://evidence.invalid/${current}`);
  const file = decodeURIComponent(url.pathname.slice(1));
  if (url.origin !== "https://evidence.invalid" || !isEvidencePath(file))
    return null;
  return `./report.html?path=${encodeURIComponent(file)}${url.hash}`;
}
