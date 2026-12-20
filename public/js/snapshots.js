import {
    validUser,
    validFullName,
    normalizeRepos,
    commitURL,
    commitDay,
} from "./model.js";

export const maxSnapshotBytes = 12 * 1024 * 1024;
const format = "code-forest-snapshot-v1";
const coverage =
    "Up to 500 public repositories. Recent commits are bounded samples, not full history.";

function snapshotDate(value) {
    if (
        typeof value !== "string" ||
        value.length > 40 ||
        commitDay(value) === null
    )
        throw new Error("The snapshot has an invalid capture or export date.");
    return new Date(value).toISOString();
}
function normalizeSnapshot(value) {
    if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        (value.format !== undefined && value.format !== format)
    )
        throw new Error(
            "Open a Code Forest JSON snapshot (v1 or a previous JSON export).",
        );
    if (
        !validUser(value.profile) ||
        typeof value.demo !== "boolean" ||
        (value.demo && value.profile.toLowerCase() !== "demo")
    )
        throw new Error("The snapshot has an invalid profile.");
    if (!Array.isArray(value.repos) || value.repos.length > 500)
        throw new Error("The snapshot must contain at most 500 repositories.");
    let samples = 0;
    const names = new Set();
    for (const repo of value.repos) {
        if (
            !repo ||
            !validFullName(repo.full_name) ||
            repo.full_name.split("/")[0].toLowerCase() !==
                value.profile.toLowerCase() ||
            (repo.private !== undefined && repo.private !== false) ||
            (repo.visibility !== undefined && repo.visibility !== "public")
        )
            throw new Error(
                "Each repository must belong to the snapshot profile and be public.",
            );
        const name = repo.full_name.toLowerCase();
        if (names.has(name))
            throw new Error("The snapshot has a duplicate repository.");
        names.add(name);
        if (!Array.isArray(repo.commits) || repo.commits.length > 20)
            throw new Error(
                "Each repository may contain at most 20 commit samples.",
            );
        const urls = new Set();
        for (const commit of repo.commits) {
            const canonical = commit && commitURL(repo.full_name, commit.url);
            if (!canonical || urls.has(canonical.toLowerCase()))
                throw new Error(
                    "The snapshot has an invalid or duplicate commit link.",
                );
            urls.add(canonical.toLowerCase());
        }
        samples += repo.commits.length;
        if (samples > 1200)
            throw new Error(
                "A snapshot may contain at most 1,200 commit samples.",
            );
    }
    const repos = normalizeRepos(value.repos);
    const sourceCount = value.source_count ?? null;
    if (
        sourceCount !== null &&
        (!Number.isInteger(sourceCount) ||
            sourceCount < repos.length ||
            sourceCount > 500)
    )
        throw new Error(
            "The snapshot has an invalid repository coverage count.",
        );
    const truncated = value.truncated ?? null;
    if (truncated !== null && typeof truncated !== "boolean")
        throw new Error(
            "The snapshot has an invalid repository coverage flag.",
        );
    const exportedAt = snapshotDate(value.exported_at);
    return {
        format,
        profile: value.profile,
        demo: value.demo,
        exported_at: exportedAt,
        captured_at:
            value.captured_at == null
                ? exportedAt
                : snapshotDate(value.captured_at),
        source_count: sourceCount,
        truncated,
        coverage,
        repos,
    };
}
function checkSize(text) {
    if (
        typeof text !== "string" ||
        text.length > maxSnapshotBytes ||
        new TextEncoder().encode(text).byteLength > maxSnapshotBytes
    )
        throw new Error("Snapshot files must be no larger than 12 MiB.");
}
export function parseSnapshot(text) {
    checkSize(text);
    let value;
    try {
        value = JSON.parse(text);
    } catch {
        throw new Error("The selected file is not valid JSON.");
    }
    return normalizeSnapshot(value);
}
export function serializeSnapshot({
    profile,
    demo,
    repos,
    sourceCount,
    truncated,
    capturedAt,
}) {
    const text = JSON.stringify(
        normalizeSnapshot({
            format,
            profile,
            demo,
            repos,
            source_count: sourceCount,
            truncated,
            captured_at: capturedAt,
            exported_at: new Date().toISOString(),
        }),
        null,
        2,
    );
    checkSize(text);
    return text;
}
