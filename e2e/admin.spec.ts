import { expect, test } from "@playwright/test";

const ADMIN_TOKEN = "test-admin";
const ADMIN_SESSION_KEY = "loto:admin-session";

test("registers a passkey and manages host credentials", async ({
  page,
  context,
}) => {
  const client = await context.newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  // Chrome rejects an IP address as a WebAuthn relying-party id, so the
  // ceremony runs on localhost, which is the Worker's e2e ADMIN_ORIGIN.
  await page.goto("http://localhost:3000/admin");
  await expect(
    page.getByRole("heading", { name: "Admin credentials", level: 1 }),
  ).toBeVisible();

  const loginOptions = page.waitForResponse((response) =>
    response.url().endsWith("/admin/passkey/login/options"),
  );
  await page.getByRole("button", { name: "Sign in with passkey" }).click();

  // A repeated run reuses the Worker's passkey store, so the no-passkey
  // message can only be asserted against a fresh registry.
  if ((await loginOptions).status() === 409) {
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "No passkey is registered yet" }),
    ).toBeVisible();
  } else {
    await expect(
      page.getByRole("button", { name: "Sign in with passkey" }),
    ).toBeEnabled();
  }

  await page.getByRole("tab", { name: "First time or lost passkey" }).click();
  await page.getByLabel("Admin token").fill(ADMIN_TOKEN);
  await page.getByLabel("Passkey label").fill("E2E laptop");
  await page
    .getByRole("button", { name: "Create passkey and sign in" })
    .click();

  await expect(
    page.getByRole("heading", { name: "Host credentials", level: 2 }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      (key) => window.sessionStorage.getItem(key),
      ADMIN_SESSION_KEY,
    ),
  ).toBeTruthy();

  const rowFor = (id: string) =>
    page.locator(`[data-testid="credential-row"][data-credential-id="${id}"]`);

  await page.getByRole("button", { name: "Create credential" }).click();

  const tokenBlock = page.getByTestId("issued-token");
  await expect(tokenBlock).toBeVisible();
  const token = ((await tokenBlock.textContent()) ?? "").trim();
  expect(token.length).toBeGreaterThan(20);

  await expect(page.getByTestId("issued-credential")).toHaveAttribute(
    "data-credential-id",
    /.+/,
  );
  const firstId =
    (await page
      .getByTestId("issued-credential")
      .getAttribute("data-credential-id")) ?? "";
  expect(firstId).not.toBe("");

  const origin = new URL(page.url()).origin;
  const hostLink = `${origin}/host/${token}`;
  await expect(page.getByRole("link", { name: hostLink })).toBeVisible();
  await expect(page.getByTestId("issued-host-link")).toHaveAttribute(
    "href",
    hostLink,
  );
  await expect(page.getByText("This is the only time")).toBeVisible();
  await expect(rowFor(firstId)).toContainText("Unused");

  await page.getByRole("button", { name: "Create credential" }).click();
  await expect
    .poll(() =>
      page.getByTestId("issued-credential").getAttribute("data-credential-id"),
    )
    .not.toBe(firstId);

  const secondId =
    (await page
      .getByTestId("issued-credential")
      .getAttribute("data-credential-id")) ?? "";
  const secondRow = rowFor(secondId);
  await expect(secondRow).toContainText("Unused");

  await secondRow.getByRole("button", { name: "Revoke" }).click();
  await expect(secondRow).toContainText("Revoked");
  await expect(secondRow.getByRole("button", { name: "Revoke" })).toHaveCount(
    0,
  );
  await expect(rowFor(firstId)).toContainText("Unused");

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Host credentials", level: 2 }),
  ).toBeVisible();
  await expect(rowFor(firstId)).toContainText("Unused");
  await expect(rowFor(secondId)).toContainText("Revoked");
  await expect(page.getByTestId("issued-token")).toHaveCount(0);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page.getByRole("button", { name: "Sign in with passkey" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      (key) => window.sessionStorage.getItem(key),
      ADMIN_SESSION_KEY,
    ),
  ).toBeNull();

  await page.getByRole("button", { name: "Sign in with passkey" }).click();
  await expect(
    page.getByRole("heading", { name: "Host credentials", level: 2 }),
  ).toBeVisible();
  await expect(rowFor(firstId)).toContainText("Unused");
  await expect(rowFor(secondId)).toContainText("Revoked");
  await expect(page.getByTestId("issued-token")).toHaveCount(0);
});
