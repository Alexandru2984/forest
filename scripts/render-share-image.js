import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
const browser = await chromium.launch({ headless: true });
try {
    const page = await browser.newPage({
        viewport: { width: 1200, height: 630 },
        deviceScaleFactor: 1,
    });
    const font = await readFile("public/fonts/source-sans-3/latin.woff2");
    await page.setContent(
        `<style>html,body{margin:0}@font-face{font-family:"Source Sans 3";font-weight:200 900;src:url(data:font/woff2;base64,${font.toString("base64")}) format("woff2")}</style>` +
            (await readFile("public/social-card.svg", "utf8")),
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: "public/social-card.png" });
} finally {
    await browser.close();
}
