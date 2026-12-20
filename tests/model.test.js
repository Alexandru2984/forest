import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
    defaultFilters,
    validUser,
    repoURL,
    commitURL,
    normalizeRepos,
    filterRepos,
    summarize,
    summarizeProfile,
    comparisonLanguages,
    commitDay,
    sampleTimeline,
    dayMilliseconds,
    filtersFromURL,
    shareURL,
    exportCSV,
    csvCell,
} from "../public/js/model.js";
import {
    maxSnapshotBytes,
    parseSnapshot,
    serializeSnapshot,
} from "../public/js/snapshots.js";
const repos = normalizeRepos(
    JSON.parse(
        await readFile(new URL("../public/data/demo.json", import.meta.url)),
    ),
);
test("timeline groups real timestamps into UTC sample days and excludes undated samples", () => {
    const repo = (name, dates) => ({
        full_name: `octocat/${name}`,
        name,
        commits: dates.map((date) => ({ date })),
    });
    const collection = [
        repo("first", [
            "2026-01-03T12:00:00Z",
            "2026-01-02T00:30:00+02:00",
            "2026-02-31T12:00:00Z",
            "",
        ]),
        repo("second", ["2026-01-01T23:59:59Z", "2026-01-03T09:00:00Z"]),
        repo("metadata", []),
    ];
    const timeline = sampleTimeline(collection);
    assert.deepEqual(
        [timeline.dated, timeline.undated, timeline.datedRepos],
        [4, 2, 2],
    );
    assert.deepEqual(
        timeline.steps.map((step) => [
            new Date(step.day * dayMilliseconds).toISOString().slice(0, 10),
            step.count,
            step.cumulative,
        ]),
        [
            ["2026-01-01", 2, 2],
            ["2026-01-03", 2, 4],
        ],
    );
    assert.deepEqual(
        timeline.steps[0].repositories.map(({ repo, count }) => [
            repo.name,
            count,
        ]),
        [
            ["first", 1],
            ["second", 1],
        ],
    );
    assert.equal(commitDay("2026-01-02"), null);
    assert.equal(commitDay("2026-01-01T24:00:00Z"), null);
    assert.equal(sampleTimeline([repo("empty", [])]).steps.length, 0);
});

test("versioned snapshots round-trip visible repositories and retain original source coverage", () => {
    const visible = repos.slice(0, 2);
    const json = serializeSnapshot({
        profile: "demo",
        demo: true,
        repos: visible,
        sourceCount: repos.length,
        truncated: false,
        capturedAt: "2026-11-04T12:00:00Z",
    });
    const snapshot = parseSnapshot(json);
    assert.equal(snapshot.format, "code-forest-snapshot-v1");
    assert.equal(snapshot.source_count, repos.length);
    assert.equal(snapshot.truncated, false);
    assert.equal(snapshot.captured_at, "2026-11-04T12:00:00.000Z");
    assert.deepEqual(snapshot.repos, visible);
    const exported = parseSnapshot(
        serializeSnapshot({
            profile: snapshot.profile,
            demo: snapshot.demo,
            repos: snapshot.repos.slice(0, 1),
            sourceCount: snapshot.source_count,
            truncated: snapshot.truncated,
            capturedAt: snapshot.captured_at,
        }),
    );
    assert.equal(exported.source_count, repos.length);
    assert.deepEqual(exported.repos, visible.slice(0, 1));
    assert.equal(exported.captured_at, snapshot.captured_at);
});

test("legacy exports can be reopened without inventing original coverage", () => {
    const legacy = {
        profile: "demo",
        demo: true,
        exported_at: "2026-11-04T12:00:00Z",
        coverage: "Sampled history",
        repos: repos.slice(0, 1),
        token: "discard-this-field",
    };
    const snapshot = parseSnapshot(JSON.stringify(legacy));
    assert.equal(snapshot.source_count, null);
    assert.equal(snapshot.truncated, null);
    assert.equal(snapshot.captured_at, "2026-11-04T12:00:00.000Z");
    assert.deepEqual(snapshot.repos, legacy.repos);
    assert.ok(!JSON.stringify(snapshot).includes("discard-this-field"));
});

test("snapshot validation rejects corrupt files, mixed profiles and collections outside resource limits", () => {
    const base = {
        format: "code-forest-snapshot-v1",
        profile: "demo",
        demo: true,
        exported_at: "2026-11-04T12:00:00Z",
        repos: [repos[0]],
    };
    const malformed = [
        { ...base, format: "unsupported" },
        { ...base, profile: "octocat" },
        { ...base, exported_at: "invalid" },
        { ...base, source_count: 0 },
        { ...base, truncated: "false" },
        { ...base, repos: [{ ...repos[0], private: true }] },
        { ...base, repos: [{ ...repos[0], full_name: "other/canopy" }] },
        { ...base, repos: [repos[0], repos[0]] },
        {
            ...base,
            repos: [
                {
                    ...repos[0],
                    commits: [
                        {
                            ...repos[0].commits[0],
                            url: "https://example.com/commit/abcdef0",
                        },
                    ],
                },
            ],
        },
        {
            ...base,
            repos: [
                { ...repos[0], commits: Array(21).fill(repos[0].commits[0]) },
            ],
        },
        { ...base, repos: Array(501).fill(repos[0]) },
    ];
    for (const value of malformed)
        assert.throws(() => parseSnapshot(JSON.stringify(value)));
    assert.throws(() => parseSnapshot("not JSON"), /valid JSON/);
    assert.throws(
        () => parseSnapshot("x".repeat(maxSnapshotBytes + 1)),
        /12 MiB/,
    );
    assert.equal(
        parseSnapshot(JSON.stringify({ ...base, repos: [] })).repos.length,
        0,
    );
});
test("the supported maximum snapshot preserves all 500 repositories and 1,200 samples", () => {
    const makeRepository = (index, samples) => {
        const name = `demo/repository-${index}`;
        return {
            full_name: name,
            commit_status: samples ? "sampled" : "not_sampled",
            commits: Array.from({ length: samples }, (_, i) => ({
                hash: i.toString(16).padStart(7, "0"),
                url: `https://github.com/${name}/commit/${i.toString(16).padStart(40, "0")}`,
                date: "2026-01-01T12:00:00Z",
            })),
        };
    };
    const full = Array.from({ length: 500 }, (_, i) =>
        makeRepository(i, i < 60 ? 20 : 0),
    );
    const snapshot = parseSnapshot(
        serializeSnapshot({
            profile: "demo",
            demo: true,
            repos: full,
            sourceCount: 500,
            truncated: true,
        }),
    );
    assert.equal(snapshot.repos.length, 500);
    assert.equal(summarize(snapshot.repos).commits, 1200);
    assert.equal(snapshot.truncated, true);
    full[60] = makeRepository(60, 1);
    assert.throws(
        () =>
            serializeSnapshot({
                profile: "demo",
                demo: true,
                repos: full,
                sourceCount: 500,
                truncated: true,
            }),
        /1,200 commit samples/,
    );
});

test("profile summaries count repository metadata and language shares independently", () => {
    const left = normalizeRepos([
        {
            full_name: "first/one",
            language: "Go",
            stars: 10,
            forks: 3,
            pushed_at: "2025-01-01T00:00:00Z",
        },
        {
            full_name: "first/two",
            language: "Go",
            stars: 5,
            forks: 2,
            fork: true,
            archived: true,
        },
        { full_name: "first/three", pushed_at: "2026-01-01T00:00:00Z" },
    ]);
    const right = normalizeRepos([
        { full_name: "second/one", language: "Go", stars: 1 },
        { full_name: "second/two", language: "Rust", stars: 2 },
    ]);
    const first = summarizeProfile(left),
        second = summarizeProfile(right);
    assert.deepEqual(
        [
            first.repos,
            first.stars,
            first.forks,
            first.forked,
            first.archived,
            first.languageCount,
            first.latestPush,
        ],
        [3, 15, 5, 1, 1, 1, Date.parse("2026-01-01T00:00:00Z")],
    );
    assert.deepEqual(comparisonLanguages(first.languages, second.languages), [
        { language: "Go", counts: [2, 1] },
        { language: "Rust", counts: [0, 1] },
        { language: "Unknown", counts: [1, 0] },
    ]);
    assert.equal(summarizeProfile([]).languageCount, 0);
    assert.deepEqual(comparisonLanguages(new Map(), new Map()), []);
});

test("language comparison groups remaining languages without losing repository counts", () => {
    const left = new Map(
        Array.from({ length: 10 }, (_, i) => [`L${i}`, i + 1]),
    );
    const right = new Map([
        ["L0", 3],
        ["L1", 6],
        ["L10", 2],
    ]);
    const rows = comparisonLanguages(left, right);
    assert.equal(rows.length, 9);
    assert.equal(rows.at(-1).language, "Other languages (3)");
    assert.deepEqual(
        rows.reduce(
            (totals, row) => totals.map((n, i) => n + row.counts[i]),
            [0, 0],
        ),
        [55, 11],
    );
});
test("GitHub usernames and links cannot escape their canonical host", () => {
    for (const user of ["octocat", "a", "a-1", "X".repeat(39)])
        assert.ok(validUser(user));
    for (const user of [
        "a--b",
        "-a",
        "a-",
        "a/b",
        "a".repeat(40),
        "https://evil.example",
        "",
    ])
        assert.ok(!validUser(user));
    assert.equal(repoURL("a/hello.world"), "https://github.com/a/hello.world");
    for (const repo of [
        "a/../secrets",
        "a/..",
        "a/.",
        "a/b?x",
        "//evil.example",
    ])
        assert.equal(repoURL(repo), null);
    assert.equal(
        commitURL("a/b", "https://github.com/a/b/commit/abcdef0"),
        "https://github.com/a/b/commit/abcdef0",
    );
    for (const url of [
        "javascript:alert(1)",
        "https://github.com.evil.test/a/b/commit/abcdef0",
        "https://user@github.com/a/b/commit/abcdef0",
        "https://github.com/a/b/commit/abcdef0?token=secret",
        "https://github.com/a/b/commit/not-a-sha",
    ])
        assert.equal(commitURL("a/b", url), null);
});
test("combined filters search descriptions and topics, dates and favorite scope", () => {
    const f = {
        ...defaultFilters(),
        q: "creative-coding",
        language: "Python",
        stars: 500,
        hideForks: true,
        hideArchived: true,
    };
    assert.deepEqual(
        filterRepos(repos, f).map((r) => r.name),
        ["wildflower"],
    );
    assert.equal(filterRepos(repos, { ...f, created: "2030-01-01" }).length, 0);
    assert.equal(
        filterRepos(
            repos,
            { ...defaultFilters(), favoritesOnly: true },
            new Set(["demo/moss"]),
        ).length,
        1,
    );
    assert.equal(
        filterRepos(repos, { ...defaultFilters(), updated: "2030-01-01" })
            .length,
        0,
    );
});
test("sorting is stable and leaves input untouched", () => {
    const before = repos.map((r) => r.full_name);
    const stars = filterRepos(repos, { ...defaultFilters(), sort: "stars" });
    assert.equal(stars[0].name, "firefly");
    assert.deepEqual(
        repos.map((r) => r.full_name),
        before,
    );
    const name = filterRepos(repos, { ...defaultFilters(), sort: "name" });
    assert.equal(name[0].name, "bluebell");
});
test("share URLs round-trip public filters without credentials or favorites", () => {
    const f = {
        ...defaultFilters(),
        q: "art & code",
        language: "C++",
        stars: 10,
        hideForks: true,
        hideArchived: true,
        created: "2024-01-01",
        sort: "stars",
        favoritesOnly: true,
    };
    const url = shareURL("https://forest.example", "octocat", f);
    assert.ok(!url.includes("token") && !url.includes("favorites"));
    const restored = filtersFromURL(new URL(url).search);
    assert.deepEqual(restored, { ...f, favoritesOnly: false });
    assert.equal(
        filtersFromURL("?sort=evil&stars=Infinity&updated=invalid").sort,
        "updated",
    );
    assert.equal(filtersFromURL("?stars=-100").stars, 0);
});
test("CSV export neutralizes spreadsheet formulas and escapes delimiters", () => {
    assert.equal(csvCell('=HYPERLINK("evil")'), '"\'=HYPERLINK(""evil"")"');
    assert.equal(csvCell("  +SUM(1,1)"), '"\'  +SUM(1,1)"');
    assert.equal(csvCell("a,b\nc"), '"a,b\nc"');
    assert.ok(
        exportCSV([{ ...repos[0], description: "@SUM(1,1)" }]).includes(
            '"\'@SUM(1,1)"',
        ),
    );
});
test("normalization bounds records and drops untrusted links and unknown fields", () => {
    assert.throws(() => normalizeRepos({ repos: [] }));
    assert.throws(() => normalizeRepos(Array(501).fill(repos[0])));
    assert.throws(() => normalizeRepos([repos[0], repos[0]]));
    const [normalized] = normalizeRepos([
        {
            ...repos[0],
            token: "secret",
            stars: NaN,
            commits: [{ url: "https://evil.example", hash: "abcdefg" }],
        },
    ]);
    assert.equal(normalized.token, undefined);
    assert.equal(normalized.stars, 0);
    assert.equal(normalized.commits.length, 0);
});
test("repository summary counts sampled commits and includes unsampled trees", () => {
    const summary = summarize(repos);
    assert.equal(summary.repos, 16);
    assert.equal(summary.languages.size, 10);
    assert.equal(summary.stars, 11191);
    assert.equal(
        summary.commits,
        repos.reduce((n, r) => n + r.commits.length, 0),
    );
});
