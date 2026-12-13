#!/usr/bin/env node
/**
 * Produce the `DEPLOYMENT_JSON` contract from the live cluster, read-only.
 *
 *   export DEPLOYMENT_JSON="$(./loadtest/scripts/telemetry/observe-deployment.mjs --target prod --json)"
 *   make loadtest-matrix TARGET=prod VARIANT=A ...
 *
 * For prod it reads the Deployment through `ssh hetzner` (there is no prod
 * kubeconfig on this machine); --kubernetes explicitly opts into the local context.
 * Other targets return an unverified record rather
 * than substituting the checked-in manifest. It never applies or scales anything.
 *
 * The emitted object matches the shape run.sh validates and the manifest keeps:
 *   { verified, replicas, resources: {cpu, memory}, revision, image, observedAt }
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseFlags, printAndExit, writeJson } from "../../lib/runtime.mjs";
import {
  normalizeObservedDeployment,
  deploymentSelector,
  unobservedDeployment,
} from "../../lib/telemetry/deployment.mjs";

const BOOLEANS = ["help", "json", "kubernetes", "require-ready"];

function usage() {
  printAndExit(
    [
      "usage: observe-deployment.mjs --target prod [--out FILE] [--namespace travelnest]",
      "       [--deployment api] [--ssh-host hetzner] [--json]",
      "       [--kubernetes --require-ready] # explicit local Kubernetes observation",
      "       [--deployment-json FILE] [--node-json FILE] [--pods-json FILE] # offline",
      "",
      "prints the fields DEPLOYMENT_JSON expects; never mutates the cluster",
    ].join("\n"),
  );
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function kubectlJson(namespace, args, sshHost) {
  const command = ["-n", namespace, ...args];
  const output = sshHost
    ? execFileSync(
        "ssh",
        [sshHost, `sudo kubectl ${command.map(shellQuote).join(" ")}`],
        {
          encoding: "utf8",
          timeout: 15000,
          maxBuffer: 20 * 1024 * 1024,
        },
      )
    : execFileSync("kubectl", command, {
        encoding: "utf8",
        timeout: 15000,
        maxBuffer: 20 * 1024 * 1024,
      });
  return JSON.parse(output);
}

/** Reduce the normalized observation to the contract run.sh documents. */
function asDeploymentJson(observed) {
  if (!observed.verified) {
    return {
      verified: false,
      replicas: null,
      resources: null,
      revision: null,
      note: observed.note,
    };
  }
  return {
    verified: true,
    replicas: observed.readyReplicas,
    resources: {
      cpu: observed.resources.limits.cpu,
      memory: observed.resources.limits.memory,
    },
    revision: observed.revision,
    revisionSource: observed.revisionSource,
    deploymentRevision: observed.deploymentRevision,
    podImages: observed.podImages,
    rolloutReady: observed.rolloutReady,
    rolloutIssues: observed.rolloutIssues,
    image: observed.image,
    observedAt: observed.observedAt,
    note: observed.revision ? null : 'Application source revision unknown; image identity is observed independently of the harness commit.',
  };
}

function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return printAndExit([`error: ${error}`], 2);
  if (flags.help) return usage();

  const target = flags.target ?? "prod";
  const namespace = flags.namespace ?? "travelnest";
  const deploymentName = flags.deployment ?? "api";
  const sshHost = flags["ssh-host"] ?? (target === "prod" ? "hetzner" : null);

  let observed;

  if (flags["deployment-json"]) {
    const deployment = JSON.parse(
      readFileSync(flags["deployment-json"], "utf8"),
    );
    const node = flags["node-json"]
      ? JSON.parse(readFileSync(flags["node-json"], "utf8"))
      : null;
    observed = normalizeObservedDeployment({
      deployment,
      node,
      pods: flags['pods-json'] ? JSON.parse(readFileSync(flags['pods-json'], 'utf8')) : null,
      source: "file",
    });
  } else if (target === "prod" || flags.kubernetes) {
    const deployment = kubectlJson(
      namespace,
      ["get", "deploy", deploymentName, "-o", "json"],
      sshHost,
    );
    let node = null;
    try {
      const nodes = kubectlJson(
        namespace,
        ["get", "nodes", "-o", "json"],
        sshHost,
      );
      node = (nodes?.items ?? [])[0] ?? null;
    } catch {
      node = null;
    }
    const pods = kubectlJson(namespace, ['get', 'pods', '-l', deploymentSelector(deployment), '-o', 'json'], sshHost);
    observed = normalizeObservedDeployment({ deployment, node, pods, source: "kubectl" });
  } else {
    observed = unobservedDeployment(
      `deployment state is observed for target "prod"; target "${target}" is not a Kubernetes deployment`,
    );
  }

  if (flags['require-ready'] && !observed.rolloutReady) {
    throw new Error(`deployment is not ready for an experiment: ${(observed.rolloutIssues ?? [observed.note]).join('; ')}`);
  }
  const output = asDeploymentJson(observed);
  if (flags.out) writeJson(path.resolve(flags.out), output);

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } else {
    process.stdout.write(
      [
        `deployment observed: ${output.verified ? "yes" : "no"} (${target})`,
        output.verified
          ? `  replicas: ${output.replicas} ready, cpu ${output.resources.cpu}, memory ${output.resources.memory}`
          : `  note: ${output.note}`,
        output.verified ? `  image:    ${output.image}` : null,
        output.verified && observed.node
          ? `  node:     ${observed.node.name} (${observed.node.allocatable.cpu} CPU, ${observed.node.allocatable.memory})`
          : null,
        flags.out ? `  written:  ${path.resolve(flags.out)}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
    );
    process.stdout.write("\n");
  }

  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2)) ?? 0;
} catch (error) {
  process.stderr.write(`observe-deployment: ${error.message}\n`);
  process.exitCode = 1;
}
