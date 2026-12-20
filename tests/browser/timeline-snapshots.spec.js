import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { normalizeRepos, sampleTimeline } from "../../public/js/model.js";
import { parseSnapshot } from "../../public/js/snapshots.js";

const demoText = await readFile(
    new URL("../../public/data/demo.json", import.meta.url),
    "utf8",
);
const demoRepos = normalizeRepos(JSON.parse(demoText));
const fixture = JSON.parse(demoText.replaceAll("demo/", "octocat/"));
const legacy = (repos = demoRepos.slice(0, 1)) => ({
    profile: "demo",
    demo: true,
    exported_at: "2026-11-04T12:00:00Z",
    repos,
});
async function openFile(page, content) {
    await page.locator("#snapshot-file").setInputFiles({
        name: "forest.json",
        mimeType: "application/json",
        buffer: Buffer.from(content),
    });
}
async function downloadFile(page, selector) {
    const pending = page.waitForEvent("download");
    await page.locator(selector).click();
    const download = await pending;
    return readFile(await download.path());
}
async function noWebGL(page) {
    await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
            if (["webgl", "webgl2", "experimental-webgl"].includes(type))
                return null;
            return getContext.call(this, type, ...args);
        };
    });
}

test("timeline scrubs sampled UTC dates, changes the live 3D leaves and restores the original forest", async ({
    page,
}) => {
    const timeline = sampleTimeline(demoRepos);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator("#snapshot-button")).toBeEnabled();
    const original = await downloadFile(page, "#snapshot-button");
    await page.locator("#timeline-panel summary").click();
    await expect(page.locator("#timeline-coverage")).toContainText(
        `${timeline.dated} dated samples`,
    );
    const range = page.getByRole("slider", { name: "Sample day" });
    await expect(range).toHaveValue(String(timeline.steps.length - 1));
    await range.focus();
    await page.keyboard.press("Home");
    await expect(range).toHaveValue("0");
    await expect(page.locator("#timeline-count")).toHaveText(
        `${timeline.steps[0].count} on this day · ${timeline.steps[0].cumulative} of ${timeline.dated} dated samples`,
    );
    const early = await downloadFile(page, "#snapshot-button");
    expect(early.equals(original)).toBe(false);
    await page
        .getByRole("button", { name: "Play timeline", exact: true })
        .click();
    await expect
        .poll(async () => Number(await range.inputValue()))
        .toBeGreaterThan(0);
    await page
        .getByRole("button", { name: "Pause timeline", exact: true })
        .click();
    const pausedAt = await range.inputValue();
    await page.waitForTimeout(500);
    await expect(range).toHaveValue(pausedAt);
    await page.locator("#timeline-repos button").first().click();
    await expect(
        page.getByRole("dialog", { name: "Repository details" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.screenshot({ path: "test-results/timeline-desktop.png" });
    await page.locator("#timeline-panel summary").click();
    const restored = await downloadFile(page, "#snapshot-button");
    expect(restored.equals(original)).toBe(true);

    await page
        .getByLabel("Search repositories", { exact: true })
        .fill("canopy");
    await expect(page.locator(".repo-card")).toHaveCount(1);
    const filtered = sampleTimeline(
        demoRepos.filter((repo) => repo.name === "canopy"),
    );
    await page.locator("#timeline-panel summary").click();
    await expect(page.locator("#timeline-coverage")).toContainText(
        `${filtered.dated} dated samples`,
    );
    await expect(range).toHaveValue(String(filtered.steps.length - 1));
});

test("a filtered public collection exports and reopens locally with its source coverage intact", async ({
    page,
}) => {
    let apiRequests = 0;
    await noWebGL(page);
    await page.route("**/api/github?**", (route) => {
        apiRequests++;
        return route.fulfill({
            json: fixture,
            headers: {
                "X-Forest-Truncated": "true",
                "X-Forest-Fetched-At": "2026-11-04T12:00:00Z",
            },
        });
    });
    await page.goto("/");
    await expect(page.locator(".repo-card")).toHaveCount(16);
    await page.locator(".token-options summary").click();
    await page.locator("#token").fill("test_snapshot_token");
    await page.getByLabel("GitHub username", { exact: true }).fill("octocat");
    await page.getByRole("button", { name: "Grow forest" }).click();
    await expect(page.locator("#profile-title")).toHaveText("@octocat.");
    await page
        .getByLabel("Search repositories", { exact: true })
        .fill("canopy");
    await expect(page.locator(".repo-card")).toHaveCount(1);
    const file = await downloadFile(page, "#json-export");
    const exported = parseSnapshot(file.toString());
    expect(exported).toMatchObject({
        format: "code-forest-snapshot-v1",
        profile: "octocat",
        source_count: 16,
        truncated: true,
        captured_at: "2026-11-04T12:00:00.000Z",
    });
    expect(exported.repos).toHaveLength(1);
    expect(file.toString()).not.toContain("test_snapshot_token");

    await page.getByRole("button", { name: "Try the demo" }).click();
    await expect(page.locator(".repo-card")).toHaveCount(16);
    await openFile(page, file);
    await expect(page.locator("#source-label")).toHaveText("LOCAL SNAPSHOT");
    await expect(page.locator("#profile-title")).toHaveText("@octocat.");
    await expect(page.locator(".repo-card")).toHaveCount(1);
    await expect(page.locator("#coverage")).toContainText(
        "1 of 16 originally retrieved repositories",
    );
    await expect(page.locator("#coverage")).toContainText(
        "original list was capped at 500",
    );
    await expect(page.locator("#share-button")).toBeDisabled();
    await expect(
        page.getByLabel("Search repositories", { exact: true }),
    ).toHaveValue("");
    expect(apiRequests).toBe(1);
    expect(new URL(page.url()).search).toBe("");
    const reexported = parseSnapshot(
        (await downloadFile(page, "#json-export")).toString(),
    );
    expect(reexported.repos).toEqual(exported.repos);
    expect(reexported.source_count).toBe(exported.source_count);
    expect(reexported.captured_at).toBe(exported.captured_at);

    await openFile(page, "invalid JSON");
    await expect(page.locator("#status")).toContainText("not valid JSON");
    await expect(page.locator("#source-label")).toHaveText("LOCAL SNAPSHOT");
    await expect(page.locator(".repo-card")).toHaveCount(1);
    expect(apiRequests).toBe(1);
    await page.getByRole("button", { name: "Grow forest" }).click();
    await expect(page.locator("#source-label")).toHaveText(
        "ROOTED IN OPEN SOURCE",
    );
    await expect(page.locator("#share-button")).toBeEnabled();
    expect(apiRequests).toBe(2);
});

test("legacy snapshots and the timeline remain usable without WebGL at 320px", async ({
    page,
}) => {
    await noWebGL(page);
    await page.setViewportSize({ width: 320, height: 740 });
    let apiRequests = 0;
    await page.route("**/api/github?**", (route) => {
        apiRequests++;
        return route.abort();
    });
    await page.goto("/");
    await expect(page.locator("#scene-fallback")).toBeVisible();
    await expect(page.locator(".camera-tools")).toBeHidden();
    await expect(page.locator(".scene-caption")).toBeHidden();
    await expect(page.locator("#retry-3d")).toBeVisible();
    await openFile(page, JSON.stringify(legacy()));
    await expect(page.locator("#source-label")).toHaveText("LOCAL SNAPSHOT");
    await expect(page.locator("#coverage")).toContainText(
        "Original collection size is unknown",
    );
    await page.locator("#timeline-panel summary").click();
    const range = page.getByRole("slider", { name: "Sample day" });
    await expect(range).toBeVisible();
    await range.focus();
    await page.keyboard.press("Home");
    await expect(range).toHaveValue("0");
    expect(
        await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
    ).toBe(true);
    const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
    expect(axe.violations).toEqual([]);
    await page.screenshot({
        path: "test-results/snapshot-timeline-mobile.png",
    });
    await openFile(
        page,
        JSON.stringify(
            legacy([
                { ...demoRepos[0], commits: [], commit_status: "not_sampled" },
            ]),
        ),
    );
    await expect(page.locator("#timeline-empty")).toBeVisible();
    await expect(range).toBeHidden();
    await expect(page.locator(".repo-card")).toHaveCount(1);
    expect(apiRequests).toBe(0);
});

test("opening a snapshot cancels a late GitHub response without replacing the local file", async ({
    page,
}) => {
    await noWebGL(page);
    let release, started;
    const gate = new Promise((resolve) => (release = resolve));
    const pending = new Promise((resolve) => (started = resolve));
    await page.route("**/api/github?**", async (route) => {
        started();
        await gate;
        await route.fulfill({ json: fixture }).catch(() => {});
    });
    await page.goto("/");
    await page.getByLabel("GitHub username", { exact: true }).fill("octocat");
    await page.getByRole("button", { name: "Grow forest" }).click();
    await pending;
    await openFile(page, JSON.stringify(legacy()));
    await expect(page.locator("#source-label")).toHaveText("LOCAL SNAPSHOT");
    release();
    await expect(page.locator(".repo-card")).toHaveCount(1);
    await expect(page.locator("#profile-title")).toHaveText("The demo forest.");
    await expect(
        page.getByRole("button", { name: "Grow forest" }),
    ).toBeEnabled();
});

test("paused mobile forest only redraws when the scene changes", async ({
    page,
}) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
        window.forestDrawCalls = 0;
        for (const context of [
            window.WebGLRenderingContext,
            window.WebGL2RenderingContext,
        ]) {
            if (!context) continue;
            for (const name of [
                "drawArrays",
                "drawElements",
                "drawArraysInstanced",
                "drawElementsInstanced",
            ]) {
                const original = Object.getOwnPropertyDescriptor(
                    context.prototype,
                    name,
                )?.value;
                if (typeof original !== "function") continue;
                context.prototype[name] = function (...args) {
                    window.forestDrawCalls++;
                    return original.apply(this, args);
                };
            }
        }
    });
    const draws = () => page.evaluate(() => window.forestDrawCalls);
    await page.goto("/");
    await expect(page.locator("#snapshot-button")).toBeEnabled();
    await expect.poll(draws).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    const before = await draws();
    await page.waitForTimeout(500);
    const idle = (await draws()) - before;
    console.log(`Paused mobile forest: ${idle} WebGL draw calls in 500 ms`);
    expect(idle).toBe(0);

    await page.locator("#timeline-panel summary").click();
    await page.waitForTimeout(250);
    const beforeSeek = await draws();
    await page.getByRole("slider", { name: "Sample day" }).focus();
    await page.keyboard.press("Home");
    await expect.poll(draws).toBeGreaterThan(beforeSeek);
    await page.locator("#timeline-panel summary").click();
    const canvas = page.locator("canvas");
    await canvas.hover();
    await page.waitForTimeout(250);
    const beforeZoom = await draws();
    await page.mouse.wheel(0, -120);
    await expect.poll(draws).toBeGreaterThan(beforeZoom);
});
