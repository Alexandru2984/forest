import { normalizeRepos } from "./model.js";

export const validToken = (token) =>
    !token || /^[a-z\d_.-]{1,248}$/i.test(token);

export async function fetchProfileSnapshot(
    user,
    token,
    signal,
    metadataOnly = false,
) {
    const params = new URLSearchParams({ user });
    if (metadataOnly) params.set("mode", "metadata");
    const response = await fetch(`/api/github?${params}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
    });
    if (!response.ok) {
        let message = "GitHub is temporarily unavailable. Please retry.";
        try {
            const body = await response.json();
            if (typeof body?.error?.message === "string")
                message = body.error.message.slice(0, 250);
        } catch {
            /* Non-JSON proxy errors have a stable fallback. */
        }
        const retry = response.headers.get("Retry-After");
        if (response.status === 429 && retry && /^\d+$/.test(retry)) {
            const seconds = Number(retry);
            message +=
                seconds < 60
                    ? ` Retry in about ${seconds} second(s).`
                    : ` Retry in about ${Math.ceil(seconds / 60)} minute(s).`;
        }
        throw new Error(message);
    }
    const repos = normalizeRepos(await response.json());
    if (
        repos.some(
            (repo) =>
                repo.full_name.split("/")[0].toLowerCase() !==
                user.toLowerCase(),
        )
    )
        throw new Error(
            "GitHub returned repositories belonging to another profile.",
        );
    return {
        repos,
        meta: {
            cache: response.headers.get("X-Forest-Cache"),
            remaining: response.headers.get("X-GitHub-RateLimit-Remaining"),
            truncated: response.headers.get("X-Forest-Truncated") === "true",
            fetchedAt: response.headers.get("X-Forest-Fetched-At"),
        },
    };
}
