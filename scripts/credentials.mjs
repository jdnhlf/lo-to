#!/usr/bin/env node

const workerUrl = (
  process.env.LO_TO_WORKER_URL ?? "http://localhost:8787"
).replace(/\/$/, "");
const appUrl = (process.env.LO_TO_APP_URL ?? "http://localhost:3000").replace(
  /\/$/,
  "",
);
const adminToken = process.env.ADMIN_TOKEN;

const [, , command, id] = process.argv;

async function main() {
  if (!adminToken) fail("ADMIN_TOKEN is required");

  if (command === "issue") return issue();
  if (command === "list") return list();
  if (command === "revoke") {
    if (!id) fail("Usage: pnpm credentials revoke <id>");
    return revoke(id);
  }

  fail("Usage: pnpm credentials <issue|list|revoke <id>>");
}

async function issue() {
  const { credential, token } = await request({ action: "issue" });
  console.log(credential.id);
  console.log(token);
  console.log(`${appUrl}/host/${token}`);
}

async function list() {
  const { credentials } = await request({ action: "list" });
  if (credentials.length === 0) {
    console.log("No credentials.");
    return;
  }

  console.log("id\tstatus\tissued\tused\trevoked\tsession");
  for (const credential of credentials) {
    console.log(
      [
        credential.id,
        credential.status,
        timestamp(credential.issuedAt),
        timestamp(credential.usedAt),
        timestamp(credential.revokedAt),
        credential.sessionId ?? "-",
      ].join("\t"),
    );
  }
}

async function revoke(credentialId) {
  const { credential } = await request({
    action: "revoke",
    id: credentialId,
  });
  console.log(`${credential.id}\t${credential.status}`);
}

async function request(body) {
  let response;
  try {
    response = await fetch(`${workerUrl}/admin/credentials`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    fail(`Cannot reach ${workerUrl}: ${error.message}`);
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    fail(
      payload?.error
        ? `${response.status} ${payload.error}`
        : `Request failed with ${response.status}`,
    );
  }
  return payload;
}

function timestamp(value) {
  return value === null ? "-" : new Date(value).toISOString();
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

main();
