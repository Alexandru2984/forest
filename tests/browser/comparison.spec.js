import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const first = "octocat",
    second = "torvalds";
const data = (user) =>
    user === first
        ? [
              {
                  full_name: `${user}/forest`,
                  language: "Go",
                  stars: 10,
                  forks: 3,
                  pushed_at: "2026-03-01T10:00:00Z",
              },
              {
                  full_name: `${user}/tools`,
                  language: "Go",
                  stars: 5,
                  forks: 2,
                  fork: true,
                  archived: true,
              },
              { full_name: `${user}/notes`, stars: 1 },
          ]
        : [
              { full_name: `${user}/one`, language: "Go", stars: 30, forks: 7 },
              {
                  full_name: `${user}/two`,
                  language: "Rust",
                  stars: 20,
                  forks: 1,
              },
          ];
const response = (user, repos = data(user)) => ({
    json: repos,
    headers: {
        "X-Forest-Sampled": "0",
        "X-Forest-Failed": "0",
        "X-Forest-Cache": user === first ? "hit" : "miss",
        "X-Forest-Truncated": String(user === second),
        "X-Forest-Fetched-At": "2026-11-04T12:00:00Z",
        "X-GitHub-RateLimit-Remaining": "24",
    },
});
async function openComparison(page) {
    await page
        .getByRole("button", { name: "Compare profiles", exact: true })
        .click();
    return page.getByRole("dialog", { name: "Compare GitHub profiles" });
}
async function enterPair(dialog, left, right) {
    await dialog.getByLabel("First GitHub username").fill(left);
    await dialog.getByLabel("Second GitHub username").fill(right);
    await dialog.getByRole("button", { name: "Compare", exact: true }).click();
}
const stats = (dialog) =>
    dialog.getByRole("table", { name: "Public repository statistics" });
async function checkMetric(dialog, label, left, right) {
    const row = stats(dialog).getByRole("row", {
        name: new RegExp(`^${label}`),
    });
    await expect(row.getByRole("cell").nth(0)).toContainText(left);
    await expect(row.getByRole("cell").nth(1)).toContainText(right);
}

test("comparison uses metadata-only snapshots, preserves the explorer and opens either forest", async ({
    page,
}) => {
    const requests = [],
        errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/github?**", (route) => {
        const url = new URL(route.request().url()),
            user = url.searchParams.get("user");
        requests.push({
            user,
            mode: url.searchParams.get("mode"),
            authorization: route.request().headers().authorization,
            query: url.search,
        });
        return route.fulfill(response(user));
    });
    await page.goto("/");
    await expect(page.locator(".repo-card")).toHaveCount(16);
    await page.locator(".token-options summary").click();
    await page.locator("#token").fill("test_public_token");
    await page.getByLabel("GitHub username", { exact: true }).fill(first);
    await page.getByRole("button", { name: "Grow forest" }).click();
    await expect(page.locator("#profile-title")).toHaveText(`@${first}.`);
    const initialURL = page.url();

    const dialog = await openComparison(page);
    await expect(dialog.getByLabel("First GitHub username")).toHaveValue(first);
    await enterPair(dialog, first, second);
    await expect(dialog.getByRole("status")).toContainText("Comparison ready");
    await checkMetric(dialog, "Repositories retrieved", "3", "2");
    await checkMetric(dialog, "Stars received", "16", "50");
    await checkMetric(dialog, "Forks received", "5", "8");
    await checkMetric(dialog, "Forked repositories", "1", "0");
    await checkMetric(dialog, "Archived repositories", "1", "0");
    await checkMetric(dialog, "Known primary languages", "1", "2");
    const languages = dialog.getByRole("table", { name: /Primary languages/ });
    await expect(languages.getByRole("row", { name: /^Go/ })).toContainText(
        "2 (67%)",
    );
    await expect(languages.getByRole("row", { name: /^Rust/ })).toContainText(
        "1 (50%)",
    );
    await expect(dialog.locator(`[data-profile="${second}"]`)).toContainText(
        "Limit reached",
    );
    await expect(dialog.locator(`[data-profile="${first}"]`)).toContainText(
        "Cached snapshot",
    );
    await expect(dialog.locator(`[data-profile="${first}"]`)).toContainText(
        "24",
    );
    expect(requests.map(({ user, mode }) => ({ user, mode }))).toEqual([
        { user: first, mode: null },
        { user: first, mode: "metadata" },
        { user: second, mode: "metadata" },
    ]);
    for (const request of requests) {
        expect(request.authorization).toBe("Bearer test_public_token");
        expect(request.query).not.toContain("test_public_token");
    }
    expect(page.url()).toBe(initialURL);
    expect(
        await page.evaluate(() =>
            JSON.stringify({ ...localStorage, ...sessionStorage }),
        ),
    ).not.toContain("test_public_token");
    await page.screenshot({ path: "test-results/comparison-desktop.png" });

    await dialog
        .getByRole("button", { name: `Explore @${second}’s forest` })
        .click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#profile-title")).toHaveText(`@${second}.`);
    expect(requests.at(-1)).toMatchObject({ user: second, mode: null });
    expect(errors).toEqual([]);
});

test("comparison validates both usernames, handles a partial error and treats empty profiles as zero", async ({
    page,
}) => {
    let attempts = 0;
    await page.route("**/api/github?**", (route) => {
        attempts++;
        const user = new URL(route.request().url()).searchParams.get("user");
        if (user === "missing")
            return route.fulfill({
                status: 404,
                json: {
                    error: {
                        message: "GitHub user not found. Check the username.",
                    },
                },
            });
        if (user === "limited")
            return route.fulfill({
                status: 429,
                headers: { "Retry-After": "120" },
                json: { error: { message: "GitHub API budget exhausted." } },
            });
        return route.fulfill(
            response(user, user === "empty" ? [] : data(user)),
        );
    });
    await page.goto("/");
    const dialog = await openComparison(page);
    await enterPair(dialog, first, "OCTOCAT");
    await expect(dialog.getByRole("status")).toContainText(
        "different GitHub usernames",
    );
    expect(attempts).toBe(0);
    await enterPair(dialog, "not/a/user", second);
    await expect(dialog.getByRole("status")).toContainText(
        "valid GitHub username",
    );
    expect(attempts).toBe(0);
    await enterPair(dialog, "missing", "empty");
    await expect(dialog.getByRole("status")).toContainText(
        "One profile is unavailable",
    );
    await expect(dialog).toContainText("GitHub user not found");
    await checkMetric(dialog, "Repositories retrieved", "Unavailable", "0");
    await expect(dialog).toContainText("No repository languages to compare");
    await enterPair(dialog, first, "empty");
    await expect(dialog.getByRole("status")).toContainText("Comparison ready");
    await checkMetric(dialog, "Repositories retrieved", "3", "0");
    await expect(dialog.locator(".compare-error")).toHaveCount(0);
    await enterPair(dialog, first, "limited");
    await expect(dialog.getByRole("status")).toContainText(
        "One profile is unavailable",
    );
    await expect(dialog).toContainText(
        "GitHub API budget exhausted. Retry in about 2 minute(s).",
    );
    await checkMetric(dialog, "Repositories retrieved", "3", "Unavailable");
    expect(attempts).toBe(6);
    await expect(page.locator("#profile-title")).toHaveText("The demo forest.");
});

test("closing a comparison cancels pending work and a new pair ignores the old response", async ({
    page,
}) => {
    const requests = [];
    let releaseSlow, startedSlow;
    const gate = new Promise((resolve) => (releaseSlow = resolve));
    const started = new Promise((resolve) => (startedSlow = resolve));
    await page.route("**/api/github?**", async (route) => {
        const user = new URL(route.request().url()).searchParams.get("user");
        requests.push(user);
        if (user === "slow") {
            startedSlow();
            await gate;
            await route.fulfill(response(user)).catch(() => {});
            return;
        }
        return route.fulfill(response(user));
    });
    await page.goto("/");
    const dialog = await openComparison(page);
    await enterPair(dialog, "slow", "oldpair");
    await started;
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(
        page.getByRole("button", { name: "Compare profiles", exact: true }),
    ).toBeFocused();
    await openComparison(page);
    await enterPair(dialog, first, second);
    await expect(dialog.getByRole("status")).toContainText("Comparison ready");
    releaseSlow();
    await checkMetric(dialog, "Repositories retrieved", "3", "2");
    expect(requests).toEqual(["slow", first, second]);
});

test("comparison remains readable and accessible at 320px", async ({
    page,
}) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.route("**/api/github?**", (route) => {
        const user = new URL(route.request().url()).searchParams.get("user");
        return route.fulfill(response(user));
    });
    await page.goto("/");
    const dialog = await openComparison(page);
    await enterPair(dialog, first, "a".repeat(39));
    await expect(dialog.getByRole("status")).toContainText("Comparison ready");
    expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await expect(stats(dialog)).toBeVisible();
    const axe = await new AxeBuilder({ page })
        .include("#compare-dialog")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
    expect(axe.violations).toEqual([]);
    await page.screenshot({ path: "test-results/comparison-mobile.png" });
});
